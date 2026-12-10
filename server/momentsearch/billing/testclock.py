"""Fast-forward a demo account's Stripe test clock to month end and fetch the finalized invoice.

What we measured in the sandbox:
- Stripe creates the draft invoice at period end and finalizes it about 1 h
  later, so we advance to period end + 2 h.
- An advance takes 35 s when usage is already aggregated, and up to ~200 s
  when meter events were sent just before (Stripe processes them first, and
  they do land on the invoice). Use `start_fast_forward()` from the API so no
  request hangs, and poll `fast_forward_status()`.
- Events stamped in the old period after the advance are accepted but never
  billed, so we drain the outbox first and hold it while the clock moves.

Safe to call twice: a second call while one is running waits for it and
returns the same result; a call after a crash resumes from the saved state
instead of advancing again.
"""

from __future__ import annotations

import logging
import threading
import time
from typing import Any

from .. import db
from .accounts import get_account, set_clock_state, sync_account
from .outbox import drain
from .provider import BillingError, get_provider
from .reconcile import clear_preview_cache, in_sync, reconcile_once, shape_invoice, upsert_invoice

log = logging.getLogger(__name__)

ADVANCE_PAST_END_S = 2 * 3600
CLOCK_TIMEOUT_S = 420
INVOICE_TIMEOUT_S = 90
LOCK_STALE_S = 900
DRAIN_TIMEOUT_S = 30


def _key(account_id: str) -> str:
    return f"ff:{account_id}"


def fast_forward_status(account_id: str) -> dict[str, Any]:
    return db.kv_get(_key(account_id)) or {"state": "idle"}


def _save(account_id: str, **fields: Any) -> dict[str, Any]:
    state = {**fast_forward_status(account_id), **fields, "updated_at": time.time()}
    db.kv_set(_key(account_id), state)
    return state


def _claim(account_id: str) -> tuple[bool, dict[str, Any] | None]:
    """Atomically take the fast-forward lock. Returns (claimed, state to resume from)."""
    now = time.time()
    with db.tx():
        st = db.kv_get(_key(account_id))
        if st and st.get("state") == "running" and now - float(st.get("updated_at", 0)) < LOCK_STALE_S:
            return False, st
        resume = st if st and st.get("state") == "running" else None
        db.kv_set(
            _key(account_id),
            {
                "state": "running",
                "step": "starting",
                "started_at": now,
                "updated_at": now,
                "old_start": resume.get("old_start") if resume else None,
                "old_end": resume.get("old_end") if resume else None,
                "target": resume.get("target") if resume else None,
            },
        )
        return True, resume


def _wait_for_other(account_id: str, timeout_s: float) -> dict[str, Any]:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        st = fast_forward_status(account_id)
        if st.get("state") == "done":
            return st["result"]
        if st.get("state") == "failed":
            raise BillingError(st.get("error") or "fast-forward failed", retryable=True)
        time.sleep(2)
    raise BillingError("another fast-forward is still running", retryable=True)


def _wait_clock_ready(account_id: str, clock_id: str, timeout_s: float) -> dict[str, Any]:
    provider = get_provider()
    deadline = time.time() + timeout_s
    while True:
        clock = provider.get_clock(clock_id)
        set_clock_state(account_id, clock["id"], clock["frozen_time"], clock["status"])
        if clock["status"] == "ready":
            return dict(clock)
        if clock["status"] == "internal_failure":
            raise BillingError("Stripe test clock reported internal_failure", retryable=False)
        if time.time() > deadline:
            raise BillingError(f"test clock still {clock['status']} after {timeout_s:.0f} s", retryable=True)
        time.sleep(2)


def _wait_finalized_invoice(account_id: str, old_end: int, timeout_s: float) -> dict[str, Any] | None:
    acct = get_account(account_id)
    provider = get_provider()
    deadline = time.time() + timeout_s
    match = None
    while True:
        for inv in provider.list_invoices(acct["stripe_customer_id"]):
            upsert_invoice(account_id, inv)
            if abs(inv["period_end"] - old_end) < 60 and inv["billing_reason"] != "manual":
                match = inv
        if match and match["status"] != "draft":
            return shape_invoice(match)
        if time.time() > deadline:
            return shape_invoice(match) if match else None
        time.sleep(3)


def fast_forward(account_id: str, *, sync_timeout_s: float = 0, clock_timeout_s: float = CLOCK_TIMEOUT_S) -> dict[str, Any]:
    """Advance the account's test clock past period end and return the finalized invoice summary.

    `sync_timeout_s` optionally waits for Stripe's meter summaries to match the
    ledger first. It isn't needed for correctness (Stripe bills accepted events
    even before they show in summaries), only for a calmer Billing page.
    """
    claimed, prior = _claim(account_id)
    if not claimed:
        return _wait_for_other(account_id, clock_timeout_s + INVOICE_TIMEOUT_S)
    started = time.time()
    warnings: list[str] = []
    try:
        acct = get_account(account_id)
        if not acct["test_clock_id"]:
            raise BillingError("this account isn't on a Stripe test clock", retryable=False)
        provider = get_provider()
        clock = provider.get_clock(acct["test_clock_id"])

        if prior and prior.get("old_end"):
            old_start, old_end, target = int(prior["old_start"]), int(prior["old_end"]), int(prior["target"])
        else:
            acct = sync_account(account_id)
            old_start, old_end = int(acct["period_start"]), int(acct["period_end"])
            target = old_end + ADVANCE_PAST_END_S
        _save(account_id, step="draining", old_start=old_start, old_end=old_end, target=target)

        if clock["status"] == "ready" and clock["frozen_time"] < target:
            left = drain(account_id, DRAIN_TIMEOUT_S)
            if left:
                warnings.append(f"{left} usage rows were still unsent when the clock moved; they won't be on this invoice")
            if sync_timeout_s > 0:
                _save(account_id, step="waiting_for_stripe")
                deadline = time.time() + sync_timeout_s
                while not in_sync(reconcile_once(account_id)) and time.time() < deadline:
                    time.sleep(5)
            _save(account_id, step="advancing")
            set_clock_state(account_id, clock["id"], clock["frozen_time"], "advancing")  # outbox holds this account
            provider.advance_clock(acct["test_clock_id"], target)

        _save(account_id, step="waiting_for_clock")
        clock = _wait_clock_ready(account_id, acct["test_clock_id"], clock_timeout_s)
        acct = sync_account(account_id)  # new period; account time jumps to the clock
        _save(account_id, step="waiting_for_invoice")
        invoice = _wait_finalized_invoice(account_id, old_end, INVOICE_TIMEOUT_S)
        if invoice is None:
            warnings.append("Stripe hasn't produced the invoice for the closed period yet")
        elif invoice["status"] == "draft":
            warnings.append("the invoice is still a draft; it finalizes shortly")
        clear_preview_cache(account_id)

        result = {
            "account_id": account_id,
            "clock_time": clock["frozen_time"],
            "closed_period": {"start": old_start, "end": old_end},
            "new_period": {"start": acct["period_start"], "end": acct["period_end"]},
            "invoice": invoice,
            "warnings": warnings,
            "took_s": round(time.time() - started, 1),
        }
        _save(account_id, state="done", step="done", result=result, finished_at=time.time())
        return result
    except Exception as e:
        _save(account_id, state="failed", error=str(getattr(e, "message", e)), finished_at=time.time())
        try:  # never leave the outbox holding this account's rows
            acct = get_account(account_id)
            if acct["test_clock_id"]:
                c = get_provider().get_clock(acct["test_clock_id"])
                set_clock_state(account_id, c["id"], c["frozen_time"], c["status"])
        except Exception:  # noqa: BLE001
            pass
        raise


def start_fast_forward(account_id: str) -> dict[str, Any]:
    """Run fast_forward in a background thread and return the current status at once (for the API)."""
    st = fast_forward_status(account_id)
    if st.get("state") == "running" and time.time() - float(st.get("updated_at", 0)) < LOCK_STALE_S:
        return st

    def run() -> None:
        try:
            fast_forward(account_id)
        except Exception as e:  # noqa: BLE001 - the failure is in the kv status
            log.warning("fast-forward for %s failed: %s", account_id, e)

    threading.Thread(target=run, name=f"fast-forward-{account_id}", daemon=True).start()
    time.sleep(0.2)
    return fast_forward_status(account_id)
