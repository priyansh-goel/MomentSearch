"""Billing logic against a fake provider: no network, no Stripe key needed.

The real-Stripe end-to-end check is scripts/billing_smoke.py.
"""

from __future__ import annotations

import time
from typing import Any

import pytest

from momentsearch import db
from momentsearch.billing import checkout, events, ledger, outbox
from momentsearch.billing.accounts import set_clock_state
from momentsearch.billing.provider import BillingError, DuplicateMeterEvent, MeterEventTooNew, set_provider
from momentsearch.ids import new_id
from momentsearch.meters import METER, SIGNUP_CREDIT_MICRO


class FakeProvider:
    """Records meter events and grants; failure modes are scripted per test."""

    name = "fake"

    def __init__(self) -> None:
        self.events: list[dict[str, Any]] = []
        self.grants: dict[str, dict[str, Any]] = {}
        self.fail_with: list[Exception] = []
        self.clock_frozen = 0
        self.sessions: dict[str, dict[str, Any]] = {}

    def get_unit_prices(self) -> dict[str, dict[str, Any]]:
        return {}

    def send_meter_event(self, *, meter: str, customer_id: str, value: float, identifier: str, timestamp: int) -> None:
        if self.fail_with:
            raise self.fail_with.pop(0)
        if any(e["identifier"] == identifier for e in self.events):
            raise DuplicateMeterEvent("An event already exists with identifier", retryable=False)
        self.events.append({"meter": meter, "customer": customer_id, "value": value, "identifier": identifier, "timestamp": timestamp})

    def get_clock(self, clock_id: str) -> dict[str, Any]:
        return {"id": clock_id, "frozen_time": self.clock_frozen, "status": "ready"}

    def grant_credit(self, customer_id: str, amount_micro: int, *, category: str, name: str, idempotency_key: str, metadata: dict[str, str]) -> dict[str, Any]:
        grant = self.grants.setdefault(
            idempotency_key,
            {"id": f"credgr_{len(self.grants)}", "amount_micro": amount_micro, "category": category, "name": name, "effective_at": None, "metadata": metadata},
        )
        return grant

    def get_checkout_session(self, session_id: str) -> dict[str, Any]:
        return self.sessions[session_id]


@pytest.fixture()
def fake() -> FakeProvider:
    db.init()
    p = FakeProvider()
    set_provider(p)  # type: ignore[arg-type]
    yield p
    set_provider(None)


def make_account(*, clock: bool = False, has_card: bool = False, offset: float = 0.0) -> str:
    aid = new_id("acct")
    now = time.time()
    with db.tx() as c:
        c.execute(
            "INSERT INTO accounts(id, name, stripe_customer_id, stripe_subscription_id, test_clock_id, clock_offset_s, has_card, "
            "period_start, period_end, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (aid, "Test", f"cus_{aid}", f"sub_{aid}", f"clock_{aid}" if clock else None, offset, int(has_card),
             now + offset - 3600, now + offset + 30 * 86400, now),
        )
        c.execute(
            "INSERT INTO credit_grants(id, account_id, stripe_credit_grant_id, amount_micro, category, created_at) VALUES(?,?,?,?,?,?)",
            (new_id("cg"), aid, f"credgr_{aid}", SIGNUP_CREDIT_MICRO, "promotional", now),
        )
    return aid


def use(aid: str, meter: str, value: float, usage_id: str | None = None) -> dict[str, Any]:
    with db.tx() as c:
        return ledger.record_usage(c, aid, meter, value, source_type="test", source_id="t", usage_id=usage_id)


def test_record_usage_rounds_and_dedupes(fake: FakeProvider) -> None:
    aid = make_account()
    row = use(aid, "storage_gb_months", 0.5 / 730)
    assert row["value"] == round(0.5 / 730, 12)
    assert row["cost_micro"] == pytest.approx(row["value"] * METER["storage_gb_months"].default_price_micro)
    first = use(aid, "clip_exports", 1, usage_id="use_clip_abc" + aid)
    again = use(aid, "clip_exports", 1, usage_id="use_clip_abc" + aid)
    assert first == again
    assert db.scalar("SELECT COUNT(*) FROM usage_events WHERE account_id=?", (aid,)) == 2


def test_balance_counts_period_usage_and_finalized_credits(fake: FakeProvider) -> None:
    aid = make_account()
    use(aid, "answers_generated", 1)  # $0.02
    with db.tx() as c:  # an old row outside the period, and invoices in different states
        c.execute(
            "INSERT INTO usage_events(id, account_id, meter, value, unit_price_micro, cost_micro, occurred_at, created_at) "
            "VALUES(?,?,?,?,?,?,?,?)",
            (new_id("use"), aid, "answers_generated", 1, 20_000, 20_000, time.time() - 90 * 86400, time.time()),
        )
        for status, credits in (("paid", 90_000), ("draft", 1_000_000), ("void", 1_000_000)):
            c.execute(
                "INSERT INTO invoices(id, account_id, status, credits_applied_micro, created_at, updated_at) VALUES(?,?,?,?,?,?)",
                (new_id("in"), aid, status, credits, time.time(), time.time()),
            )
    b = ledger.balance(aid)
    assert b["applied_micro"] == 90_000
    assert b["period_cost_micro"] == pytest.approx(20_000)
    assert b["balance_micro"] == pytest.approx(SIGNUP_CREDIT_MICRO - 90_000 - 20_000)


def test_spend_cap(fake: FakeProvider) -> None:
    aid = make_account()
    use(aid, "video_minutes_indexed", 248)  # $4.96 of $5
    with pytest.raises(ledger.InsufficientCredit) as e:
        ledger.require_affordable(aid, 60_000, what="This video")
    assert e.value.message == "This video needs $0.06 and $0.04 of credit is left."
    ledger.require_affordable(make_account(has_card=True), 10**9)  # a saved card lifts the cap


def test_outbox_sends_once_and_treats_duplicates_as_sent(fake: FakeProvider) -> None:
    aid = make_account()
    row = use(aid, "retrievals", 1)
    assert outbox.flush_once(aid) == 1
    with db.tx() as c:
        c.execute("UPDATE usage_events SET status='pending', next_attempt_at=0 WHERE id=?", (row["id"],))
    assert outbox.flush_once(aid) == 1  # duplicate identifier -> sent
    assert len(fake.events) == 1 and fake.events[0]["identifier"] == row["id"]


def test_outbox_backoff_and_permanent_failure(fake: FakeProvider) -> None:
    aid = make_account()
    a = use(aid, "answers_generated", 1)
    b = use(aid, "answers_generated", 1)
    fake.fail_with = [BillingError("connection reset", retryable=True)]
    assert outbox.flush_once(aid) == 0
    ra = db.one("SELECT * FROM usage_events WHERE id=?", (a["id"],))
    rb = db.one("SELECT * FROM usage_events WHERE id=?", (b["id"],))
    assert ra["status"] == "pending" and ra["attempts"] == 1 and ra["next_attempt_at"] > time.time()
    assert rb["attempts"] == 0 and rb["next_attempt_at"] > time.time()  # held back with its group, not attempted
    with db.tx() as c:
        c.execute("UPDATE usage_events SET next_attempt_at=0 WHERE account_id=?", (aid,))
    fake.fail_with = [BillingError("No such customer", retryable=False)]
    assert outbox.flush_once(aid) == 1
    assert db.one("SELECT status FROM usage_events WHERE id=?", (a["id"],))["status"] == "failed"
    assert outbox.requeue_failed(aid) == 1


def test_outbox_clamps_to_test_clock_and_refreshes_when_stale(fake: FakeProvider) -> None:
    aid = make_account(clock=True)
    frozen = int(time.time()) - 7200
    set_clock_state(aid, f"clock_{aid}", frozen, "ready")
    use(aid, "retrievals", 1)
    assert outbox.flush_once(aid) == 1
    assert fake.events[-1]["timestamp"] == frozen
    # A stale cached clock: Stripe says "too new", we re-read the clock and retry once.
    fake.clock_frozen = frozen - 60
    fake.fail_with = [MeterEventTooNew("cannot be in future", retryable=True)]
    use(aid, "retrievals", 1)
    assert outbox.flush_once(aid) == 1
    assert fake.events[-1]["timestamp"] == frozen - 60


def test_outbox_holds_rows_while_clock_advances(fake: FakeProvider) -> None:
    aid = make_account(clock=True)
    set_clock_state(aid, f"clock_{aid}", int(time.time()), "advancing")
    use(aid, "retrievals", 1)
    assert outbox.flush_once(aid) == 0 and not fake.events
    set_clock_state(aid, f"clock_{aid}", int(time.time()), "ready")
    assert outbox.flush_once(aid) == 1


def test_storage_snapshot_once_per_interval(fake: FakeProvider) -> None:
    aid = make_account()
    idx = new_id("idx")
    with db.tx() as c:
        c.execute("INSERT INTO indexes(id, account_id, name, created_at) VALUES(?,?,?,?)", (idx, aid, "Main", time.time()))
        c.execute(
            "INSERT INTO videos(id, account_id, index_id, size_bytes, status, created_at) VALUES(?,?,?,?,?,?)",
            (new_id("vid"), aid, idx, 500_000_000, "ready", time.time()),
        )
    assert outbox.storage_snapshot_once() >= 1
    assert outbox.storage_snapshot_once() == 0
    row = db.one("SELECT value FROM usage_events WHERE account_id=? AND meter='storage_gb_months'", (aid,))
    assert row["value"] == pytest.approx(0.5 / 730)


def test_topup_fulfillment_is_idempotent(fake: FakeProvider) -> None:
    aid = make_account()
    fake.sessions["cs_1"] = {
        "id": "cs_1", "mode": "payment", "status": "complete", "payment_status": "paid", "amount_total": 1000,
        "currency": "usd", "customer_id": f"cus_{aid}", "setup_payment_method": None, "metadata": {"account_id": aid}, "url": None,
    }
    first = checkout.fulfill_checkout_session("cs_1")
    second = checkout.fulfill_checkout_session("cs_1")
    assert first["status"] == second["status"] == "fulfilled" and second["already"]
    assert len(fake.grants) == 1
    assert ledger.balance(aid)["grants_micro"] == SIGNUP_CREDIT_MICRO + 10_000_000


def test_handle_event_dedupes(fake: FakeProvider) -> None:
    ev = {"id": new_id("evt"), "type": "something.unhandled", "created": int(time.time()), "data": {"object": {}}}
    events.handle_event(ev, "poll")
    events.handle_event(ev, "webhook")
    assert db.scalar("SELECT COUNT(*) FROM stripe_events WHERE id=?", (ev["id"],)) == 1
