"""Auth, errors, idempotency, and request logging shared by the routes."""

from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import time
from dataclasses import dataclass
from typing import Any

from fastapi import Header, HTTPException, Request
from fastapi.responses import JSONResponse

from .. import db
from ..ids import hash_key, new_id


@dataclass
class Caller:
    account_id: str
    key_id: str | None
    key_name: str


# ---------------------------------------------------------------- console tokens
# The console is a local demo with an account switcher, not real login (PRD: "No real login").
# It gets an HMAC-signed token per account instead of a stored API key, so switching accounts
# never mints keys and the Developers page keeps showing only keys people created.


def _console_secret() -> bytes:
    s = db.kv_get("console_secret")
    if not s:
        s = secrets.token_hex(32)
        with db.tx():
            db.kv_set("console_secret", s)
    return bytes.fromhex(s)


def console_token(account_id: str) -> str:
    sig = hmac.new(_console_secret(), account_id.encode(), hashlib.sha256).hexdigest()[:32]
    return f"msc_{account_id}.{sig}"


def _parse_console_token(token: str) -> str | None:
    try:
        account_id, sig = token[len("msc_"):].rsplit(".", 1)
    except ValueError:
        return None
    good = hmac.new(_console_secret(), account_id.encode(), hashlib.sha256).hexdigest()[:32]
    return account_id if hmac.compare_digest(sig, good) else None


def caller_from_token(token: str) -> Caller | None:
    """A console token or API key to its caller, or None. WebSockets use this: they can't send headers."""
    if not token:
        return None
    if token.startswith("msc_"):
        account_id = _parse_console_token(token)
        if not account_id or not db.scalar("SELECT 1 FROM accounts WHERE id=?", (account_id,)):
            return None
        return Caller(account_id, None, "Dashboard")
    row = db.one("SELECT id, account_id, name, revoked_at FROM api_keys WHERE hashed_key=?", (hash_key(token),))
    if not row or row["revoked_at"]:
        return None
    return Caller(row["account_id"], row["id"], row["name"])


def authenticate(request: Request, authorization: str | None = Header(default=None)) -> Caller:
    token = ""
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    elif request.query_params.get("key"):  # for <video src> and downloads, which can't set headers
        token = request.query_params["key"]
    if not token:
        raise HTTPException(401, detail={"type": "authentication_error", "message": "Add your API key as 'Authorization: Bearer ms_test_...'."})
    if token.startswith("msc_"):
        account_id = _parse_console_token(token)
        if not account_id or not db.scalar("SELECT 1 FROM accounts WHERE id=?", (account_id,)):
            raise HTTPException(401, detail={"type": "authentication_error", "message": "Console session expired. Reload the page."})
        caller = Caller(account_id, None, "Dashboard")
    else:
        row = db.one("SELECT id, account_id, name, revoked_at, last_used_at FROM api_keys WHERE hashed_key=?", (hash_key(token),))
        if not row or row["revoked_at"]:
            raise HTTPException(401, detail={"type": "authentication_error", "message": "That API key is invalid or was revoked."})
        caller = Caller(row["account_id"], row["id"], row["name"])
        now = time.time()
        if not row["last_used_at"] or now - row["last_used_at"] > 5:
            with db.tx() as c:
                c.execute("UPDATE api_keys SET last_used_at=? WHERE id=?", (now, row["id"]))
    request.state.caller = caller
    return caller


# ---------------------------------------------------------------- errors


def error(status: int, type_: str, message: str, **extra: Any) -> JSONResponse:
    return JSONResponse({"error": {"type": type_, "message": message, **extra}}, status_code=status)


# ---------------------------------------------------------------- idempotency


def idempotent_replay(request: Request, caller: Caller) -> JSONResponse | None:
    key = request.headers.get("idempotency-key")
    if not key:
        return None
    row = db.one("SELECT * FROM idempotency WHERE account_id=? AND key=?", (caller.account_id, key))
    if not row:
        return None
    if row["path"] != request.url.path:
        return error(400, "idempotency_error", "This Idempotency-Key was already used on a different endpoint.")
    resp = JSONResponse(json.loads(row["response_json"]), status_code=row["status"])
    resp.headers["Idempotent-Replayed"] = "true"
    request.state.replayed = True
    return resp


def idempotent_store(request: Request, caller: Caller, status: int, body: dict) -> JSONResponse:
    key = request.headers.get("idempotency-key")
    if key and status < 500:
        with db.tx() as c:
            c.execute(
                "INSERT OR IGNORE INTO idempotency(account_id, key, method, path, status, response_json, created_at)"
                " VALUES(?,?,?,?,?,?,?)",
                (caller.account_id, key, request.method, request.url.path, status, json.dumps(body), time.time()),
            )
    return JSONResponse(body, status_code=status)


# ---------------------------------------------------------------- logging


def note_for_log(request: Request, *, req: dict | None = None, resp: dict | None = None, cost_micro: float = 0) -> None:
    request.state.log_req = req
    request.state.log_resp = resp
    request.state.log_cost = cost_micro


def write_log(*, account_id: str | None, method: str, path: str, status: int, duration_ms: int, cost_micro: float,
              idempotency_key: str | None, key_name: str | None, req: dict | None, resp: dict | None) -> None:
    def clip(obj: Any) -> str | None:
        if obj is None:
            return None
        s = json.dumps(obj, default=str)
        return s if len(s) < 12_000 else json.dumps({"truncated": True, "preview": s[:2000]})

    request_json = {"key_name": key_name, "body": req} if key_name else req
    try:
        with db.tx() as c:
            c.execute(
                "INSERT INTO api_logs(id, account_id, method, path, status, duration_ms, cost_micro, idempotency_key,"
                " request_json, response_json, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (new_id("req"), account_id, method, path, status, duration_ms, cost_micro, idempotency_key,
                 clip(request_json), clip(resp), time.time()),
            )
    except Exception:  # noqa: BLE001 - logging must never break a request
        pass
