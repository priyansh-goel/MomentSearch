"""Live camera monitoring API: start and stop a camera, change its alert rules, watch it, feed it.

    POST  /v1/live/sessions                 start (402 if the first minute isn't covered, 409 if 5 are live)
    GET   /v1/live/sessions                 recent sessions
    GET   /v1/live/sessions/{id}            one session with its incidents
    PATCH /v1/live/sessions/{id}            change rules: {"rules": {"zone": {"zone": [x1,y1,x2,y2]}, ...}}
    POST  /v1/live/sessions/{id}/stop       stop and bill the last part-minute
    GET   /v1/live/sessions/{id}/qr.svg     QR code of the phone camera link
    GET   /v1/live/rules                    the alert rules and what they watch for
    GET   /v1/live/incidents                the alert log across cameras, newest first (with snapshots)
    WS    /v1/live/sessions/{id}/view       frames, boxes, alerts, and the meter, for the console
    WS    /v1/live/sessions/{id}/publish    JPEG frames in (a phone, or scripts/live_feed.py)
    GET   /v1/live/join                     the account's add-a-camera link and QR, for the console
    POST  /v1/live/join                     a phone adds itself (or picks its feed back up), with the link's `j`
    POST  /v1/live/sample                   add a feed that plays a recorded clip (for when nobody scans)
    GET   /cam/join?j=...                   the phone camera page, adding a new feed
    GET   /cam/{id}?k=...                   the phone camera page for one feed
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse, Response
from pydantic import BaseModel, Field

from .. import db, live, live_samples, origin
from ..config import settings
from .deps import Caller, _console_secret, authenticate, caller_from_token

router = APIRouter(prefix="/v1/live")
pages = APIRouter()


class StartBody(BaseModel):
    name: str | None = Field(default=None, max_length=60)  # default: the next free "Camera N"
    source: str = "phone"  # phone | browser (a stream from scripts/live_feed.py)
    rules: dict[str, dict[str, Any]] | None = None


class PatchBody(BaseModel):
    rules: dict[str, dict[str, Any]] | None = None
    name: str | None = Field(default=None, max_length=60)


def _own(session_id: str, caller: Caller) -> dict:
    row = db.one("SELECT * FROM live_sessions WHERE id=?", (session_id,))
    if row is None or row["account_id"] != caller.account_id:
        raise HTTPException(404, detail={"type": "not_found", "message": f"No live session {session_id}"})
    return dict(row)


def _links(s: live.Session, console: str) -> dict[str, Any]:
    pub = origin.public_url()
    api = origin.api_url_for(console)
    ws = api.replace("https://", "wss://").replace("http://", "ws://")
    phone_base = (pub + origin.API_PREFIX) if pub else settings.public_api_url.rstrip("/")
    return {
        "publish_ws": f"{ws}/v1/live/sessions/{s.id}/publish?k={s.publish_token}",
        "view_ws": f"{ws}/v1/live/sessions/{s.id}/view",
        "phone_url": f"{phone_base}/cam/{s.id}?k={s.publish_token}",
        "phone_ready": bool(pub),  # phones need HTTPS for the camera: the Tailscale link
        "qr_url": f"/v1/live/sessions/{s.id}/qr.svg",
    }


@router.get("/rules")
def rules(caller: Caller = Depends(authenticate)):
    return {"object": "list", "data": live.default_rules()}


@router.post("/sessions")
async def start(body: StartBody, caller: Caller = Depends(authenticate)):
    from ..billing import ledger

    price = live._price_micro()
    await asyncio.to_thread(ledger.require_affordable, caller.account_id, price, what="A minute of live monitoring")
    await asyncio.to_thread(_ensure_live_price, caller.account_id)
    s = _create(caller.account_id, name=body.name, source=body.source, rules=body.rules)
    out = {**s.public(), **_links(s, origin.console_url())}
    return out


def _create(account_id: str, **kw) -> live.Session:
    try:
        return live.create(account_id, **kw)
    except live.FeedsFull as e:
        raise HTTPException(409, detail={"type": "feeds_full", "max": live.MAX_FEEDS, "message": str(e)}) from None


# ---------------------------------------------------------------- add a camera by QR
# One link per account. Anyone holding it can add a phone as a camera (that's the point: the
# audience scans it), and the 5-camera cap bounds what it can do. The phone keeps its feed's
# id and key, so scanning again after going back picks the same feed up instead of adding one.


def _join_sig(account_id: str) -> str:
    return hmac.new(_console_secret(), f"join:{account_id}".encode(), hashlib.sha256).hexdigest()[:24]


def join_code(account_id: str) -> str:
    return f"{account_id}.{_join_sig(account_id)}"


def _account_of_join(code: str) -> str | None:
    account_id, _, sig = (code or "").rpartition(".")
    if not account_id or not hmac.compare_digest(sig, _join_sig(account_id)):
        return None
    return account_id if db.one("SELECT 1 FROM accounts WHERE id=?", (account_id,)) else None


def _join_url(account_id: str) -> str:
    pub = origin.public_url()
    base = (pub + origin.API_PREFIX) if pub else settings.public_api_url.rstrip("/")
    return f"{base}/cam/join?j={join_code(account_id)}"


class JoinBody(BaseModel):
    j: str = Field(max_length=200)
    id: str | None = Field(default=None, max_length=60)  # the feed this phone had, to pick it back up
    k: str | None = Field(default=None, max_length=100)


@router.get("/join")
def join_info(caller: Caller = Depends(authenticate)):
    return {"object": "live_join", "url": _join_url(caller.account_id), "qr_url": "/v1/live/join/qr.svg",
            "phone_ready": bool(origin.public_url()), "feeds": len(live.live_for(caller.account_id)), "max": live.MAX_FEEDS,
            "samples": len(live_samples.clips())}


@router.get("/join/qr.svg")
def join_qr(caller: Caller = Depends(authenticate)):
    return _qr_svg(_join_url(caller.account_id))


@router.post("/join")
async def join(body: JoinBody):
    from ..billing import ledger

    account_id = _account_of_join(body.j)
    if account_id is None:
        raise HTTPException(403, detail={"type": "bad_link", "message": "This camera link doesn't work. Scan the code on the console again."})
    s = live.get(body.id or "")
    if s is None or s.account_id != account_id or not body.k or not hmac.compare_digest(body.k, s.publish_token):
        try:
            await asyncio.to_thread(ledger.require_affordable, account_id, live._price_micro(), what="A minute of live monitoring")
        except ledger.InsufficientCredit:  # the phone can't top up: the console shows the Checkout link
            raise HTTPException(402, detail={"type": "insufficient_credit",
                                             "message": "Out of credit. Top up on the console to add a camera."}) from None
        await asyncio.to_thread(_ensure_live_price, account_id)
        s = _create(account_id, source="phone")
    return {"id": s.id, "k": s.publish_token, "name": s.name, "fps": settings.live_fps}


@router.post("/sample")
async def add_sample(caller: Caller = Depends(authenticate)):
    """A camera that plays a recorded clip, so the wall still has feeds when few people scan the code."""
    from ..billing import ledger

    clip = live_samples.pick(caller.account_id)
    if clip is None:
        raise HTTPException(404, detail={"type": "no_samples", "message": "No sample clips on this server."})
    await asyncio.to_thread(ledger.require_affordable, caller.account_id, live._price_micro(), what="A minute of live monitoring")
    await asyncio.to_thread(_ensure_live_price, caller.account_id)
    clip = live_samples.pick(caller.account_id) or clip  # another click may have taken it while we checked credit
    s = _create(caller.account_id, source="sample")
    live_samples.start(s, clip)
    return s.public()


def _qr_svg(url: str) -> Response:
    import segno

    svg = segno.make(url, error="m").svg_inline(scale=6, border=2, dark="#0a2540", light="#ffffff", omitsize=True)
    return Response(svg, media_type="image/svg+xml", headers={"Cache-Control": "no-store"})


_live_price_ok: set[str] = set()


def _ensure_live_price(account_id: str) -> None:
    """Subscriptions made before the Live meter existed get its price added once, so Stripe bills it."""
    if account_id in _live_price_ok or not settings.stripe_enabled:
        return
    row = db.one("SELECT stripe_subscription_id FROM accounts WHERE id=?", (account_id,))
    if row and row["stripe_subscription_id"]:
        from ..billing.provider import get_provider

        p = get_provider()
        if hasattr(p, "ensure_subscription_items"):
            added = p.ensure_subscription_items(row["stripe_subscription_id"])
            if added:
                import logging

                logging.getLogger(__name__).info("added %s to %s's subscription", ", ".join(added), account_id)
    _live_price_ok.add(account_id)


@router.get("/incidents")
def incidents(limit: int = 60, session: str | None = None, caller: Caller = Depends(authenticate)):
    # An alert on a camera that has ended can't still be going: older rows may have missed their end time.
    q = ("SELECT i.id, i.session_id, i.rule, i.title, i.detail, i.severity, i.started_at, i.peak_conf, i.snapshot, i.video_id,"
         " CASE WHEN i.ended_at IS NULL AND s.status != 'live' THEN COALESCE(s.ended_at, i.started_at) ELSE i.ended_at END AS ended_at,"
         " s.name AS camera, v.status AS clip_status FROM live_incidents i JOIN live_sessions s ON s.id = i.session_id"
         " LEFT JOIN videos v ON v.id = i.video_id WHERE i.account_id=?")
    args: list[Any] = [caller.account_id]
    if session:
        q += " AND i.session_id=?"
        args.append(session)
    rows = db.all_(q + " ORDER BY i.started_at DESC LIMIT ?", (*args, max(1, min(500, limit))))
    return {"object": "list", "data": [{**live.incident_public(dict(r)), "session_id": r["session_id"], "camera": r["camera"],
                                        "clip_status": r["clip_status"]}
                                       for r in rows]}


@router.get("/sessions")
def list_sessions(limit: int = 20, caller: Caller = Depends(authenticate)):
    rows = db.all_("SELECT * FROM live_sessions WHERE account_id=? ORDER BY started_at DESC LIMIT ?",
                   (caller.account_id, max(1, min(100, limit))))
    return {"object": "list", "data": [live.session_row_public(dict(r)) for r in rows]}


@router.get("/sessions/{session_id}")
def get_session(session_id: str, caller: Caller = Depends(authenticate)):
    row = _own(session_id, caller)
    incs = db.all_("SELECT * FROM live_incidents WHERE session_id=? ORDER BY started_at DESC", (session_id,))
    out = live.session_row_public(row, incidents=[live.incident_public(dict(i)) for i in incs])
    s = live.get(session_id)
    if s:
        out.update(_links(s, origin.console_url()))
    return out


@router.patch("/sessions/{session_id}")
async def patch_session(session_id: str, body: PatchBody, caller: Caller = Depends(authenticate)):
    row = _own(session_id, caller)
    s = live.get(session_id)
    if s is None:
        raise HTTPException(409, detail={"type": "session_ended", "message": "This camera isn't live anymore."})
    if body.rules:
        await asyncio.to_thread(s.update_rules, body.rules)
    if body.name is not None and body.name.strip():
        s.name = body.name.strip()[:60]
        with db.tx() as c:
            c.execute("UPDATE live_sessions SET name=? WHERE id=?", (s.name, row["id"]))
    await s.broadcast({"type": "rules", "rules": s.rules, "name": s.name})
    return s.public()


@router.post("/sessions/{session_id}/stop")
async def stop(session_id: str, caller: Caller = Depends(authenticate)):
    row = _own(session_id, caller)
    s = live.get(session_id)
    if s is None:
        return live.session_row_public(row)
    return await s.stop("stopped")


@router.get("/sessions/{session_id}/qr.svg")
def qr(session_id: str, caller: Caller = Depends(authenticate)):
    _own(session_id, caller)
    s = live.get(session_id)
    if s is None:
        raise HTTPException(409, detail={"type": "session_ended", "message": "This camera isn't live anymore."})
    return _qr_svg(_links(s, origin.console_url())["phone_url"])


# ---------------------------------------------------------------- websockets


@router.websocket("/sessions/{session_id}/view")
async def view(ws: WebSocket, session_id: str):
    token = ws.query_params.get("key", "")
    caller = caller_from_token(token)
    s = live.get(session_id)
    await ws.accept()  # accept first so the browser sees the close code, not a bare 403
    if caller is None or s is None or s.account_id != caller.account_id:
        await ws.close(code=4404 if caller else 4401)
        return
    s.viewers.add(ws)
    try:
        await ws.send_text(json.dumps({"type": "hello", "session": s.public(),
                                       "meter": await asyncio.to_thread(s.meter_snapshot)}))
        while True:
            msg = await ws.receive_text()  # viewers only send pings; rule changes go through PATCH
            if msg == "ping":
                await ws.send_text('{"type":"pong"}')
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        s.viewers.discard(ws)


@router.websocket("/sessions/{session_id}/publish")
async def publish(ws: WebSocket, session_id: str):
    s = live.get(session_id)
    await ws.accept()
    if s is None or ws.query_params.get("k") != s.publish_token:
        await ws.close(code=4403)
        return
    s.publishers.add(ws)
    await s.broadcast({"type": "camera", "connected": True, "publishers": len(s.publishers)})
    try:
        await ws.send_text(json.dumps({"type": "hello", "name": s.name, "fps": settings.live_fps}))
        while True:
            msg = await ws.receive()
            if msg.get("type") == "websocket.disconnect":
                break
            data = msg.get("bytes")
            if data:
                s.push_frame(data)
            elif msg.get("text") == "ping":
                await ws.send_text('{"type":"pong"}')
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        s.publishers.discard(ws)
        if s.status == "live":
            await s.broadcast({"type": "camera", "connected": False, "publishers": len(s.publishers)})


# ---------------------------------------------------------------- pages and files


@pages.get("/cam/{session_id}")
def cam_page(session_id: str):
    html = (Path(__file__).parent / "cam.html").read_text()
    return HTMLResponse(html, headers={"Cache-Control": "no-store"})


@pages.get("/live/{session_id}/{name}")
def snapshot(session_id: str, name: str):
    from fastapi.responses import FileResponse

    if "/" in name or ".." in name or not name.endswith(".jpg") or "/" in session_id or ".." in session_id:
        raise HTTPException(404, detail={"type": "not_found", "message": "No such snapshot"})
    p = settings.live_dir / session_id / name
    if not p.exists():
        raise HTTPException(404, detail={"type": "not_found", "message": "No such snapshot"})
    return FileResponse(p, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=3600"})
