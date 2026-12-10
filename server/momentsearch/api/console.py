"""Console-only endpoints: the account switcher and one live snapshot. Accounts come from scripts/stage_demo.py; there is no signup.

`GET /v1/console/state` returns everything the console renders, already in the
console's own shape (camelCase, milliseconds, micro-dollars). The console polls
it about once a second, so it is built from SQLite plus in-memory caches only:
it never calls Stripe. Background loops in app.py keep those caches fresh.
"""

from __future__ import annotations

import json
import threading
import time
from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from .. import actions, db
from ..config import settings
from ..ids import hash_key, new_api_key, new_id
from ..meters import METERS, cents_decimal_to_micro
from .deps import Caller, authenticate, console_token, note_for_log

router = APIRouter(prefix="/v1/console")

# Accounts the console looked at recently. The billing loops refresh only these.
_active: dict[str, float] = {}
_active_lock = threading.Lock()
# Latest invoice preview per account (filled by the preview loop in app.py).
previews: dict[str, dict] = {}


def mark_active(account_id: str) -> None:
    with _active_lock:
        _active[account_id] = time.time()


def active_accounts(within_s: float = 120) -> list[str]:
    """Accounts the console viewed recently, plus an active agency's clients (their rows show live numbers too)."""
    now = time.time()
    with _active_lock:
        ids = [a for a, t in _active.items() if now - t < within_s]
    for a in list(ids):
        ids += [r["id"] for r in db.all_("SELECT id FROM accounts WHERE parent_account_id=?", (a,)) if r["id"] not in ids]
    return ids


# ---------------------------------------------------------------- switcher


@router.get("/accounts")
def list_accounts():
    # Only billable accounts: the engine bench account has no Stripe customer and isn't a console account.
    # Accounts on the kv "console_hidden" list (test accounts) and their clients stay out of the switcher.
    hidden = set(db.kv_get("console_hidden", []) or [])
    rows = [r for r in db.all_("SELECT id, name, email, kind, parent_account_id, is_demo, created_at FROM accounts"
                               " WHERE stripe_customer_id IS NOT NULL ORDER BY created_at")
            if r["id"] not in hidden and r["parent_account_id"] not in hidden]
    presets = db.kv_get("console_presets", {}) or {}
    by_id = {v: k for k, v in presets.items()}
    return {
        "data": [
            {"id": r["id"], "name": r["name"], "email": r["email"], "kind": r["kind"], "parent": r["parent_account_id"],
             "demo": bool(r["is_demo"]), "preset": by_id.get(r["id"])}
            for r in rows
        ],
        "presets": presets,
        "default": presets.get("demo") or (rows[0]["id"] if rows else None),
    }


class SessionBody(BaseModel):
    account_id: str | None = None
    preset: str | None = None


@router.post("/session")
def session(body: SessionBody):
    account_id = body.account_id
    if not account_id and body.preset:
        account_id = (db.kv_get("console_presets", {}) or {}).get(body.preset)
    if not account_id:
        account_id = list_accounts()["default"]
    if not account_id or not db.scalar("SELECT 1 FROM accounts WHERE id=?", (account_id,)):
        raise actions.NotFound("No account yet. Run scripts/stage_demo.py to create the demo accounts.")
    mark_active(account_id)
    return {"token": console_token(account_id), "account_id": account_id}


# ---------------------------------------------------------------- small console actions


class NetworkBody(BaseModel):
    online: bool


@router.post("/network")
def network(body: NetworkBody, caller: Caller = Depends(authenticate)):
    """Demo switch for the offline beat: pauses the meter-event flusher. Rows keep queueing."""
    with db.tx():
        db.kv_set("simulate_offline", not body.online)
    return {"online": body.online}


class ConfirmBody(BaseModel):
    session_id: str


@router.post("/checkout/confirm")
def confirm_checkout(body: ConfirmBody, request: Request, caller: Caller = Depends(authenticate)):
    """Checkout's success_url lands here. Fulfils now instead of waiting for the event poller (idempotent)."""
    from ..billing import checkout

    out = checkout.fulfill_checkout_session(body.session_id)
    note_for_log(request, req=body.model_dump(), resp=out)
    return out


@router.post("/reconcile")
def reconcile_now(caller: Caller = Depends(authenticate)):
    """"Check now" on the Billing page: compare ledger and Stripe, and refresh the invoice preview."""
    from ..billing import reconcile

    ids = [caller.account_id] + [c["id"] for c in actions.client_accounts(caller.account_id)]
    out = {}
    for aid in ids:
        rows = reconcile.reconcile_once(aid)
        try:
            p = reconcile.invoice_preview(aid, max_age_s=0)
            previews[aid] = {**p, "fetchedAt": int(time.time() * 1000)}
        except Exception as e:  # noqa: BLE001
            previews[aid] = {**(previews.get(aid) or {}), "error": str(e)[:200]}
        out[aid] = {"in_sync": reconcile.in_sync(rows), "meters": rows}
    return {"object": "reconcile", "accounts": out}


class ClientBody(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: str = ""


@router.post("/clients")
def add_client(body: ClientBody, request: Request, caller: Caller = Depends(authenticate)):
    """Agency: add a client Creator. Each client is its own Stripe customer, with its own credit and invoice."""
    from ..billing import accounts

    me = actions.account_row(caller.account_id)
    if me["kind"] != "agency":
        raise actions.BadRequest("Only agency accounts have clients.")
    res = accounts.create_account(body.name.strip(), body.email.strip(), kind="creator", demo=bool(me["is_demo"]))
    cid = res["account"]["id"]
    with db.tx() as c:
        c.execute("UPDATE accounts SET parent_account_id=? WHERE id=?", (caller.account_id, cid))
    out = {"id": cid, "name": body.name.strip(), "customer": res["account"].get("stripe_customer_id"), "index": res["index_id"]}
    note_for_log(request, req=body.model_dump(), resp=out)
    return out


class KeyBody(BaseModel):
    name: str = Field(default="Secret key", max_length=60)


@router.post("/keys")
def create_key(body: KeyBody, caller: Caller = Depends(authenticate)):
    key = new_api_key()
    kid = new_id("key")
    with db.tx() as c:
        c.execute("INSERT INTO api_keys(id, account_id, name, hashed_key, prefix, last4, created_at) VALUES(?,?,?,?,?,?,?)",
                  (kid, caller.account_id, body.name or "Secret key", hash_key(key), "ms_test_", key[-4:], time.time()))
    return {"id": kid, "name": body.name, "secret": key}


@router.post("/keys/{key_id}/revoke")
def revoke_key(key_id: str, caller: Caller = Depends(authenticate)):
    with db.tx() as c:
        n = c.execute("UPDATE api_keys SET revoked_at=? WHERE id=? AND account_id=? AND revoked_at IS NULL",
                      (time.time(), key_id, caller.account_id)).rowcount
    if not n:
        raise actions.NotFound(f"No active key {key_id}")
    return {"id": key_id, "revoked": True}


@router.post("/keys/{key_id}/roll")
def roll_key(key_id: str, caller: Caller = Depends(authenticate)):
    key = new_api_key()
    with db.tx() as c:
        n = c.execute("UPDATE api_keys SET hashed_key=?, last4=?, created_at=?, last_used_at=NULL WHERE id=? AND account_id=? AND revoked_at IS NULL",
                      (hash_key(key), key[-4:], time.time(), key_id, caller.account_id)).rowcount
    if not n:
        raise actions.NotFound(f"No active key {key_id}")
    return {"id": key_id, "secret": key}


class AccountPatch(BaseModel):
    name: str | None = None
    email: str | None = None


@router.post("/account")
def update_account(body: AccountPatch, caller: Caller = Depends(authenticate)):
    with db.tx() as c:
        if body.name:
            c.execute("UPDATE accounts SET name=? WHERE id=?", (body.name.strip(), caller.account_id))
        if body.email is not None:
            c.execute("UPDATE accounts SET email=? WHERE id=?", (body.email.strip(), caller.account_id))
    return {"ok": True}


# ---------------------------------------------------------------- the snapshot


def ms(t: float | None) -> int | None:
    return int(t * 1000) if t is not None else None


def _source(row: dict) -> str:
    if row["meter"] == "video_minutes_indexed":
        return "index"
    if row["meter"] == "storage_gb_months":
        return "storage"
    if row["meter"] == "clip_exports":
        return "clip"
    if row["meter"] == "answers_generated":
        return "answer"
    if row["meter"] == "live_minutes":
        return "live"
    return "ask" if row["source_type"] == "answer" else "retrieve"


def _label(row: dict, titles: dict[str, str]) -> str:
    if row["meter"] == "video_minutes_indexed":
        return titles.get(row["source_id"]) or row["note"] or "Video"
    if row["meter"] == "storage_gb_months":
        return row["note"] or "Storage snapshot"
    return row["note"] or row["meter"]


def build_state(account_id: str) -> dict[str, Any]:
    from ..billing import ledger, prices

    mark_active(account_id)
    a = actions.account_row(account_id)
    offset = float(a["clock_offset_s"] or 0)
    idx = db.one("SELECT id, name FROM indexes WHERE account_id=? ORDER BY created_at LIMIT 1", (account_id,))

    children = actions.client_accounts(account_id)
    names = {account_id: a["name"], **{c["id"]: c["name"] for c in children}}
    scope = [account_id] + [c["id"] for c in children]  # an agency sees its clients' footage too
    videos = [dict(r) for r in db.all_("SELECT v.*, j.id AS job_id, j.stage AS job_stage FROM videos v LEFT JOIN jobs j"
                                       " ON j.id=(SELECT id FROM jobs WHERE video_id=v.id ORDER BY created_at DESC LIMIT 1)"
                                       f" WHERE v.account_id IN ({','.join('?' * len(scope))}) ORDER BY v.created_at DESC", tuple(scope))]
    titles = {v["id"]: v["title"] for v in videos}
    recon = {r["meter"]: dict(r) for r in db.all_("SELECT * FROM reconcile WHERE account_id=?", (account_id,))}

    rows = [dict(r) for r in db.all_("SELECT * FROM usage_events WHERE account_id=? ORDER BY occurred_at DESC, id DESC LIMIT 800", (account_id,))]
    ledger_rows = []
    for r in rows:
        rc = recon.get(r["meter"])
        # Stripe confirmation: sent before the last reconcile, and that reconcile found Stripe caught up.
        confirmed = (
            r["status"] == "sent" and rc is not None and rc["stripe_value"] is not None
            and r["sent_at"] is not None and r["sent_at"] <= rc["checked_at"]
            and rc["stripe_value"] + 1e-9 >= rc["ledger_value"] - 1e-6
        )
        ledger_rows.append({
            "id": r["id"], "meter": r["meter"], "value": r["value"], "costMicro": r["cost_micro"],
            "occurredAt": ms(r["occurred_at"]), "createdReal": ms(r["created_at"]), "status": r["status"],
            "attempts": r["attempts"], "sentAt": ms(r["sent_at"]),
            "stripeAt": ms(rc["checked_at"]) if confirmed else None,
            "source": _source(r), "ref": r["source_id"] or None, "label": _label(r, titles),
            "error": r["stripe_error"], "note": None,
        })

    bal = ledger.balance(account_id)
    totals = ledger.period_totals(account_id)
    pending_by_meter = {m.key: 0 for m in METERS}
    for r in db.all_("SELECT meter, COUNT(*) n FROM usage_events WHERE account_id=? AND status!='sent' AND occurred_at>=? AND occurred_at<? GROUP BY meter",
                     (account_id, a["period_start"] or 0, a["period_end"] or 9e12)):
        pending_by_meter[r["meter"]] = r["n"]
    stripe_totals = {}
    for m in METERS:
        rc = recon.get(m.key)
        sv = rc["stripe_value"] if rc and rc["stripe_value"] is not None else 0.0
        stripe_totals[m.key] = {"value": sv, "costMicro": sv * prices.unit_price_micro(m.key)}
    lag = {}
    for m in METERS:
        rc = recon.get(m.key)
        led = totals.get(m.key, {}).get("value", 0.0)
        lag[m.key] = 0 if rc and rc["stripe_value"] is not None and abs(rc["stripe_value"] - led) < 1e-6 else (pending_by_meter[m.key] or (1 if led else 0))

    grants = [{
        "id": g["stripe_credit_grant_id"] or g["id"], "category": g["category"], "amountMicro": g["amount_micro"],
        "createdAt": ms(g["created_at"]), "name": g["name"], "checkoutSessionId": g["checkout_session_id"],
    } for g in db.all_("SELECT * FROM credit_grants WHERE account_id=? ORDER BY created_at", (account_id,))]

    # A camera clip's picture is its alert snapshot (the moment, with the box), not a frame from the pre-roll.
    snaps = {r["video_id"]: f"/live/{r['session_id']}/{r['snapshot']}" for r in db.all_(
        f"SELECT video_id, session_id, snapshot FROM live_incidents WHERE account_id IN ({','.join('?' * len(scope))})"
        " AND video_id IS NOT NULL AND snapshot IS NOT NULL ORDER BY started_at DESC", tuple(scope))}

    video_rows = [{
        "id": v["id"], "title": v["title"], "durationS": v["duration_s"], "sizeBytes": v["size_bytes"],
        "sourceUrl": v["source_url"], "channel": v["channel"],
        "thumbUrl": snaps.get(v["id"]) or (f"/thumbs/{v['id']}/poster.jpg" if v["thumb_path"] else None),
        "mediaUrl": f"/media/{v['id']}.mp4" if v["media_path"] and v["status"] == "ready" else None,
        "status": v["status"], "progress": v["progress"], "stage": v["job_stage"], "addedAt": ms(v["created_at"] + offset),
        "readyAt": ms(v["ready_at"]), "usageId": v["usage_event_id"], "error": v["error"], "jobId": v["job_id"],
        "origin": v["source_kind"] if v["source_kind"] in ("upload", "live") else "link", "estimateMicro": v["estimate_micro"],
        "segments": v["segments"], "language": v["language"],
        "accountId": v["account_id"], "client": names.get(v["account_id"]) if v["account_id"] != account_id else None,
    } for v in videos]

    clips = [{
        "id": c["id"], "videoId": c["video_id"], "startS": c["start_s"], "endS": c["end_s"], "createdAt": ms(c["created_at"]),
        "usageId": c["usage_event_id"], "sizeBytes": c["size_bytes"], "downloads": c["downloads"], "url": f"/clips/{c['id']}.mp4",
    } for c in db.all_(f"SELECT * FROM clips WHERE account_id IN ({','.join('?' * len(scope))}) ORDER BY created_at DESC", tuple(scope))]

    cost_by_usage = {r["id"]: r["cost_micro"] for r in rows}
    answers = []
    for r in db.all_("SELECT * FROM answers WHERE account_id=? AND status!='streaming' ORDER BY created_at DESC LIMIT 60", (account_id,)):
        cost = cost_by_usage.get(r["retrieval_usage_id"] or "", 0) + cost_by_usage.get(r["answer_usage_id"] or "", 0)
        answers.append({
            "id": r["id"], "question": r["question"], "mode": r["mode"], "moments": json.loads(r["moments_json"] or "[]"),
            "kept": json.loads(r["kept_json"] or "[]"), "answerText": r["answer_text"] or None,
            "citations": json.loads(r["cited_json"] or "[]"), "retrievalUsageId": r["retrieval_usage_id"],
            "answerUsageId": r["answer_usage_id"], "costMicro": cost, "createdAt": ms(r["created_at"]),
            "creditAfterMicro": r["credit_after_micro"], "model": r["model"] or None, "firstTokenMs": r["first_token_ms"],
            "totalMs": r["total_ms"], "cancelled": r["status"] == "cancelled", "status": r["status"],
        })

    invoices = []
    for r in db.all_("SELECT * FROM invoices WHERE account_id=? ORDER BY COALESCE(period_end, created_at) DESC", (account_id,)):
        invoices.append({
            "id": r["id"], "number": r["number"] or r["id"], "periodStart": ms(r["period_start"]), "periodEnd": ms(r["period_end"]),
            "status": r["status"], "lines": [_norm_line(l) for l in json.loads(r["lines_json"] or "[]")], "subtotalMicro": r["subtotal_micro"],
            "creditsAppliedMicro": r["credits_applied_micro"], "amountDueMicro": r["amount_due_micro"], "totalMicro": r["total_micro"],
            "createdAt": ms(r["created_at"]), "finalizedAt": ms(r["finalized_at"]), "paidAt": ms(r["paid_at"]),
            "hostedUrl": r["hosted_url"], "pdf": r["pdf_url"],
        })

    events = []
    for r in db.all_("SELECT * FROM stripe_events WHERE account_id=? ORDER BY stripe_created DESC LIMIT 150", (account_id,)):
        payload = json.loads(r["payload_json"] or "{}")
        events.append({"id": r["id"], "type": r["type"], "createdAt": ms(r["stripe_created"]), "summary": r["summary"],
                       "thin": r["type"].startswith("v1.") or r["type"].startswith("v2."), "payload": payload,
                       "source": r["source"], "error": r["error"]})

    logs = []
    for r in db.all_("SELECT * FROM api_logs WHERE account_id=? ORDER BY created_at DESC LIMIT 200", (account_id,)):
        req = json.loads(r["request_json"]) if r["request_json"] else None
        key_name = "API"
        if isinstance(req, dict) and "key_name" in req:
            key_name = req.get("key_name") or "API"
            req = req.get("body")
        logs.append({"id": r["id"], "method": r["method"], "path": r["path"], "status": r["status"], "at": ms(r["created_at"] + offset),
                     "durationMs": r["duration_ms"], "costMicro": r["cost_micro"], "idempotencyKey": r["idempotency_key"],
                     "keyName": key_name, "request": req, "response": json.loads(r["response_json"]) if r["response_json"] else None})

    keys = [{"id": k["id"], "name": k["name"], "secret": f"{k['prefix']}…{k['last4']}", "createdAt": ms(k["created_at"]),
             "lastUsedAt": ms(k["last_used_at"]), "revokedAt": ms(k["revoked_at"])}
            for k in db.all_("SELECT * FROM api_keys WHERE account_id=? ORDER BY created_at", (account_id,))]

    price_rows = {r["meter"]: dict(r) for r in db.all_("SELECT * FROM price_cache")}
    pending_total = db.scalar("SELECT COUNT(*) FROM usage_events WHERE account_id=? AND status='pending'", (account_id,), 0)
    last_recon = max((rc["checked_at"] for rc in recon.values()), default=None)
    flusher = db.kv_get("outbox_status", {}) or {}
    clients = [client_summary(c) for c in children]

    return {
        "v": 1,
        "serverNow": int(time.time() * 1000),
        "account": {
            "id": a["id"], "name": a["name"], "email": a["email"], "kind": a["kind"], "customerId": a["stripe_customer_id"] or "",
            "subscriptionId": a["stripe_subscription_id"] or "", "testClockId": a["test_clock_id"] or "",
            "periodStart": ms(a["period_start"]) or 0, "periodEnd": ms(a["period_end"]) or 0, "clockOffsetMs": int(offset * 1000),
            "hasCard": bool(a["has_card"]),
            "card": {"brand": (a["card_brand"] or "card").title(), "last4": a["card_last4"] or "", "exp": ""} if a["has_card"] else None,
            "indexName": idx["name"] if idx else "Main", "indexId": idx["id"] if idx else "", "createdAt": ms(a["created_at"]),
            "collectionMethod": a["collection_method"], "isDemo": bool(a["is_demo"]), "parentAccountId": a["parent_account_id"],
            "children": [{"id": c["id"], "name": c["name"], "email": c["email"]} for c in children],
        },
        "ledger": ledger_rows,
        "grants": grants,
        "videos": video_rows,
        "clips": clips,
        "answers": answers,
        "invoices": invoices,
        "events": events,
        "logs": logs,
        "keys": keys,
        "online": not bool(db.kv_get("simulate_offline", False)) and not bool(flusher.get("offline")),
        "credit": {
            "grantsMicro": bal["grants_micro"], "appliedMicro": bal["applied_micro"], "periodCostMicro": bal["period_cost_micro"],
            "balanceMicro": bal["balance_micro"], "hasCard": bool(bal["has_card"]),
        },
        "prices": {m.key: prices.unit_price_micro(m.key) for m in METERS},
        "pricesFetchedAt": ms(max((v["fetched_at"] for v in price_rows.values()), default=0)) or 0,
        "sync": {
            "stripe": stripe_totals,
            "perMeterPending": lag,
            "queued": pending_total,
            "pending": sum(lag.values()),
            "inSync": sum(lag.values()) == 0,
            "checkedAt": ms(last_recon),
            "errors": {k: v["error"] for k, v in recon.items() if v.get("error")},
        },
        "clients": clients,
        "fastForward": fast_forward_state(account_id, [c["id"] for c in children]),
        **stripe_object_ids(),
        "preview": norm_preview(previews.get(account_id)),
        "lastReconcileAt": ms(last_recon) or 0,
        "lastPreviewAt": (previews.get(account_id) or {}).get("fetchedAt", 0),
        "liveSessions": [{"id": s.id, "name": s.name, "cameraConnected": s.camera_connected(),
                          "openIncidents": sum(1 for st in s.states.values() if st.incident)} for s in _live_for(account_id)],
    }


def _live_for(account_id: str):
    from .. import live

    return live.live_for(account_id)


def _norm_line(l: dict) -> dict:
    """One invoice line in the console's shape, whatever names the billing layer used."""
    def pick(*keys, default=0.0):
        for k in keys:
            if l.get(k) is not None:
                return l[k]
        return default
    unit = pick("unitMicro", "unit_micro", "unit_price_micro", "unit_amount_micro", default=None)
    if unit is None and l.get("unit_amount_decimal") not in (None, ""):
        unit = cents_decimal_to_micro(l["unit_amount_decimal"])
    return {
        "meter": pick("meter", "key", default=""),
        "qty": float(pick("qty", "quantity", "value")),
        "unitMicro": float(unit or 0),
        "amountMicro": float(pick("amountMicro", "amount_micro")),
        "description": pick("description", default=None),
    }


def norm_preview(p: dict | None) -> dict | None:
    if not p:
        return p
    def pick(*keys):
        for k in keys:
            if p.get(k) is not None:
                return p[k]
        return None
    out = {
        "lines": [_norm_line(l) for l in (p.get("lines") or [])],
        "subtotalMicro": pick("subtotalMicro", "subtotal_micro") or 0,
        "creditsAppliedMicro": pick("creditsAppliedMicro", "credits_applied_micro") or 0,
        "amountDueMicro": pick("amountDueMicro", "amount_due_micro") or 0,
        "totalMicro": pick("totalMicro", "total_micro"),
        "periodStart": ms(pick("period_start")) if pick("period_start") else pick("periodStart"),
        "periodEnd": ms(pick("period_end")) if pick("period_end") else pick("periodEnd"),
        "fetchedAt": p.get("fetchedAt"),
        "stale": bool(p.get("stale")),
    }
    if p.get("error"):
        out["error"] = p["error"]
    return out


def fast_forward_state(account_id: str, client_ids: list[str]) -> dict:
    """Progress of a running test-clock fast-forward: {state: idle|running|done|failed, step, error, result}."""
    from ..billing import testclock

    def one(aid: str) -> dict:
        st = testclock.fast_forward_status(aid)
        return {k: st.get(k) for k in ("state", "step", "error", "updated_at", "finished_at")} | {
            "invoice": ((st.get("result") or {}).get("invoice") or {}).get("id") if st.get("state") == "done" else None,
            "warnings": (st.get("result") or {}).get("warnings") if st.get("state") == "done" else None,
        }

    own = one(account_id)
    if client_ids:
        own["clients"] = {cid: one(cid) for cid in client_ids}
        states = [own["state"], *(c["state"] for c in own["clients"].values())]
        if "running" in states:
            own["state"] = "running"
    return own


def stripe_object_ids() -> dict:
    try:
        data = json.loads(settings.stripe_state_path.read_text())
    except Exception:  # noqa: BLE001 - setup not run yet
        return {"meterIds": {}, "productIds": {}, "priceIds": {}}
    meters = data.get("meters") or {}
    return {
        "meterIds": {k: v.get("id") or v.get("meter_id") for k, v in meters.items()},
        "productIds": {k: v.get("product_id") for k, v in meters.items()},
        "priceIds": {k: v.get("price_id") for k, v in meters.items()},
    }


def client_summary(c: dict) -> dict:
    """One row of the agency's client table: footage, this period's spend, credit, and latest invoice."""
    from ..billing import ledger

    v = db.one("SELECT COUNT(*) n, COALESCE(SUM(duration_s),0) s FROM videos WHERE account_id=? AND status='ready'", (c["id"],))
    bal = ledger.balance(c["id"])
    inv = db.one("SELECT number, status, hosted_url, amount_due_micro, credits_applied_micro FROM invoices WHERE account_id=?"
                 " ORDER BY COALESCE(period_end, created_at) DESC LIMIT 1", (c["id"],))
    return {
        "id": c["id"], "name": c["name"], "email": c["email"], "customerId": c["stripe_customer_id"],
        "testClockId": c["test_clock_id"], "videos": v["n"], "hours": round(v["s"] / 3600, 2),
        "mtdMicro": bal["period_cost_micro"], "creditMicro": bal["balance_micro"], "hasCard": bool(c["has_card"]),
        "periodStart": ms(c["period_start"]), "periodEnd": ms(c["period_end"]),
        "invoice": {"number": inv["number"], "status": inv["status"], "hostedUrl": inv["hosted_url"],
                    "amountDueMicro": inv["amount_due_micro"], "creditsAppliedMicro": inv["credits_applied_micro"]} if inv else None,
        "preview": norm_preview(previews.get(c["id"])),
    }


@router.get("/state")
def state(caller: Caller = Depends(authenticate)):
    return build_state(caller.account_id)
