"""Stripe events: one handler for both the signed webhook and the events poller.

We have no public URL in the demo, so `poll_events_once()` reads
`GET /v1/events` (cursor in kv) and meter error thin events from
`GET /v2/core/events`. If STRIPE_WEBHOOK_SECRET is set, the API can also
accept webhooks via `verify_webhook()`. Both feed `handle_event()`, which
dedupes on the event id, so an event seen twice is handled once.

Handlers re-fetch the object from Stripe instead of trusting the payload,
which keeps them correct whatever API version rendered the event.
"""

from __future__ import annotations

import datetime as dt
import json
import logging
import time
from typing import Any, Callable

from .. import db
from ..config import settings
from ..ids import new_id
from ..meters import usd
from .accounts import account_for_clock, account_for_customer, get_account, set_clock_state, sync_account
from .checkout import fulfill_checkout_session
from .ledger import account_now
from .provider import BillingError, get_provider
from .reconcile import clear_preview_cache, upsert_invoice

log = logging.getLogger(__name__)

EVENT_TYPES = [
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "invoice.created",
    "invoice.finalized",
    "invoice.paid",
    "invoice.payment_failed",
    "invoice.voided",
    "invoice.marked_uncollectible",
    "customer.subscription.created",
    "customer.subscription.updated",
    "customer.updated",
    "payment_method.attached",
    "billing.credit_grant.created",
    "billing.alert.triggered",
    "test_helpers.test_clock.ready",
]
METER_ERROR_TYPES = ("v1.billing.meter.error_report_triggered", "v1.billing.meter.no_meter_found")
CURSOR_KEY = "stripe_events_cursor"
V2_CURSOR_KEY = "stripe_v2_events_cursor"
POLL_OVERLAP_S = 120  # re-read a little history every poll; dedupe makes it free
FIRST_POLL_LOOKBACK_S = 24 * 3600
RETRY_WINDOW_S = 600


def verify_webhook(payload: bytes, sig_header: str) -> dict[str, Any]:
    """Check the Stripe-Signature header and return the parsed event. Raises BillingError if invalid."""
    secret = settings.stripe_webhook_secret
    if not secret:
        raise BillingError("STRIPE_WEBHOOK_SECRET is not set; use the events poller", retryable=False, status=400)
    return get_provider().verify_webhook(payload, sig_header, secret)


def _created_ts(event: dict[str, Any]) -> float:
    created = event.get("created")
    if isinstance(created, (int, float)):
        return float(created)
    if isinstance(created, str):  # v2 events use RFC 3339
        return dt.datetime.fromisoformat(created.replace("Z", "+00:00")).timestamp()
    return time.time()


def _obj(event: dict[str, Any]) -> dict[str, Any]:
    return ((event.get("data") or {}).get("object")) or {}


def _account_for_event(event: dict[str, Any]) -> dict[str, Any] | None:
    obj = _obj(event)
    meta_account = (obj.get("metadata") or {}).get("account_id")
    if meta_account:
        row = db.row_dict(db.one("SELECT * FROM accounts WHERE id=?", (meta_account,)))
        if row:
            return row
    if event.get("type", "").startswith("customer.") and obj.get("object") == "customer":
        return account_for_customer(obj.get("id"))
    if obj.get("object") == "test_helpers.test_clock":
        return account_for_clock(obj.get("id"))
    customer = obj.get("customer")
    if isinstance(customer, dict):
        customer = customer.get("id")
    return account_for_customer(customer)


# Handlers return a one-line human summary for the event log.


def _on_checkout(event: dict[str, Any], acct: dict[str, Any] | None) -> str:
    result = fulfill_checkout_session(_obj(event)["id"])
    if result["status"] != "fulfilled":
        return f"Checkout {result.get('kind', '')} session {result['status']}"
    if result["kind"] == "topup":
        grant = result["grant"] or {}
        return f"Top-up paid: ${usd(grant.get('amount_micro', 0), 2)} paid credit granted"
    card = result["card"]
    return f"Card saved ({card['brand']} ending {card['last4']}); invoices now charge automatically"


def _on_invoice(event: dict[str, Any], acct: dict[str, Any] | None) -> str:
    if acct is None:
        return f"{event['type']} for a customer outside MomentSearch"
    inv = get_provider().get_invoice(_obj(event)["id"])
    upsert_invoice(acct["id"], inv)
    clear_preview_cache(acct["id"])
    name = inv["number"] or inv["id"]
    usage, credits, due = usd(inv["subtotal_micro"], 2), usd(inv["credits_applied_micro"], 2), usd(inv["amount_due_micro"], 2)
    verb = {
        "invoice.created": "created (draft)",
        "invoice.finalized": "finalized",
        "invoice.paid": "paid",
        "invoice.payment_failed": "payment failed",
        "invoice.voided": "voided",
        "invoice.marked_uncollectible": "marked uncollectible",
    }.get(event["type"], event["type"])
    return f"Invoice {name} {verb}: ${usage} usage, ${credits} credits applied, ${due} due"


def _on_subscription_or_customer(event: dict[str, Any], acct: dict[str, Any] | None) -> str:
    if acct is None:
        return f"{event['type']} for a customer outside MomentSearch"
    row = sync_account(acct["id"])
    if event["type"].startswith("customer.subscription"):
        start = dt.datetime.fromtimestamp(row["period_start"], dt.timezone.utc).strftime("%b %-d")
        end = dt.datetime.fromtimestamp(row["period_end"], dt.timezone.utc).strftime("%b %-d, %Y")
        return f"Subscription synced: period {start} to {end}, {row['collection_method'].replace('_', ' ')}"
    if row["has_card"]:
        return f"Customer synced: card on file ({row['card_brand']} ending {row['card_last4']})"
    return "Customer synced: no card on file"


def _on_credit_grant(event: dict[str, Any], acct: dict[str, Any] | None) -> str:
    obj = _obj(event)
    grant = get_provider().get_credit_grant(obj["id"])
    label = f"Credit grant ${usd(grant['amount_micro'], 2)} ({grant['category']}) created"
    if acct is None:
        return label + " for a customer outside MomentSearch"
    # Grants we create are mirrored by their creator; this catches ones made in the Dashboard.
    if not grant["metadata"].get("ms_source"):
        with db.tx() as c:
            c.execute(
                "INSERT OR IGNORE INTO credit_grants(id, account_id, stripe_credit_grant_id, amount_micro, category, name, created_at) "
                "VALUES(?,?,?,?,?,?,?)",
                (new_id("cg"), acct["id"], grant["id"], grant["amount_micro"], grant["category"], grant["name"], account_now(acct["id"], c)),
            )
        label += " in the Dashboard; mirrored"
    return label


def _on_clock_ready(event: dict[str, Any], acct: dict[str, Any] | None) -> str:
    obj = _obj(event)
    when = dt.datetime.fromtimestamp(obj["frozen_time"], dt.timezone.utc).strftime("%b %-d, %Y %H:%M UTC")
    if acct:
        set_clock_state(acct["id"], obj["id"], obj["frozen_time"], "ready")
    return f"Test clock ready at {when}"


def _on_alert(event: dict[str, Any], acct: dict[str, Any] | None) -> str:
    alert = (_obj(event).get("alert") or {}).get("title") or "usage alert"
    return f"Billing alert triggered: {alert}"


def _on_meter_error(event: dict[str, Any], acct: dict[str, Any] | None) -> str:
    data = event.get("data") or {}
    reason = data.get("reason") or {}
    types = [t.get("code") for t in reason.get("error_types") or []]
    meter = (event.get("related_object") or {}).get("id") or ""
    detail = ", ".join(t for t in types if t) or event["type"].rsplit(".", 1)[-1]
    return f"Meter error {meter}: {detail} ({reason.get('error_count', '?')} events)"


HANDLERS: dict[str, Callable[[dict[str, Any], dict[str, Any] | None], str]] = {
    "checkout.session.completed": _on_checkout,
    "checkout.session.async_payment_succeeded": _on_checkout,
    "invoice.created": _on_invoice,
    "invoice.finalized": _on_invoice,
    "invoice.paid": _on_invoice,
    "invoice.payment_failed": _on_invoice,
    "invoice.voided": _on_invoice,
    "invoice.marked_uncollectible": _on_invoice,
    "customer.subscription.created": _on_subscription_or_customer,
    "customer.subscription.updated": _on_subscription_or_customer,
    "customer.updated": _on_subscription_or_customer,
    "payment_method.attached": _on_subscription_or_customer,
    "billing.credit_grant.created": _on_credit_grant,
    "billing.alert.triggered": _on_alert,
    "test_helpers.test_clock.ready": _on_clock_ready,
    "v1.billing.meter.error_report_triggered": _on_meter_error,
    "v1.billing.meter.no_meter_found": _on_meter_error,
}


def handle_event(event: dict[str, Any], source: str) -> None:
    """Record and handle one Stripe event (snapshot or thin). Idempotent on event id.

    Raises if the handler fails, so a webhook endpoint returns 5xx and Stripe retries.
    """
    event_id = event["id"]
    prior = db.one("SELECT handled FROM stripe_events WHERE id=?", (event_id,))
    if prior is not None and prior["handled"]:
        return
    with db.tx() as c:
        c.execute(
            "INSERT OR IGNORE INTO stripe_events(id, type, payload_json, stripe_created, received_at, source) VALUES(?,?,?,?,?,?)",
            (event_id, event.get("type", ""), json.dumps(event, default=str), _created_ts(event), time.time(), source),
        )
    acct = _account_for_event(event)
    handler = HANDLERS.get(event.get("type", ""))
    try:
        summary = handler(event, acct) if handler else event.get("type", "")
    except Exception as e:
        with db.tx() as c:
            c.execute(
                "UPDATE stripe_events SET error=?, account_id=? WHERE id=?",
                (str(getattr(e, "message", e))[:500], acct["id"] if acct else None, event_id),
            )
        raise
    acct = acct or _account_for_event(event)  # fulfillment may have just linked it
    with db.tx() as c:
        c.execute(
            "UPDATE stripe_events SET handled=1, error=NULL, summary=?, account_id=? WHERE id=?",
            (summary, acct["id"] if acct else None, event_id),
        )


def _handle_quietly(event: dict[str, Any], source: str) -> bool:
    try:
        handle_event(event, source)
        return True
    except Exception as e:  # noqa: BLE001 - logged on the event row; retried on a later poll
        log.warning("stripe event %s (%s) failed: %s", event.get("id"), event.get("type"), e)
        return False


def poll_events_once() -> int:
    """Pull new events from Stripe and handle them, oldest first. Returns how many were newly handled."""
    if not settings.stripe_enabled:
        return 0
    provider = get_provider()
    handled = 0
    cursor = float(db.kv_get(CURSOR_KEY) or (time.time() - FIRST_POLL_LOOKBACK_S))
    events = provider.list_events(created_gte=int(cursor - POLL_OVERLAP_S), types=EVENT_TYPES)
    for ev in events:
        if db.one("SELECT 1 FROM stripe_events WHERE id=? AND handled=1", (ev["id"],)):
            continue
        handled += _handle_quietly(ev, "poll")
    # Stripe's `created` is real time, so the cursor never runs ahead of the next event.
    db.kv_set(CURSOR_KEY, max([cursor, *(_created_ts(e) for e in events)]))

    v2_cursor = float(db.kv_get(V2_CURSOR_KEY) or (time.time() - FIRST_POLL_LOOKBACK_S))
    try:
        errors = provider.list_meter_errors(created_gte=int(v2_cursor - POLL_OVERLAP_S))
    except BillingError as e:
        log.info("meter error poll skipped: %s", e.message)
        errors = []
    for ev in errors:
        if db.one("SELECT 1 FROM stripe_events WHERE id=? AND handled=1", (ev["id"],)):
            continue
        handled += _handle_quietly(ev, "poll")
    db.kv_set(V2_CURSOR_KEY, max([v2_cursor, *(_created_ts(e) for e in errors)]))

    # Events whose handler failed recently (e.g. Stripe blipped mid-fetch) get another go.
    for row in db.all_(
        "SELECT payload_json FROM stripe_events WHERE handled=0 AND error IS NOT NULL AND received_at>?",
        (time.time() - RETRY_WINDOW_S,),
    ):
        handled += _handle_quietly(json.loads(row["payload_json"]), "poll")
    return handled


def event_log(account_id: str, limit: int = 50) -> list[dict[str, Any]]:
    """Recent events for the Billing page, newest first."""
    get_account(account_id)
    rows = db.all_(
        "SELECT id, type, summary, stripe_created, received_at, source, handled, error FROM stripe_events "
        "WHERE account_id=? ORDER BY stripe_created DESC LIMIT ?",
        (account_id, limit),
    )
    return [dict(r) for r in rows]
