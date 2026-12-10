"""End-to-end billing check against the real Stripe sandbox.

Runs setup, creates a test-clock account, records one usage row per meter
(decimals included), flushes them as meter events, waits for Stripe's
summaries to match, checks the invoice preview and credits, fast-forwards to a
finalized invoice, and creates Checkout and Portal URLs. Prints PASS/FAIL per
step and cleans up the smoke customer and its test clock.

Uses a throwaway data dir, so the real data/momentsearch.sqlite is untouched.

Run:  cd server && uv run python scripts/billing_smoke.py [--keep]
Takes about 3-6 minutes (Stripe aggregates meter events asynchronously).
"""

from __future__ import annotations

import os
import sys
import tempfile
import threading
import time
import traceback
from pathlib import Path
from typing import Any, Callable

SMOKE_DIR = tempfile.mkdtemp(prefix="ms_smoke_")
os.environ["MS_DATA_DIR"] = SMOKE_DIR  # before any momentsearch import reads settings
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import stripe_setup  # noqa: E402
from momentsearch import db  # noqa: E402
from momentsearch.billing import accounts, checkout, events, ledger, outbox, portal, prices, reconcile, testclock  # noqa: E402
from momentsearch.billing.provider import BillingError, get_provider  # noqa: E402
from momentsearch.ids import stable_hash  # noqa: E402
from momentsearch.meters import METERS, SIGNUP_CREDIT_MICRO, usd  # noqa: E402

KEEP = "--keep" in sys.argv
USAGE = {"video_minutes_indexed": 3.1, "storage_gb_months": 0.000685, "retrievals": 1, "answers_generated": 1, "clip_exports": 1}
results: list[tuple[str, bool, str]] = []
ctx: dict[str, Any] = {}


def step(name: str, fn: Callable[[], str], critical: bool = True) -> bool:
    t0 = time.time()
    try:
        detail = fn() or ""
        ok = True
    except AssertionError as e:
        ok, detail = False, f"assertion: {e}"
    except Exception as e:  # noqa: BLE001
        ok, detail = False, f"{type(e).__name__}: {getattr(e, 'message', e)}"
        traceback.print_exc()
    results.append((name, ok, detail))
    print(f"[{'PASS' if ok else 'FAIL'}] {name} ({time.time() - t0:.1f}s) {detail}", flush=True)
    if not ok and critical:
        finish()
    return ok


def money(micro: float) -> str:
    return f"${usd(micro)}"


# Steps


def s_setup() -> str:
    state = stripe_setup.main()
    assert len(state["meters"]) == len(METERS) and len(state["topups"]) == 3 and state["portal_configuration"]
    return f"{len(state['meters'])} meters/prices, {len(state['topups'])} top-up prices, portal {state['portal_configuration']}"


def s_prices() -> str:
    db.init()
    prices.refresh_prices()
    table = prices.price_table()
    assert all(p["source"] == "stripe" for p in table.values()), table
    return ", ".join(f"{m}={money(p['unit_price_micro'])}" for m, p in table.items())


def s_create_account() -> str:
    created = accounts.create_account(f"MS smoke {int(time.time())}", "smoke@example.com", demo=False, use_test_clock=True)
    acct = created["account"]
    ctx.update(account=acct, account_id=acct["id"], api_key=created["api_key"])
    # Ignore event history from before this run.
    db.kv_set(events.CURSOR_KEY, time.time() - 5)
    db.kv_set(events.V2_CURSOR_KEY, time.time() - 5)
    anchor = accounts.first_of_next_month_utc(acct["period_start"])
    assert acct["period_end"] == anchor, (acct["period_end"], anchor)
    assert acct["test_clock_id"] and acct["stripe_subscription_id"] and created["api_key"].startswith("ms_test_")
    return f"{acct['id']} customer={acct['stripe_customer_id']} clock={acct['test_clock_id']} period ends {time.strftime('%Y-%m-%d', time.gmtime(acct['period_end']))}"


def s_starting_balance() -> str:
    b = ledger.balance(ctx["account_id"])
    assert b["grants_micro"] == SIGNUP_CREDIT_MICRO and b["balance_micro"] == SIGNUP_CREDIT_MICRO, b
    return f"balance {money(b['balance_micro'])}"


def s_record_usage() -> str:
    aid = ctx["account_id"]
    with db.tx() as c:
        rows = [
            ledger.record_usage(c, aid, m, v, source_type="smoke", source_id=m,
                                usage_id=f"use_clip_{stable_hash(aid, 'smoke-clip')}" if m == "clip_exports" else None)
            for m, v in USAGE.items()
        ]
        again = ledger.record_usage(c, aid, "clip_exports", 1, source_type="smoke", source_id="clip",
                                    usage_id=f"use_clip_{stable_hash(aid, 'smoke-clip')}")
    assert again["id"] == rows[-1]["id"], "repeat clip should reuse its row"
    n = db.scalar("SELECT COUNT(*) FROM usage_events WHERE account_id=?", (aid,))
    assert n == 5, n
    totals = ledger.period_totals(aid)
    assert all(abs(totals[m]["value"] - v) < 1e-12 for m, v in USAGE.items()), totals
    cost = sum(t["cost_micro"] for t in totals.values())
    b = ledger.balance(aid)
    assert abs(b["balance_micro"] - (SIGNUP_CREDIT_MICRO - cost)) < 1e-6
    ctx["ledger_cost"] = cost
    return f"5 rows (repeat clip deduped), period cost {money(cost)}, balance {money(b['balance_micro'])}"


def s_spend_cap() -> str:
    aid = ctx["account_id"]
    ledger.require_affordable(aid, 60_000, what="This video")
    try:
        ledger.require_affordable(aid, 10_000_000, what="This video")
    except ledger.InsufficientCredit as e:
        return f"small action allowed; $10 action blocked: '{e.message}'"
    raise AssertionError("expected InsufficientCredit")


def s_flush() -> str:
    aid = ctx["account_id"]
    sent = outbox.flush_once(aid)
    rows = db.all_("SELECT status, stripe_error FROM usage_events WHERE account_id=?", (aid,))
    assert sent == 5 and all(r["status"] == "sent" for r in rows), [dict(r) for r in rows]
    # Re-send one row: Stripe answers "duplicate identifier", which must count as sent (no double billing).
    with db.tx() as c:
        c.execute("UPDATE usage_events SET status='pending', next_attempt_at=0 WHERE account_id=? AND meter='answers_generated'", (aid,))
    again = outbox.flush_once(aid)
    assert again == 1, again
    return "5 meter events sent; a forced re-send was deduped by Stripe and marked sent"


def s_reconcile() -> str:
    aid = ctx["account_id"]
    t0 = time.time()
    rows: list[dict[str, Any]] = []
    while time.time() - t0 < 180:
        rows = reconcile.reconcile_once(aid)
        if reconcile.in_sync(rows):
            ctx["summary_lag_s"] = round(time.time() - t0)
            return f"in sync after {time.time() - t0:.0f}s: " + ", ".join(f"{r['meter']}={r['stripe_value']}" for r in rows)
        time.sleep(5)
    raise AssertionError(f"not in sync after 180s: {rows}")


def s_preview() -> str:
    p = reconcile.invoice_preview(ctx["account_id"])
    q = {ln["meter"]: ln["quantity"] for ln in p["lines"]}
    assert all(abs(q[m] - v) < 1e-9 for m, v in USAGE.items()), q
    assert p["credits_applied_micro"] == p["subtotal_micro"] > 0 and p["amount_due_micro"] == 0, p
    lines = "; ".join(f"{ln['meter']} {ln['quantity']:g} -> {money(ln['amount_micro'])}" for ln in p["lines"])
    return f"subtotal {money(p['subtotal_micro'])}, credits -{money(p['credits_applied_micro'])}, due {money(p['amount_due_micro'])} [{lines}]"


def s_credit_summary() -> str:
    cb = reconcile.credit_balance_summary(ctx["account_id"])
    assert cb["error"] is None and cb["available_micro"] == SIGNUP_CREDIT_MICRO, cb
    return f"Stripe credit balance {money(cb['available_micro'])} (credits draw down at finalization)"


def s_events() -> str:
    n = events.poll_events_once()
    log = events.event_log(ctx["account_id"])
    assert n >= 1 and log, (n, log)
    return f"{n} events handled; latest: " + " | ".join(e["summary"] for e in log[:3])


def s_fast_forward() -> str:
    aid = ctx["account_id"]
    before = accounts.get_account(aid)
    out: list[Any] = [None, None]

    def call(i: int) -> None:
        try:
            out[i] = testclock.fast_forward(aid)
        except Exception as e:  # noqa: BLE001
            out[i] = e

    threads = [threading.Thread(target=call, args=(i,)) for i in range(2)]  # a double click
    for t in threads:
        t.start()
        time.sleep(0.5)
    for t in threads:
        t.join()
    assert not isinstance(out[0], Exception) and not isinstance(out[1], Exception), out
    r = out[0]
    assert out[1]["clock_time"] == r["clock_time"], "both calls must report the same single advance"
    inv = r["invoice"]
    assert inv and inv["status"] in ("paid", "open"), r
    assert inv["credits_applied_micro"] == inv["subtotal_micro"] > 0 and inv["amount_due_micro"] == 0, inv
    assert inv["hosted_url"], inv
    after = accounts.get_account(aid)
    assert after["period_start"] == before["period_end"], (after["period_start"], before["period_end"])
    assert ledger.account_now(aid) >= after["period_start"]
    clock = get_provider().get_clock(after["test_clock_id"])
    assert clock["frozen_time"] == before["period_end"] + testclock.ADVANCE_PAST_END_S, "clock advanced exactly once"
    ctx["invoice"] = inv
    return (f"{r['took_s']}s; invoice {inv['number']} {inv['status']}: subtotal {money(inv['subtotal_micro'])}, "
            f"credits -{money(inv['credits_applied_micro'])}, due {money(inv['amount_due_micro'])}; "
            f"double call advanced once; {inv['hosted_url']}")


def s_after_advance() -> str:
    aid = ctx["account_id"]
    b = ledger.balance(aid)
    inv = ctx["invoice"]
    assert b["applied_micro"] == inv["credits_applied_micro"] and b["period_cost_micro"] == 0, b
    cb = reconcile.credit_balance_summary(aid)
    assert cb["available_micro"] == b["balance_micro"], (cb, b)
    # New usage after the advance must be accepted (timestamp clamped to the clock) and land in the new period.
    with db.tx() as c:
        ledger.record_usage(c, aid, "retrievals", 1, source_type="smoke", source_id="after")
    assert outbox.flush_once(aid) == 1
    row = db.one("SELECT status, stripe_error FROM usage_events WHERE account_id=? AND source_id='after'", (aid,))
    assert row["status"] == "sent", dict(row)
    return f"ledger balance {money(b['balance_micro'])} == Stripe {money(cb['available_micro'])}; post-advance usage accepted"


def s_paid_grant_and_card() -> str:
    """What a completed top-up and card setup do, minus the hosted page we can't click through headlessly."""
    aid = ctx["account_id"]
    acct = accounts.get_account(aid)
    p = get_provider()
    key = f"ms-smoke-paid-{aid}"
    g1 = p.grant_credit(acct["stripe_customer_id"], 10_000_000, category="paid", name="Top-up $10.00", idempotency_key=key, metadata={"account_id": aid, "ms_source": "topup"})
    g2 = p.grant_credit(acct["stripe_customer_id"], 10_000_000, category="paid", name="Top-up $10.00", idempotency_key=key, metadata={"account_id": aid, "ms_source": "topup"})
    assert g1["id"] == g2["id"] and g1["category"] == "paid", (g1, g2)
    cb = reconcile.credit_balance_summary(aid)
    card = p.save_card(acct["stripe_customer_id"], acct["stripe_subscription_id"], "pm_card_visa")
    synced = accounts.sync_account(aid)
    assert synced["has_card"] == 1 and synced["collection_method"] == "charge_automatically", synced
    return (f"paid grant {g1['id']} (idempotent), Stripe credit now {money(cb['available_micro'])}; "
            f"card {card['brand']} ending {card['last4']} saved, subscription now charge_automatically")


def s_checkout() -> str:
    aid = ctx["account_id"]
    url = checkout.create_topup_session(aid, checkout.pack_for(60_000), "/sources")
    assert url.startswith("https://checkout.stripe.com/")
    session_id = url.split("/pay/")[1].split("#")[0]
    unpaid = checkout.fulfill_checkout_session(session_id)
    assert unpaid["status"] == "unpaid", unpaid
    setup_url = checkout.create_card_setup_session(aid, "/billing")
    portal_url = portal.create_portal_session(aid, "/billing")
    assert setup_url.startswith("https://checkout.stripe.com/") and portal_url.startswith("https://billing.stripe.com/")
    print(f"       top-up ($10, pay with 4242 4242 4242 4242, then complete 3DS): {url}")
    print(f"       save card: {setup_url}")
    print(f"       portal:    {portal_url}")
    return "top-up, card-setup and portal URLs created; unpaid session correctly not fulfilled"


def s_webhook_verify() -> str:
    import stripe

    payload = b'{"id":"evt_smoke","type":"invoice.paid","created":1,"data":{"object":{}}}'
    secret = "whsec_smoke_only"
    header = stripe.WebhookSignature.generate_signature_header(payload.decode(), secret)
    ok = get_provider().verify_webhook(payload, header, secret)
    assert ok["id"] == "evt_smoke"
    try:
        get_provider().verify_webhook(payload, f"t={int(time.time())},v1=bad", secret)
    except BillingError:
        return "valid signature accepted, bad signature rejected"
    raise AssertionError("bad signature accepted")


def cleanup() -> None:
    acct = ctx.get("account")
    if not acct or KEEP:
        if acct:
            print(f"--keep: leaving {acct['stripe_customer_id']} on clock {acct['test_clock_id']}")
        return
    try:
        get_provider().delete_clock(acct["test_clock_id"])  # also deletes the customer
        print(f"cleanup: deleted test clock {acct['test_clock_id']} and customer {acct['stripe_customer_id']}")
    except BillingError as e:
        print(f"cleanup failed: {e.message}")


def finish() -> None:
    cleanup()
    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)}/{len(results)} steps passed" + (f"; FAILED: {', '.join(r[0] for r in failed)}" if failed else ""))
    if ctx.get("summary_lag_s") is not None:
        print(f"Stripe meter summary lag this run: ~{ctx['summary_lag_s']}s")
    sys.exit(1 if failed else 0)


def main() -> None:
    print(f"smoke data dir: {SMOKE_DIR}")
    step("stripe_setup (idempotent)", s_setup)
    step("prices from Stripe", s_prices)
    step("create account (customer, clock, subscription, $5 grant)", s_create_account)
    step("starting balance", s_starting_balance)
    step("record usage, one row per meter", s_record_usage)
    step("spend cap (402 logic)", s_spend_cap, critical=False)
    step("outbox flush + duplicate identifier", s_flush)
    step("reconcile: Stripe summaries match ledger", s_reconcile)
    step("invoice preview shows usage and $5 credit", s_preview, critical=False)
    step("Stripe credit balance summary", s_credit_summary, critical=False)
    step("events poller", s_events, critical=False)
    step("fast-forward to finalized invoice (called twice at once)", s_fast_forward)
    step("balance after invoice + post-advance usage", s_after_advance, critical=False)
    step("paid credit grant + saved card (API level)", s_paid_grant_and_card, critical=False)
    step("checkout, card setup, portal URLs", s_checkout, critical=False)
    step("webhook signature verification", s_webhook_verify, critical=False)
    finish()


if __name__ == "__main__":
    main()
