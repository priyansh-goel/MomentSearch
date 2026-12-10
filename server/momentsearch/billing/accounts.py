"""Accounts: one Stripe Customer, one subscription with every meter, and $5 of free credit each.

Demo accounts live on a Stripe test clock so we can fast-forward to a real
invoice. Two clock facts matter (both verified in our sandbox):
- Stripe stamps the subscription, grants, and invoices with the clock's frozen time.
- Meter events are rejected if their timestamp is more than 300 s past the
  frozen time. The outbox clamps to the frozen time we keep in kv here.
"""

from __future__ import annotations

import datetime as dt
import logging
import time
from typing import Any

from .. import db
from ..ids import hash_key, new_api_key, new_id
from ..meters import SIGNUP_CREDIT_MICRO
from .ledger import account_now
from .provider import BillingError, get_provider

log = logging.getLogger(__name__)

DAYS_UNTIL_DUE = 7
SIGNUP_GRANT_NAME = "MomentSearch free credit"


def first_of_next_month_utc(ts: float) -> int:
    d = dt.datetime.fromtimestamp(ts, dt.timezone.utc)
    return int(dt.datetime(d.year + d.month // 12, d.month % 12 + 1, 1, tzinfo=dt.timezone.utc).timestamp())


def get_account(account_id: str) -> dict[str, Any]:
    row = db.row_dict(db.one("SELECT * FROM accounts WHERE id=?", (account_id,)))
    if row is None:
        raise KeyError(f"no account {account_id}")
    return row


def account_for_customer(customer_id: str | None) -> dict[str, Any] | None:
    if not customer_id:
        return None
    return db.row_dict(db.one("SELECT * FROM accounts WHERE stripe_customer_id=?", (customer_id,)))


def account_for_clock(clock_id: str | None) -> dict[str, Any] | None:
    if not clock_id:
        return None
    return db.row_dict(db.one("SELECT * FROM accounts WHERE test_clock_id=?", (clock_id,)))


# Clock state in kv: {"clock_id", "frozen_time", "status", "updated_at"}


def clock_state(account_id: str) -> dict[str, Any] | None:
    return db.kv_get(f"clock:{account_id}")


def set_clock_state(account_id: str, clock_id: str, frozen_time: int, status: str) -> None:
    db.kv_set(f"clock:{account_id}", {"clock_id": clock_id, "frozen_time": int(frozen_time), "status": status, "updated_at": time.time()})


def create_account(
    name: str, email: str, kind: str = "creator", *, demo: bool = False, use_test_clock: bool = True
) -> dict[str, Any]:
    """Create the Stripe side first, then the local rows in one transaction.

    Returns {"account": row, "api_key": plaintext (shown once), "index_id": ...}.
    """
    provider = get_provider()
    account_id = new_id("acct")
    now = time.time()
    clock = None
    customer_id: str | None = None
    try:
        if use_test_clock:
            clock = provider.create_test_clock(f"MS {name}", int(now))
        customer_id = provider.create_customer(name=name, email=email, account_id=account_id, clock_id=clock["id"] if clock else None)
        clock_time = clock["frozen_time"] if clock else int(now)
        sub = provider.create_subscription(
            customer_id, account_id=account_id, anchor=first_of_next_month_utc(clock_time), days_until_due=DAYS_UNTIL_DUE
        )
        grant = provider.grant_credit(
            customer_id,
            SIGNUP_CREDIT_MICRO,
            category="promotional",
            name=SIGNUP_GRANT_NAME,
            idempotency_key=f"ms-signup-{account_id}",
            metadata={"account_id": account_id, "ms_source": "signup"},
        )
    except Exception:
        _cleanup_partial(clock["id"] if clock else None, customer_id)
        raise

    api_key = new_api_key()
    index_id = new_id("idx")
    with db.tx() as c:
        c.execute(
            "INSERT INTO accounts(id, name, email, kind, stripe_customer_id, stripe_subscription_id, test_clock_id, "
            "clock_offset_s, has_card, period_start, period_end, collection_method, is_demo, created_at) "
            "VALUES(?,?,?,?,?,?,?,0,0,?,?,?,?,?)",
            (account_id, name, email, kind, customer_id, sub["id"], clock["id"] if clock else None,
             sub["period_start"], sub["period_end"], sub["collection_method"], int(demo), now),
        )
        c.execute(
            "INSERT INTO credit_grants(id, account_id, stripe_credit_grant_id, amount_micro, category, name, created_at) "
            "VALUES(?,?,?,?,?,?,?)",
            (new_id("cg"), account_id, grant["id"], grant["amount_micro"], "promotional", grant["name"], account_now(account_id, c)),
        )
        c.execute("INSERT INTO indexes(id, account_id, name, created_at) VALUES(?,?,?,?)", (index_id, account_id, "Main", now))
        c.execute(
            "INSERT INTO api_keys(id, account_id, name, hashed_key, prefix, last4, created_at) VALUES(?,?,?,?,?,?,?)",
            (new_id("key"), account_id, "Default", hash_key(api_key), "ms_test_", api_key[-4:], now),
        )
        if clock:
            set_clock_state(account_id, clock["id"], clock["frozen_time"], clock["status"])
    return {"account": get_account(account_id), "api_key": api_key, "index_id": index_id}


def _cleanup_partial(clock_id: str | None, customer_id: str | None) -> None:
    """Best effort: a failed account creation shouldn't leave orphans in Stripe. Deleting a clock deletes its customers."""
    provider = get_provider()
    try:
        if clock_id:
            provider.delete_clock(clock_id)
        elif customer_id:
            provider.delete_customer(customer_id)
    except BillingError as e:
        log.warning("cleanup after failed account creation failed: %s", e)


def sync_account(account_id: str) -> dict[str, Any]:
    """Refresh period, collection method, card, and clock from Stripe.

    A card saved anywhere (Checkout setup or the Portal) switches the
    subscription to charge_automatically. If the test clock is ahead of
    account time (advanced here or in the Dashboard), account time jumps
    forward to it so new usage lands in Stripe's current period.
    """
    provider = get_provider()
    acct = get_account(account_id)
    sub = provider.get_subscription(acct["stripe_subscription_id"]) if acct["stripe_subscription_id"] else None
    card = provider.get_default_card(acct["stripe_customer_id"]) if acct["stripe_customer_id"] else None
    if card and sub and sub["collection_method"] != "charge_automatically":
        card = provider.save_card(acct["stripe_customer_id"], sub["id"], card["payment_method"])
        sub = provider.get_subscription(sub["id"])

    offset = float(acct["clock_offset_s"] or 0)
    if acct["test_clock_id"]:
        clock = provider.get_clock(acct["test_clock_id"])
        set_clock_state(account_id, clock["id"], clock["frozen_time"], clock["status"])
        if clock["status"] == "ready" and clock["frozen_time"] > time.time() + offset:
            offset = clock["frozen_time"] - time.time()

    with db.tx() as c:
        c.execute(
            "UPDATE accounts SET period_start=COALESCE(?, period_start), period_end=COALESCE(?, period_end), "
            "collection_method=COALESCE(?, collection_method), has_card=?, card_brand=?, card_last4=?, clock_offset_s=? WHERE id=?",
            (sub["period_start"] if sub else None, sub["period_end"] if sub else None, sub["collection_method"] if sub else None,
             int(bool(card)), card["brand"] if card else None, card["last4"] if card else None, offset, account_id),
        )
    return get_account(account_id)
