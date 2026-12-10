"""The usage ledger: our source of truth for usage, cost, and the live balance.

Each billable action writes one `usage_events` row in the same transaction as
the action. The outbox later sends that row to Stripe with the row id as the
meter event identifier, so a retry can never bill twice.

Live balance = all credit grants
             - credits Stripe applied on finalized invoices
             - this period's ledger cost.
Stripe only applies credits when an invoice finalizes, so the live number is
ours; `reconcile.credit_balance_summary()` cross-checks it.
"""

from __future__ import annotations

import datetime as dt
import sqlite3
import time
from typing import Any

from .. import db
from ..ids import new_id
from ..meters import METER, METER_KEYS, usd
from . import prices

# Stripe accepts at most 12 decimal places per meter event value. Rounding here
# keeps the ledger and Stripe exactly equal.
VALUE_DECIMALS = 12
FINALIZED_STATUSES = ("open", "paid", "uncollectible")


class InsufficientCredit(Exception):
    """Raised before a billable action when credit can't cover it and no card is saved (HTTP 402)."""

    def __init__(self, need_micro: float, left_micro: float, message: str):
        super().__init__(message)
        self.need_micro = need_micro
        self.left_micro = left_micro
        self.message = message


def _account(account_id: str, c: sqlite3.Connection | None = None) -> sqlite3.Row:
    row = (c or db.conn()).execute("SELECT * FROM accounts WHERE id=?", (account_id,)).fetchone()
    if row is None:
        raise KeyError(f"no account {account_id}")
    return row


def account_now(account_id: str, c: sqlite3.Connection | None = None) -> float:
    """Real time plus the account's test-clock offset."""
    return time.time() + float(_account(account_id, c)["clock_offset_s"] or 0)


def period_bounds(account_id: str, c: sqlite3.Connection | None = None) -> tuple[float, float]:
    """The current billing period in account time. Falls back to the calendar month (UTC)."""
    acct = _account(account_id, c)
    if acct["period_start"] is not None and acct["period_end"] is not None:
        return float(acct["period_start"]), float(acct["period_end"])
    now = dt.datetime.fromtimestamp(account_now(account_id, c), dt.timezone.utc)
    start = dt.datetime(now.year, now.month, 1, tzinfo=dt.timezone.utc)
    end = dt.datetime(now.year + now.month // 12, now.month % 12 + 1, 1, tzinfo=dt.timezone.utc)
    return start.timestamp(), end.timestamp()


def record_usage(
    c: sqlite3.Connection,
    account_id: str,
    meter: str,
    value: float,
    *,
    source_type: str,
    source_id: str,
    note: str = "",
    usage_id: str | None = None,
) -> dict[str, Any]:
    """Write one usage row inside the caller's transaction and return it.

    If `usage_id` already exists (a repeat clip export, a retried request), the
    existing row is returned and nothing new is billed.
    """
    if meter not in METER:
        raise ValueError(f"unknown meter {meter}")
    if usage_id:
        existing = c.execute("SELECT * FROM usage_events WHERE id=?", (usage_id,)).fetchone()
        if existing is not None:
            if existing["account_id"] != account_id:
                raise ValueError(f"usage id {usage_id} belongs to another account")
            return dict(existing)
    value = round(float(value), VALUE_DECIMALS)
    if value <= 0:
        raise ValueError(f"usage value must be positive, got {value}")

    row_id = usage_id or new_id("use")
    unit_price = prices.unit_price_micro(meter)
    now = time.time()
    c.execute(
        "INSERT INTO usage_events(id, account_id, meter, value, unit_price_micro, cost_micro, occurred_at, "
        "source_type, source_id, note, status, attempts, next_attempt_at, created_at) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,'pending',0,0,?) ON CONFLICT(id) DO NOTHING",
        (row_id, account_id, meter, value, unit_price, value * unit_price, account_now(account_id, c),
         source_type, source_id, note, now),
    )
    return dict(c.execute("SELECT * FROM usage_events WHERE id=?", (row_id,)).fetchone())


def period_totals(account_id: str) -> dict[str, dict[str, float]]:
    """{meter: {value, cost_micro, count}} for the current period, every meter present."""
    start, end = period_bounds(account_id)
    rows = db.all_(
        "SELECT meter, SUM(value) AS value, SUM(cost_micro) AS cost, COUNT(*) AS n FROM usage_events "
        "WHERE account_id=? AND occurred_at>=? AND occurred_at<? GROUP BY meter",
        (account_id, start, end),
    )
    out = {m: {"value": 0.0, "cost_micro": 0.0, "count": 0} for m in METER_KEYS}
    for r in rows:
        out[r["meter"]] = {"value": float(r["value"] or 0), "cost_micro": float(r["cost"] or 0), "count": int(r["n"])}
    return out


def balance(account_id: str) -> dict[str, Any]:
    acct = _account(account_id)
    start, end = period_bounds(account_id)
    grants = db.scalar("SELECT SUM(amount_micro) FROM credit_grants WHERE account_id=?", (account_id,), 0)
    applied = db.scalar(
        f"SELECT SUM(credits_applied_micro) FROM invoices WHERE account_id=? AND status IN ({','.join('?' * len(FINALIZED_STATUSES))})",
        (account_id, *FINALIZED_STATUSES),
        0,
    )
    period_cost = db.scalar(
        "SELECT SUM(cost_micro) FROM usage_events WHERE account_id=? AND occurred_at>=? AND occurred_at<?",
        (account_id, start, end),
        0.0,
    )
    return {
        "grants_micro": int(grants),
        "applied_micro": int(applied),
        "period_cost_micro": float(period_cost),
        "balance_micro": float(grants) - float(applied) - float(period_cost),
        "has_card": bool(acct["has_card"]),
        "period_start": start,
        "period_end": end,
    }


def estimate_cost_micro(meter: str, value: float) -> float:
    return float(value) * prices.unit_price_micro(meter)


def require_affordable(account_id: str, cost_micro: float, *, what: str = "This action") -> None:
    """Raise InsufficientCredit unless a card is saved or the balance covers `cost_micro`."""
    b = balance(account_id)
    if b["has_card"] or b["balance_micro"] + 1e-9 >= cost_micro:
        return
    left = max(0.0, b["balance_micro"])
    raise InsufficientCredit(
        need_micro=cost_micro,
        left_micro=left,
        message=f"{what} needs ${usd(cost_micro)} and ${usd(left)} of credit is left.",
    )
