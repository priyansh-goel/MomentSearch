"""Checkout: credit top-ups (mode=payment) and saving a card (mode=setup).

A paid top-up becomes a `category=paid` Stripe credit grant. Fulfillment can
arrive three ways (webhook, the events poller, the success page) and is
idempotent twice over: `credit_grants.checkout_session_id` is UNIQUE locally,
and the Stripe call uses an idempotency key derived from the session id.

India note: Checkout always collects name and billing address (export rules),
and every card payment asks for 3DS in test mode; Checkout shows that step.
"""

from __future__ import annotations

import sqlite3
from typing import Any
from urllib.parse import quote

from .. import db
from ..ids import new_id
from ..meters import TOPUP_LOOKUP_KEYS, usd
from .accounts import account_for_customer, get_account
from .ledger import account_now
from .provider import get_provider

CENTS_TO_MICRO = 10_000


def _urls(return_path: str) -> tuple[str, str]:
    from ..origin import console_url

    base = console_url()  # back to the console the person is using: localhost or the Tailscale link
    path = return_path if return_path.startswith("/") else f"/{return_path}"
    success = f"{base}/billing/return?session_id={{CHECKOUT_SESSION_ID}}&return={quote(path, safe='')}"
    return success, f"{base}{path}"


def pack_for(need_micro: float) -> int:
    """The smallest top-up pack that covers `need_micro` (the largest if none does)."""
    packs = sorted(TOPUP_LOOKUP_KEYS)
    return next((p for p in packs if p * 1_000_000 >= need_micro), packs[-1])


def create_topup_session(account_id: str, pack_usd: int, return_path: str = "/billing") -> str:
    if pack_usd not in TOPUP_LOOKUP_KEYS:
        raise ValueError(f"top-up packs are {sorted(TOPUP_LOOKUP_KEYS)}")
    acct = get_account(account_id)
    provider = get_provider()
    success, cancel = _urls(return_path)
    session = provider.create_topup_checkout(
        customer_id=acct["stripe_customer_id"],
        pack_usd=pack_usd,
        success_url=success,
        cancel_url=cancel,
        metadata={"account_id": account_id, "kind": "topup", "pack_usd": str(pack_usd)},
    )
    return session["url"] or ""


def create_card_setup_session(account_id: str, return_path: str = "/billing") -> str:
    acct = get_account(account_id)
    success, cancel = _urls(return_path)
    session = get_provider().create_card_setup_checkout(
        customer_id=acct["stripe_customer_id"],
        success_url=success,
        cancel_url=cancel,
        metadata={"account_id": account_id, "kind": "card_setup"},
    )
    return session["url"] or ""


def _grant_for_session(session_id: str) -> dict[str, Any] | None:
    return db.row_dict(db.one("SELECT * FROM credit_grants WHERE checkout_session_id=?", (session_id,)))


def fulfill_checkout_session(session_id: str) -> dict[str, Any]:
    """Turn a completed Checkout Session into a credit grant or a saved card. Safe to call any number of times."""
    existing = _grant_for_session(session_id)
    if existing:
        return {"status": "fulfilled", "kind": "topup", "account_id": existing["account_id"], "grant": existing, "already": True}

    provider = get_provider()
    s = provider.get_checkout_session(session_id)
    acct = None
    if s["metadata"].get("account_id"):
        acct = db.row_dict(db.one("SELECT * FROM accounts WHERE id=?", (s["metadata"]["account_id"],)))
    acct = acct or account_for_customer(s["customer_id"])
    if acct is None:
        return {"status": "ignored", "reason": "no MomentSearch account for this session", "session_id": session_id}

    if s["mode"] == "payment":
        return _fulfill_topup(acct, s)
    if s["mode"] == "setup":
        return _fulfill_card(acct, s)
    return {"status": "ignored", "reason": f"mode {s['mode']}", "session_id": session_id}


def _fulfill_topup(acct: dict[str, Any], s: dict[str, Any]) -> dict[str, Any]:
    if s["payment_status"] != "paid":
        return {"status": "unpaid", "kind": "topup", "account_id": acct["id"], "session_id": s["id"]}
    if (s["currency"] or "usd") != "usd" or not s["amount_total"]:
        return {"status": "ignored", "reason": "unexpected currency or amount", "session_id": s["id"]}
    amount_micro = int(s["amount_total"]) * CENTS_TO_MICRO
    grant = get_provider().grant_credit(
        acct["stripe_customer_id"],
        amount_micro,
        category="paid",
        name=f"Top-up ${usd(amount_micro, 2)}",
        idempotency_key=f"ms-topup-{s['id']}",
        metadata={"account_id": acct["id"], "checkout_session_id": s["id"], "ms_source": "topup"},
    )
    already = False
    try:
        with db.tx() as c:
            c.execute(
                "INSERT INTO credit_grants(id, account_id, stripe_credit_grant_id, amount_micro, category, name, checkout_session_id, created_at) "
                "VALUES(?,?,?,?,?,?,?,?)",
                (new_id("cg"), acct["id"], grant["id"], grant["amount_micro"], "paid", grant["name"], s["id"], account_now(acct["id"], c)),
            )
    except sqlite3.IntegrityError:
        already = True  # a concurrent fulfillment (webhook vs. success page) won the race
    return {"status": "fulfilled", "kind": "topup", "account_id": acct["id"], "grant": _grant_for_session(s["id"]), "already": already}


def _fulfill_card(acct: dict[str, Any], s: dict[str, Any]) -> dict[str, Any]:
    if s["status"] != "complete" or not s["setup_payment_method"]:
        return {"status": "incomplete", "kind": "card_setup", "account_id": acct["id"], "session_id": s["id"]}
    card = get_provider().save_card(acct["stripe_customer_id"], acct["stripe_subscription_id"], s["setup_payment_method"])
    with db.tx() as c:
        c.execute(
            "UPDATE accounts SET has_card=1, card_brand=?, card_last4=?, collection_method='charge_automatically' WHERE id=?",
            (card["brand"], card["last4"], acct["id"]),
        )
    return {"status": "fulfilled", "kind": "card_setup", "account_id": acct["id"], "card": dict(card)}
