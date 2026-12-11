"""Auth, errors, and idempotency shared by the routes."""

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
from ..ids import hash_key


@dataclass
class Caller:
    account_id: str


# ---------------------------------------------------------------- console tokens
# The console is a local demo with an account switcher, not real login (PRD: "No real login").
# It gets an HMAC-signed token per account instead of a stored API key, so switching accounts
# never mints keys.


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
        return Caller(account_id)
    row = db.one("SELECT account_id, revoked_at FROM api_keys WHERE hashed_key=?", (hash_key(token),))
    if not row or row["revoked_at"]:
        return None
    return Caller(row["account_id"])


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
        caller = Caller(account_id)
    else:
        row = db.one("SELECT account_id, revoked_at FROM api_keys WHERE hashed_key=?", (hash_key(token),))
        if not row or row["revoked_at"]:
            raise HTTPException(401, detail={"type": "authentication_error", "message": "That API key is invalid or was revoked."})
        caller = Caller(row["account_id"])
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
