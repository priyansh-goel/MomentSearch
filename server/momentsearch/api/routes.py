"""Public /v1 API, Stripe-style: bearer keys, JSON, Idempotency-Key, and `usage` on billable responses."""

from __future__ import annotations

import asyncio
import json
import threading
import time
from pathlib import Path
from typing import Any, Callable, Iterator

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from .. import actions, db
from ..config import settings
from ..ids import new_id
from ..meters import METERS, usd
from .deps import Caller, authenticate, idempotent_replay, idempotent_store, note_for_log, write_log

router = APIRouter(prefix="/v1")


# ---------------------------------------------------------------- SSE plumbing


def sse_response(request: Request, caller: Caller, produce: Callable[[threading.Event], Iterator[tuple[str, dict]]],
                 log_req: dict) -> StreamingResponse:
    """Run a blocking event generator on a thread and stream it as server-sent events.

    If the client disconnects (the Stop button aborts the fetch), `cancel` is set and the
    answer stops without being billed.
    """
    request.state.skip_log = True
    cancel = threading.Event()
    t0 = time.time()
    summary: dict[str, Any] = {"status": 200, "cost": 0.0, "resp": {}}

    def run(loop: asyncio.AbstractEventLoop, q: asyncio.Queue) -> None:
        try:
            for event, data in produce(cancel):
                if event == "retrieval" and data.get("usage"):
                    summary["cost"] += float(data["usage"]["cost_usd"]) * 1e6
                    summary["resp"]["retrieval"] = {"moments": len(data.get("moments", [])), "usage": data["usage"]}
                elif event == "answer.done":
                    summary["cost"] += float(data["usage"]["cost_usd"]) * 1e6
                    summary["resp"]["answer"] = {"citations": data.get("citations"), "usage": data["usage"]}
                elif event in ("answer.cancelled", "answer.error", "error"):
                    summary["resp"][event] = data.get("message") or "cancelled"
                    if event == "error":
                        summary["status"] = data.get("status", 500)
                loop.call_soon_threadsafe(q.put_nowait, (event, data))
        except Exception as e:  # noqa: BLE001
            status, body = _error_payload(e, caller)
            summary["status"] = status
            summary["resp"] = body
            loop.call_soon_threadsafe(q.put_nowait, ("error", {"status": status, **body}))
        finally:
            loop.call_soon_threadsafe(q.put_nowait, None)

    async def stream():
        # The route itself runs on a worker thread, so the event loop and queue are made here.
        loop = asyncio.get_running_loop()
        q: asyncio.Queue = asyncio.Queue()
        fut = loop.run_in_executor(None, run, loop, q)
        try:
            while True:
                try:
                    item = await asyncio.wait_for(q.get(), timeout=2.0)
                except asyncio.TimeoutError:
                    if await request.is_disconnected():
                        cancel.set()
                    yield ": keepalive\n\n"
                    continue
                if item is None:
                    break
                event, data = item
                yield f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"
        finally:
            cancel.set()  # no-op if finished; stops the model if the client went away
            await asyncio.shield(fut)
            write_log(account_id=caller.account_id, method=request.method, path=request.url.path,
                      status=summary["status"], duration_ms=int((time.time() - t0) * 1000), cost_micro=summary["cost"],
                      idempotency_key=request.headers.get("idempotency-key"), key_name=caller.key_name,
                      req=log_req, resp=summary["resp"])

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


def _error_payload(e: Exception, caller: Caller) -> tuple[int, dict]:
    from ..billing.ledger import InsufficientCredit

    if isinstance(e, InsufficientCredit):
        return 402, insufficient_body(e, caller.account_id)
    if isinstance(e, actions.NotFound):
        return 404, {"error": {"type": "not_found", "message": str(e)}}
    if isinstance(e, actions.BadRequest):
        return 400, {"error": {"type": "invalid_request_error", "message": str(e)}}
    return 500, {"error": {"type": "api_error", "message": str(e)[:300] or e.__class__.__name__}}


def insufficient_body(e: Any, account_id: str, return_path: str = "/") -> dict:
    """PRD 402 body: the message plus a real Checkout link for the smallest pack that covers it."""
    need = float(getattr(e, "need_micro", 0))
    left = float(getattr(e, "left_micro", 0))
    pack = next((p for p in settings.topup_packs_usd if p * 1e6 >= need - left), settings.topup_packs_usd[-1])
    topup_url = None
    try:
        from ..billing import checkout

        topup_url = checkout.create_topup_session(account_id, pack, return_path)
    except Exception:  # noqa: BLE001 - offline: point at the console's top-up page instead
        from ..origin import console_url

        topup_url = f"{console_url()}/checkout?pack={pack}&return={return_path}"
    return {
        "error": {
            "type": "insufficient_credit",
            "message": getattr(e, "message", None) or f"This needs ${usd(need)} and ${usd(max(0, left))} of credit is left.",
            "need_usd": usd(need),
            "credit_remaining_usd": usd(max(0.0, left)),
            "suggested_pack_usd": pack,
            "topup_url": topup_url,
        }
    }


# ---------------------------------------------------------------- ask / retrieve / answer


class AskBody(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    mode: str = "answer"                 # answer | clips
    index: str | None = None
    video: str | None = None
    limit: int | None = Field(default=None, ge=1, le=50)


@router.post("/ask")
def ask(body: AskBody, request: Request, caller: Caller = Depends(authenticate)):
    # Check credit before the stream opens, so a 402 is a real HTTP 402 with a JSON body.
    from ..billing.ledger import require_affordable

    need = actions.price("retrievals") + (actions.price("answers_generated") if body.mode != "clips" else 0)
    require_affordable(caller.account_id, need, what="This question" if body.mode != "clips" else "This search")

    def produce(cancel: threading.Event):
        return actions.ask_events(caller.account_id, question=body.question, mode=body.mode, index_id=body.index,
                                  video_id=body.video, limit=body.limit, cancel=cancel)

    return sse_response(request, caller, produce, body.model_dump())


class AnswerBody(BaseModel):
    answer_id: str                       # the ask/retrieval whose moments to answer from
    keep: list[int] | None = None        # moment numbers to keep (default: top 5)
    question: str | None = None


@router.post("/answer")
def answer(body: AnswerBody, request: Request, caller: Caller = Depends(authenticate)):
    from ..billing.ledger import require_affordable

    require_affordable(caller.account_id, actions.price("answers_generated"), what="This answer")

    def produce(cancel: threading.Event):
        return actions.ask_events(caller.account_id, question=body.question or "", mode="answer",
                                  from_answer=body.answer_id, keep=body.keep, cancel=cancel)

    return sse_response(request, caller, produce, body.model_dump())


@router.post("/answers/{answer_id}/cancel")
def cancel_answer(answer_id: str, caller: Caller = Depends(authenticate)):
    return {"id": answer_id, "cancelled": actions.cancel_answer(caller.account_id, answer_id)}


class RetrieveBody(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    index: str | None = None
    video: str | None = None
    limit: int = Field(default=10, ge=1, le=50)


@router.post("/retrieve")
def retrieve(body: RetrieveBody, request: Request, caller: Caller = Depends(authenticate)):
    if (hit := idempotent_replay(request, caller)) is not None:
        return hit
    answer_id = new_id("ans")
    res = actions.retrieve(caller.account_id, body.question, index_id=body.index, video_id=body.video,
                           limit=body.limit, source_type="retrieve", answer_id=answer_id)
    # Keep the moments so POST /v1/answer can answer from them later.
    from ..billing.ledger import account_now

    with db.tx() as c:
        c.execute(
            "INSERT INTO answers(id, account_id, index_id, question, mode, video_filter, moments_json, status,"
            " retrieval_usage_id, retrieval_ms, created_at) VALUES(?,?,?,?, 'clips', ?, ?, 'clips', ?, ?, ?)",
            (answer_id, caller.account_id, res["index_id"], body.question, body.video, json.dumps(res["moments"]),
             res["usage_row"]["id"], res["took_ms"], account_now(caller.account_id)),
        )
    out = {"object": "retrieval", "id": answer_id, "question": body.question, "moments": res["moments"],
           "took_ms": res["took_ms"], "usage": actions.usage_obj(res["usage_row"], caller.account_id)}
    note_for_log(request, req=body.model_dump(), resp={"moments": len(out["moments"]), "usage": out["usage"]},
                 cost_micro=res["usage_row"]["cost_micro"])
    return idempotent_store(request, caller, 200, out)


@router.get("/answers")
def list_answers(caller: Caller = Depends(authenticate), limit: int = 50):
    rows = db.all_("SELECT * FROM answers WHERE account_id=? ORDER BY created_at DESC LIMIT ?", (caller.account_id, min(limit, 200)))
    return {"object": "list", "data": [_public_answer(dict(r)) for r in rows]}


def _public_answer(a: dict) -> dict:
    return {
        "id": a["id"], "object": "answer", "question": a["question"], "mode": a["mode"], "status": a["status"],
        "text": a["answer_text"], "citations": json.loads(a["cited_json"] or "[]"),
        "moments": json.loads(a["moments_json"] or "[]"), "model": a["model"],
        "retrieval_ledger_id": a["retrieval_usage_id"], "answer_ledger_id": a["answer_usage_id"],
        "first_token_ms": a["first_token_ms"], "total_ms": a["total_ms"], "created": int(a["created_at"]),
    }


# ---------------------------------------------------------------- indexes


class IndexBody(BaseModel):
    name: str = Field(min_length=1, max_length=80)


@router.post("/indexes")
def create_index(body: IndexBody, request: Request, caller: Caller = Depends(authenticate)):
    if (hit := idempotent_replay(request, caller)) is not None:
        return hit
    idx = new_id("idx")
    with db.tx() as c:
        c.execute("INSERT INTO indexes(id, account_id, name, created_at) VALUES(?,?,?,?)", (idx, caller.account_id, body.name, time.time()))
    out = {"object": "index", "id": idx, "name": body.name}
    note_for_log(request, req=body.model_dump(), resp=out)
    return idempotent_store(request, caller, 200, out)


@router.get("/indexes")
def list_indexes(caller: Caller = Depends(authenticate)):
    actions.default_index(caller.account_id)
    rows = db.all_(
        "SELECT i.id, i.name, i.created_at, COUNT(v.id) AS videos, COALESCE(SUM(v.duration_s),0) AS seconds"
        " FROM indexes i LEFT JOIN videos v ON v.index_id=i.id AND v.status='ready' WHERE i.account_id=? GROUP BY i.id",
        (caller.account_id,),
    )
    return {"object": "list", "data": [{"id": r["id"], "object": "index", "name": r["name"], "videos": r["videos"],
                                        "hours": round(r["seconds"] / 3600, 2)} for r in rows]}


# ---------------------------------------------------------------- sources, videos, jobs


class SourceBody(BaseModel):
    url: str = Field(min_length=4, max_length=2000)
    index: str | None = None
    limit: int | None = Field(default=None, ge=1, le=50)
    client: str | None = None            # agency: add to this client Creator's account


@router.post("/sources/preview")
def preview_source(body: SourceBody, caller: Caller = Depends(authenticate)):
    owner = actions.owner_for_ingest(caller.account_id, body.client)
    return actions.preview_link(owner, body.url.strip(), limit=body.limit)


@router.post("/sources")
async def add_source(request: Request, caller: Caller = Depends(authenticate)):
    """JSON {url, index, limit} for links, or multipart with `file` for an MP4 upload."""
    if (hit := idempotent_replay(request, caller)) is not None:
        return hit
    ctype = request.headers.get("content-type", "")
    if ctype.startswith("multipart/"):
        form = await request.form()
        up = form.get("file")
        if up is None or not hasattr(up, "filename"):
            return JSONResponse({"error": {"type": "invalid_request_error", "message": "Attach an MP4 as `file`."}}, status_code=400)
        tmp = settings.uploads_dir / f"{new_id('up')}{Path(up.filename or 'video.mp4').suffix or '.mp4'}"
        with tmp.open("wb") as f:
            while chunk := await up.read(1 << 20):
                f.write(chunk)
        index = form.get("index") or None
        owner = actions.owner_for_ingest(caller.account_id, form.get("client") or None)
        out = await asyncio.to_thread(actions.add_upload, owner, tmp, up.filename or "video.mp4", index)
        req = {"upload": up.filename, "index": index}
    else:
        body = SourceBody(**(await request.json()))
        owner = actions.owner_for_ingest(caller.account_id, body.client)
        out = await asyncio.to_thread(actions.add_link, owner, body.url.strip(), body.index, body.limit)
        req = body.model_dump()
    out = {"object": "source", **out}
    note_for_log(request, req=req, resp=out)
    return idempotent_store(request, caller, 200, out)


@router.get("/jobs/{job_id}")
def get_job(job_id: str, caller: Caller = Depends(authenticate)):
    j = db.one("SELECT * FROM jobs WHERE id=? AND account_id=?", (job_id, caller.account_id))
    if not j:
        raise actions.NotFound(f"No job {job_id}")
    return actions.public_job(dict(j))


@router.get("/videos")
def list_videos(caller: Caller = Depends(authenticate), index: str | None = None):
    sql = "SELECT * FROM videos WHERE account_id=?"
    params: list[Any] = [caller.account_id]
    if index:
        sql += " AND index_id=?"
        params.append(index)
    rows = db.all_(sql + " ORDER BY created_at DESC", tuple(params))
    return {"object": "list", "data": [actions.public_video(dict(r)) for r in rows]}


@router.get("/videos/{video_id}")
def get_video(video_id: str, caller: Caller = Depends(authenticate)):
    v = db.one("SELECT * FROM videos WHERE id=? AND account_id=?", (video_id, caller.account_id))
    if not v:
        raise actions.NotFound(f"No video {video_id}")
    return actions.public_video(dict(v))


@router.get("/videos/{video_id}/transcript")
def video_transcript(video_id: str, caller: Caller = Depends(authenticate)):
    v = db.one("SELECT id, account_id FROM videos WHERE id=?", (video_id,))
    if not v or not actions._can_read(caller.account_id, v["account_id"]):
        raise actions.NotFound(f"No video {video_id}")
    from ..engine import vectors

    segs = vectors.video_segments(video_id) if hasattr(vectors, "video_segments") else []
    return {"object": "list", "data": segs}


@router.post("/videos/{video_id}/retry")
def retry_video(video_id: str, request: Request, caller: Caller = Depends(authenticate)):
    out = actions.retry_video(caller.account_id, video_id)
    note_for_log(request, req={"video": video_id}, resp=out)
    return out


@router.delete("/videos/{video_id}")
def delete_video(video_id: str, request: Request, caller: Caller = Depends(authenticate)):
    out = actions.delete_video(caller.account_id, video_id)
    note_for_log(request, req={"video": video_id}, resp=out)
    return out


# ---------------------------------------------------------------- clips


class ClipBody(BaseModel):
    video: str
    start_s: float = Field(ge=0)
    end_s: float = Field(gt=0)
    padding_s: float = Field(default=1.0, ge=0, le=10)


@router.post("/clips")
def create_clip(body: ClipBody, request: Request, caller: Caller = Depends(authenticate)):
    if (hit := idempotent_replay(request, caller)) is not None:
        return hit
    res = actions.export_clip(caller.account_id, body.video, body.start_s, body.end_s, body.padding_s)
    out = {**actions.public_clip(res["clip"]), "reused": res["reused"], "usage": res["usage"]}
    note_for_log(request, req=body.model_dump(), resp=out, cost_micro=0 if res["reused"] else float(res["usage"]["cost_usd"]) * 1e6)
    return idempotent_store(request, caller, 200, out)


@router.get("/clips")
def list_clips(caller: Caller = Depends(authenticate)):
    rows = db.all_("SELECT * FROM clips WHERE account_id=? ORDER BY created_at DESC", (caller.account_id,))
    return {"object": "list", "data": [actions.public_clip(dict(r)) for r in rows]}


# ---------------------------------------------------------------- money


@router.get("/credits")
def credits(caller: Caller = Depends(authenticate)):
    from ..billing import ledger

    b = ledger.balance(caller.account_id)
    grants = db.all_("SELECT * FROM credit_grants WHERE account_id=? ORDER BY created_at", (caller.account_id,))
    return {
        "object": "credit_balance",
        "credit_remaining_usd": usd(max(0.0, b["balance_micro"])),
        "granted_usd": usd(b["grants_micro"]),
        "applied_to_invoices_usd": usd(b["applied_micro"]),
        "used_this_period_usd": usd(b["period_cost_micro"]),
        "has_card": bool(b["has_card"]),
        "grants": [{"id": g["stripe_credit_grant_id"] or g["id"], "category": g["category"], "name": g["name"],
                    "amount_usd": usd(g["amount_micro"]), "checkout_session": g["checkout_session_id"]} for g in grants],
    }


class TopupBody(BaseModel):
    pack_usd: int = 10
    return_path: str = "/"


@router.post("/topups")
def topup(body: TopupBody, request: Request, caller: Caller = Depends(authenticate)):
    from ..billing import checkout

    if body.pack_usd not in settings.topup_packs_usd:
        raise actions.BadRequest(f"Packs are ${', $'.join(str(p) for p in settings.topup_packs_usd)}.")
    url = checkout.create_topup_session(caller.account_id, body.pack_usd, _safe_path(body.return_path))
    out = {"object": "topup", "pack_usd": body.pack_usd, "checkout_url": url}
    note_for_log(request, req=body.model_dump(), resp=out)
    return out


class ReturnBody(BaseModel):
    return_path: str = "/billing"


@router.post("/cards/setup")
def card_setup(body: ReturnBody, request: Request, caller: Caller = Depends(authenticate)):
    from ..billing import checkout

    url = checkout.create_card_setup_session(caller.account_id, _safe_path(body.return_path))
    note_for_log(request, req=body.model_dump(), resp={"checkout_url": url})
    return {"object": "card_setup", "checkout_url": url}


@router.post("/portal")
def portal(body: ReturnBody, request: Request, caller: Caller = Depends(authenticate)):
    from ..billing import portal as portal_mod

    url = portal_mod.create_portal_session(caller.account_id, _safe_path(body.return_path))
    note_for_log(request, req=body.model_dump(), resp={"url": url})
    return {"object": "portal_session", "url": url}


@router.get("/usage")
def usage(caller: Caller = Depends(authenticate)):
    from ..billing import ledger, reconcile

    totals = ledger.period_totals(caller.account_id)
    recon = {r["meter"]: dict(r) for r in db.all_("SELECT * FROM reconcile WHERE account_id=?", (caller.account_id,))}
    try:
        preview = reconcile.invoice_preview(caller.account_id)
    except Exception as e:  # noqa: BLE001
        preview = {"error": str(e)[:200]}
    return {
        "object": "usage",
        "meters": [
            {
                "meter": m.key,
                "ledger_quantity": totals.get(m.key, {}).get("value", 0),
                "ledger_cost_usd": usd(totals.get(m.key, {}).get("cost_micro", 0)),
                "stripe_quantity": recon.get(m.key, {}).get("stripe_value"),
                "pending_events": recon.get(m.key, {}).get("pending", 0),
            }
            for m in METERS
        ],
        "invoice_preview": preview,
    }


@router.get("/invoices")
def invoices(caller: Caller = Depends(authenticate)):
    rows = db.all_("SELECT * FROM invoices WHERE account_id=? ORDER BY created_at DESC", (caller.account_id,))
    return {"object": "list", "data": [{k: r[k] for k in r.keys() if k != "lines_json"} | {"lines": json.loads(r["lines_json"])} for r in rows]}


@router.post("/demo/fast-forward")
def fast_forward(request: Request, caller: Caller = Depends(authenticate)):
    """Start advancing the test clock past period end. Returns at once; Stripe takes 35-200 s.
    Poll GET /v1/demo/fast-forward (or watch `fastForward` in the console state). An agency advances every client too."""
    from ..billing import testclock

    ids = [caller.account_id] + [c["id"] for c in actions.client_accounts(caller.account_id)]
    started = {aid: testclock.start_fast_forward(aid) for aid in ids}
    out = {"object": "fast_forward", "accounts": ids, "state": "running",
           "status": {aid: {k: st.get(k) for k in ("state", "step")} for aid, st in started.items()}}
    note_for_log(request, req={"accounts": ids}, resp=out)
    return out


@router.get("/demo/fast-forward")
def fast_forward_status(caller: Caller = Depends(authenticate)):
    from ..billing import testclock

    ids = [caller.account_id] + [c["id"] for c in actions.client_accounts(caller.account_id)]
    status = {aid: testclock.fast_forward_status(aid) for aid in ids}
    states = [s.get("state") for s in status.values()]
    overall = "running" if "running" in states else ("failed" if "failed" in states else (states[0] or "idle"))
    return {"object": "fast_forward", "state": overall, "status": status}


def _safe_path(p: str) -> str:
    """Only same-site relative paths, so a return link can't send people elsewhere."""
    p = (p or "/").strip()
    return p if p.startswith("/") and not p.startswith("//") else "/"
