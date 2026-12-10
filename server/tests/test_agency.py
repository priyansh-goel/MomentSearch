"""Signup, agency clients, and agency search, with Stripe and the models stubbed out."""

from __future__ import annotations

import time
from typing import Any

import pytest
from fastapi.testclient import TestClient

from momentsearch import db
from momentsearch.billing.provider import set_provider
from momentsearch.engine import retrieve as engine_retrieve
from momentsearch.ids import new_id


class SignupProvider:
    """Just enough Stripe to create accounts: clocks, customers, subscriptions, grants."""

    name = "fake"

    def __init__(self) -> None:
        self.customers: list[dict[str, Any]] = []
        self.grants: list[dict[str, Any]] = []

    def get_unit_prices(self) -> dict[str, dict[str, Any]]:
        return {}

    def create_test_clock(self, name: str, frozen_time: int) -> dict[str, Any]:
        return {"id": new_id("clock"), "frozen_time": frozen_time, "status": "ready"}

    def get_clock(self, clock_id: str) -> dict[str, Any]:
        return {"id": clock_id, "frozen_time": int(time.time()), "status": "ready"}

    def create_customer(self, *, name: str, email: str, account_id: str, clock_id: str | None) -> str:
        self.customers.append({"name": name, "email": email, "account_id": account_id, "clock": clock_id})
        return f"cus_{account_id}"

    def create_subscription(self, customer_id: str, **_: Any) -> dict[str, Any]:
        now = int(time.time())
        return {"id": f"sub_{customer_id}", "period_start": now, "period_end": now + 30 * 86400,
                "collection_method": "send_invoice"}

    def grant_credit(self, customer_id: str, amount_micro: int, **kw: Any) -> dict[str, Any]:
        g = {"id": new_id("credgr"), "amount_micro": amount_micro, "category": kw.get("category"),
             "name": kw.get("name"), "effective_at": None, "metadata": kw.get("metadata") or {}}
        self.grants.append({**g, "customer": customer_id})
        return g


@pytest.fixture()
def stripe_fake():
    db.init()
    p = SignupProvider()
    set_provider(p)  # type: ignore[arg-type]
    yield p
    set_provider(None)


@pytest.fixture()
def client():
    from momentsearch.api.app import app

    return TestClient(app)


def _signup(client: TestClient, name: str, kind: str = "creator") -> dict:
    """There's no signup endpoint (accounts are staged); create one the way stage_demo.py does."""
    from momentsearch.api.deps import console_token
    from momentsearch.billing import accounts

    res = accounts.create_account(name, f"{name.lower()}@example.test", kind=kind)
    aid = res["account"]["id"]
    return {"account_id": aid, "token": console_token(aid), "api_key": res["api_key"], "index": res["index_id"]}


def test_signup_routes_are_gone(client):
    assert client.post("/v1/console/signup", json={"name": "X"}).status_code in (404, 405)
    assert client.post("/v1/accounts", json={"name": "X"}).status_code in (404, 405)


def test_new_account_gets_a_stripe_customer_and_the_free_credit(stripe_fake, client):
    out = _signup(client, "Asha")
    row = db.one("SELECT name, kind, stripe_customer_id FROM accounts WHERE id=?", (out["account_id"],))
    assert row["kind"] == "creator" and row["stripe_customer_id"] == f"cus_{out['account_id']}"
    assert [g["amount_micro"] for g in stripe_fake.grants] == [5_000_000]
    state = client.get("/v1/console/state", headers={"Authorization": f"Bearer {out['token']}"}).json()
    assert state["account"]["name"] == "Asha"
    assert out["api_key"].startswith("ms_test_")


def test_only_agencies_add_clients_and_each_client_is_its_own_customer(stripe_fake, client):
    creator = _signup(client, "Solo")
    r = client.post("/v1/console/clients", json={"name": "X"}, headers={"Authorization": f"Bearer {creator['token']}"})
    assert r.status_code == 400

    agency = _signup(client, "Northstar", kind="agency")
    r = client.post("/v1/console/clients", json={"name": "Ravi", "email": "ravi@example.test"},
                    headers={"Authorization": f"Bearer {agency['token']}"})
    assert r.status_code == 200, r.text
    cid = r.json()["id"]
    row = db.one("SELECT parent_account_id, stripe_customer_id FROM accounts WHERE id=?", (cid,))
    assert row["parent_account_id"] == agency["account_id"]
    assert row["stripe_customer_id"] == f"cus_{cid}"  # its own customer, so its own credit and invoice
    assert len(stripe_fake.grants) == 3  # Solo, Northstar, Ravi each got the signup credit


def test_agency_question_ranks_every_client_together_and_bills_the_agency(stripe_fake, client, monkeypatch):
    agency = _signup(client, "Agency", kind="agency")
    h = {"Authorization": f"Bearer {agency['token']}"}
    cid = client.post("/v1/console/clients", json={"name": "Client One"}, headers=h).json()["id"]
    now = time.time()
    vids = {}
    with db.tx() as c:
        for acct in (agency["account_id"], cid):
            idx = db.scalar("SELECT id FROM indexes WHERE account_id=?", (acct,))
            vids[acct] = new_id("vid")
            c.execute("INSERT INTO videos(id, account_id, index_id, title, duration_s, status, segments, created_at)"
                      " VALUES(?,?,?,?,?, 'ready', 10, ?)", (vids[acct], acct, idx, "Video", 80.0, now))

    seen: dict[str, Any] = {}

    def fake_retrieve(account_id, index_id, question, limit=10, video_id=None, scopes=None):
        seen["scopes"] = scopes
        moments = [{"n": 1, "video_id": vids[cid], "title": "T", "channel": "Client One", "start_s": 0.0, "end_s": 8.0,
                    "score": 0.9, "signals": {}, "thumbnail_url": "", "transcript": "", "play_url": "", "segment_ids": [],
                    "account_id": cid}]
        return {"moments": moments, "took_ms": 3, "language": "en"}

    monkeypatch.setattr(engine_retrieve, "retrieve", fake_retrieve)
    r = client.post("/v1/ask", json={"question": "anything", "mode": "clips"}, headers=h)
    assert r.status_code == 200, r.text
    assert sorted(a for a, _ in seen["scopes"]) == sorted([agency["account_id"], cid])  # one query over both
    assert '"client": "Client One"' in r.text
    billed = db.all_("SELECT account_id, meter FROM usage_events WHERE meter='retrievals'"
                     " AND account_id IN (?,?)", (agency["account_id"], cid))
    assert [(b["account_id"], b["meter"]) for b in billed] == [(agency["account_id"], "retrievals")]
