"""Ledger vs Stripe, the live invoice preview, the credit balance, and invoice mirroring.

Reconciliation compares *quantities* per meter (minutes, retrievals, ...), not
dollars: Stripe rounds each invoice line to whole cents, so one retrieval
($0.002) shows as $0.00 on an invoice while our ledger keeps the exact cost.
Stripe aggregates meter events asynchronously (we measured about a minute in
the sandbox), so "catching up" right after usage is normal.
"""

from __future__ import annotations

import json
import threading
import time
from typing import Any

from .. import db
from ..meters import METER, METER_KEYS
from .accounts import get_account
from .ledger import period_bounds
from .provider import BillingError, InvoiceSummary, get_provider

PREVIEW_TTL_S = 10
_preview_cache: dict[str, dict[str, Any]] = {}
_preview_lock = threading.Lock()


def _close(a: float, b: float) -> bool:
    return abs(a - b) <= 1e-9 + 1e-9 * max(abs(a), abs(b))


def reconcile_once(account_id: str) -> list[dict[str, Any]]:
    """Per meter: ledger total vs Stripe's event summary for the current period. Writes the `reconcile` table."""
    acct = get_account(account_id)
    start, end = period_bounds(account_id)
    rows = db.all_(
        "SELECT meter, SUM(value) AS value, SUM(status!='sent') AS unsent, SUM(status='failed') AS failed, "
        "MAX(CASE WHEN status='failed' THEN stripe_error END) AS err "
        "FROM usage_events WHERE account_id=? AND occurred_at>=? AND occurred_at<? GROUP BY meter",
        (account_id, start, end),
    )
    ledger = {m: {"value": 0.0, "unsent": 0, "failed": 0, "err": None} for m in METER_KEYS}
    for r in rows:
        ledger[r["meter"]] = {"value": float(r["value"] or 0), "unsent": int(r["unsent"] or 0), "failed": int(r["failed"] or 0), "err": r["err"]}

    stripe_values: dict[str, float] = {}
    error: str | None = None
    try:
        stripe_values = get_provider().meter_totals(acct["stripe_customer_id"], int(start), int(end))
    except BillingError as e:
        error = e.message

    now = time.time()
    out: list[dict[str, Any]] = []
    with db.tx() as c:
        for m in METER_KEYS:
            led = ledger[m]
            sv = stripe_values.get(m)
            row_error = error or (f"{led['failed']} rows failed: {led['err']}" if led["failed"] else None)
            if row_error:
                status = "error"
            elif led["unsent"] == 0 and sv is not None and _close(led["value"], sv):
                status = "in_sync"
            else:
                status = "catching_up"
            c.execute(
                "INSERT INTO reconcile(account_id, meter, ledger_value, stripe_value, pending, checked_at, error) VALUES(?,?,?,?,?,?,?) "
                "ON CONFLICT(account_id, meter) DO UPDATE SET ledger_value=excluded.ledger_value, stripe_value=excluded.stripe_value, "
                "pending=excluded.pending, checked_at=excluded.checked_at, error=excluded.error",
                (account_id, m, led["value"], sv, led["unsent"], now, row_error),
            )
            out.append(
                {"meter": m, "label": METER[m].label, "ledger_value": led["value"], "stripe_value": sv,
                 "pending": led["unsent"], "status": status, "checked_at": now, "error": row_error}
            )
    return out


def in_sync(rows: list[dict[str, Any]]) -> bool:
    return all(r["status"] == "in_sync" for r in rows)


def shape_invoice(inv: InvoiceSummary) -> dict[str, Any]:
    by_meter = {ln["meter"]: ln for ln in inv["lines"] if ln["meter"]}
    lines = []
    for m in METER_KEYS:
        ln = by_meter.get(m)
        lines.append(
            {
                "meter": m,
                "label": METER[m].label,
                "unit": METER[m].unit,
                "quantity": ln["quantity"] if ln else 0.0,
                "unit_amount_decimal": ln["unit_amount_decimal"] if ln else None,
                "amount_micro": ln["amount_micro"] if ln else 0,
                "credits_micro": ln["credits_micro"] if ln else 0,
                "description": ln["description"] if ln else "",
            }
        )
    return {
        "id": inv["id"],
        "number": inv["number"],
        "status": inv["status"],
        "currency": inv["currency"],
        "period_start": inv["period_start"],
        "period_end": inv["period_end"],
        "lines": lines,
        "subtotal_micro": inv["subtotal_micro"],
        "credits_applied_micro": inv["credits_applied_micro"],
        "total_micro": inv["total_micro"],
        "amount_due_micro": inv["amount_due_micro"],
        "hosted_url": inv["hosted_url"],
        "pdf_url": inv["pdf_url"],
    }


def invoice_preview(account_id: str, *, max_age_s: float = PREVIEW_TTL_S) -> dict[str, Any]:
    """The upcoming invoice from `POST /v1/invoices/create_preview`, cached 10 s.

    If Stripe is unreachable, the last good preview comes back with stale=True.
    """
    now = time.time()
    with _preview_lock:
        hit = _preview_cache.get(account_id)
    if hit and now - hit["fetched_at"] < max_age_s:
        return hit
    acct = get_account(account_id)
    try:
        inv = get_provider().preview_invoice(acct["stripe_customer_id"], acct["stripe_subscription_id"])
        result = {**shape_invoice(inv), "fetched_at": now, "stale": False, "error": None}
    except BillingError as e:
        if hit:
            return {**hit, "stale": True, "error": e.message}
        raise
    with _preview_lock:
        _preview_cache[account_id] = result
    return result


def clear_preview_cache(account_id: str | None = None) -> None:
    with _preview_lock:
        if account_id:
            _preview_cache.pop(account_id, None)
        else:
            _preview_cache.clear()


def credit_balance_summary(account_id: str) -> dict[str, Any]:
    """Stripe's view of remaining credit, to cross-check our live balance.

    Stripe only draws credits down when an invoice finalizes, so mid-period
    this equals grants minus credits applied on past invoices.
    """
    acct = get_account(account_id)
    try:
        b = get_provider().credit_balance(acct["stripe_customer_id"])
        return {**b, "fetched_at": time.time(), "error": None}
    except BillingError as e:
        return {"available_micro": None, "ledger_micro": None, "fetched_at": time.time(), "error": e.message}


def upsert_invoice(account_id: str, inv: InvoiceSummary) -> None:
    if not inv["id"]:
        return
    now = time.time()
    with db.tx() as c:
        c.execute(
            "INSERT INTO invoices(id, account_id, number, status, period_start, period_end, subtotal_micro, credits_applied_micro, "
            "amount_due_micro, total_micro, hosted_url, pdf_url, lines_json, created_at, finalized_at, paid_at, updated_at) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET number=excluded.number, status=excluded.status, "
            "period_start=excluded.period_start, period_end=excluded.period_end, subtotal_micro=excluded.subtotal_micro, "
            "credits_applied_micro=excluded.credits_applied_micro, amount_due_micro=excluded.amount_due_micro, "
            "total_micro=excluded.total_micro, hosted_url=excluded.hosted_url, pdf_url=excluded.pdf_url, lines_json=excluded.lines_json, "
            "finalized_at=excluded.finalized_at, paid_at=excluded.paid_at, updated_at=excluded.updated_at",
            (inv["id"], account_id, inv["number"], inv["status"], inv["period_start"], inv["period_end"], inv["subtotal_micro"],
             inv["credits_applied_micro"], inv["amount_due_micro"], inv["total_micro"], inv["hosted_url"], inv["pdf_url"],
             json.dumps(shape_invoice(inv)["lines"]), inv["created"] or now, inv["finalized_at"], inv["paid_at"], now),
        )


def sync_invoices(account_id: str) -> list[dict[str, Any]]:
    """Mirror this customer's Stripe invoices into `invoices`. Returns the rows, newest first."""
    acct = get_account(account_id)
    for inv in get_provider().list_invoices(acct["stripe_customer_id"]):
        upsert_invoice(account_id, inv)
    clear_preview_cache(account_id)
    return [dict(r) for r in db.all_("SELECT * FROM invoices WHERE account_id=? ORDER BY period_end DESC, created_at DESC", (account_id,))]
