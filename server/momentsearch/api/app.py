"""The API process: HTTP + SSE, Stripe webhooks and event polling, prices, reconciliation.

Run: uv run uvicorn momentsearch.api.app:app --port 8000
"""

from __future__ import annotations

import logging
import os
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from .. import actions, db, origin
from ..config import settings
from . import console, live as live_api, routes
from .deps import error, write_log

log = logging.getLogger("momentsearch.api")
_stop = threading.Event()


# ---------------------------------------------------------------- background loops


def _loop(name: str, every_s: float, fn, first_delay_s: float = 0.0) -> threading.Thread:
    def run():
        if first_delay_s:
            _stop.wait(first_delay_s)
        while not _stop.is_set():
            try:
                fn()
            except Exception:  # noqa: BLE001 - a loop must never die; the next tick retries
                log.exception("%s failed", name)
            _stop.wait(every_s)

    t = threading.Thread(target=run, name=name, daemon=True)
    t.start()
    return t


def _poll_events():
    from ..billing import events

    if settings.stripe_enabled and settings.stripe_poll_events and not db.kv_get("simulate_offline", False):
        events.poll_events_once()


def _refresh_prices():
    from ..billing import prices

    if settings.stripe_enabled:
        prices.refresh_prices()


def _reconcile():
    from ..billing import reconcile

    if not settings.stripe_enabled or db.kv_get("simulate_offline", False):
        return
    for account_id in console.active_accounts():
        reconcile.reconcile_once(account_id)


def _sync_invoices():
    from ..billing import reconcile

    if not settings.stripe_enabled or db.kv_get("simulate_offline", False):
        return
    for account_id in console.active_accounts():
        reconcile.sync_invoices(account_id)


def _previews():
    from ..billing import reconcile

    if not settings.stripe_enabled or db.kv_get("simulate_offline", False):
        return
    for account_id in console.active_accounts():
        try:
            p = reconcile.invoice_preview(account_id)
            console.previews[account_id] = {**p, "fetchedAt": int(time.time() * 1000)}
        except Exception as e:  # noqa: BLE001
            prev = console.previews.get(account_id) or {}
            console.previews[account_id] = {**prev, "error": str(e)[:200]}


def _warm():
    try:
        from ..engine import embed

        (getattr(embed, "warmup_text", None) or getattr(embed, "warmup", lambda: None))()
        log.info("query embedder warm")
    except Exception:  # noqa: BLE001
        log.exception("embedder warmup failed")
    if os.environ.get("MS_WARM_ANSWER", "1") == "1":
        try:
            from ..engine import answer

            getattr(answer, "warmup", lambda: None)()
            log.info("answer model warm")
        except Exception:  # noqa: BLE001
            log.exception("answer warmup failed")
    try:
        from ..engine import detect

        detect.warmup()
        log.info("live detector warm")
    except Exception:  # noqa: BLE001
        log.exception("detector warmup failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    logging.basicConfig(level=os.environ.get("MS_LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    for noisy in ("stripe", "httpx", "httpcore", "urllib3"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    settings.ensure_dirs()
    db.init()
    from .. import gpu

    gpu.clear()  # a mark left by a crashed run would hold indexing for up to 2 minutes
    from .. import live

    n = live.recover_on_startup()
    if n:
        log.info("closed %d live session(s) left open by a restart", n)
    try:
        from ..engine import vectors

        vectors.ensure_collection()
    except Exception:  # noqa: BLE001
        log.exception("Qdrant not reachable at startup")
    if os.environ.get("MS_API_LOOPS", "1") == "1":
        _loop("prices", settings.price_cache_ttl_s, _refresh_prices)
        _loop("events", 3, _poll_events, first_delay_s=1)
        _loop("previews", 10, _previews, first_delay_s=2)
        _loop("reconcile", 15, _reconcile, first_delay_s=3)
        _loop("invoices", 30, _sync_invoices, first_delay_s=5)
    if os.environ.get("MS_WARM", "1") == "1":
        threading.Thread(target=_warm, name="warm", daemon=True).start()
    yield
    _stop.set()


app = FastAPI(title="MomentSearch API", version="1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.console_url, "http://localhost:3100", "http://127.0.0.1:3100", "http://localhost:3000"],
    allow_origin_regex=r"https://[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net",  # the Tailscale link (usually same-origin anyway)
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Idempotent-Replayed", "Request-Id"],
)


# ---------------------------------------------------------------- logging middleware


def _referer_origin(ref: str | None) -> str | None:
    if not ref or "://" not in ref:
        return None
    scheme, rest = ref.split("://", 1)
    return f"{scheme}://{rest.split('/', 1)[0]}"


_QUIET = ("/v1/console/state", "/v1/console/accounts", "/health")


@app.middleware("http")
async def log_requests(request: Request, call_next):
    t0 = time.time()
    # Links the API hands back (Checkout, Portal, phone camera) point at whichever console sent the request.
    origin.set_from_request(request.headers.get("origin") or _referer_origin(request.headers.get("referer")))
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/v1/") and not path.startswith(_QUIET) and not getattr(request.state, "skip_log", False):
        caller = getattr(request.state, "caller", None)
        if caller is not None and (request.method != "GET" or response.status_code >= 400):
            write_log(
                account_id=caller.account_id, method=request.method, path=path, status=response.status_code,
                duration_ms=int((time.time() - t0) * 1000), cost_micro=getattr(request.state, "log_cost", 0) or 0,
                idempotency_key=request.headers.get("idempotency-key"), key_name=caller.key_name,
                req=getattr(request.state, "log_req", None), resp=getattr(request.state, "log_resp", None),
            )
    return response


# ---------------------------------------------------------------- errors


@app.exception_handler(actions.NotFound)
async def _not_found(request: Request, e: actions.NotFound):
    return _logged_error(request, 404, "not_found", str(e))


@app.exception_handler(actions.BadRequest)
async def _bad_request(request: Request, e: actions.BadRequest):
    return _logged_error(request, 400, "invalid_request_error", str(e))


@app.exception_handler(HTTPException)
async def _http(request: Request, e: HTTPException):
    if isinstance(e.detail, dict):
        return JSONResponse({"error": e.detail}, status_code=e.status_code)
    return error(e.status_code, "api_error", str(e.detail))


@app.exception_handler(RequestValidationError)
async def _validation(request: Request, e: RequestValidationError):
    first = e.errors()[0] if e.errors() else {}
    where = ".".join(str(x) for x in first.get("loc", []) if x != "body")
    return error(400, "invalid_request_error", f"{where}: {first.get('msg', 'invalid request')}".strip(": "))


async def _insufficient(request: Request, e: Exception):
    caller = getattr(request.state, "caller", None)
    ret = request.headers.get("x-return-path", "/")
    body = routes.insufficient_body(e, caller.account_id if caller else "", ret if ret.startswith("/") else "/")
    request.state.log_resp = body
    return JSONResponse(body, status_code=402)


try:  # registered by class so Starlette treats it as a handled error, not a 500
    from ..billing.ledger import InsufficientCredit

    app.add_exception_handler(InsufficientCredit, _insufficient)
except ImportError:  # billing not built yet; the generic handler below still answers
    pass


@app.exception_handler(Exception)
async def _any(request: Request, e: Exception):
    if e.__class__.__name__ == "InsufficientCredit":
        return await _insufficient(request, e)
    log.exception("unhandled error on %s %s", request.method, request.url.path)
    return error(500, "api_error", str(e)[:300] or e.__class__.__name__)


def _logged_error(request: Request, status: int, type_: str, message: str) -> JSONResponse:
    request.state.log_resp = {"error": {"type": type_, "message": message}}
    return error(status, type_, message)


# ---------------------------------------------------------------- routes

app.include_router(routes.router)
app.include_router(console.router)
app.include_router(live_api.router)
app.include_router(live_api.pages)


@app.post("/v1/webhooks/stripe")
async def stripe_webhook(request: Request):
    from ..billing import events

    payload = await request.body()
    try:
        event = events.verify_webhook(payload, request.headers.get("stripe-signature", ""))
    except Exception as e:  # noqa: BLE001
        return error(400, "signature_error", str(e)[:200])
    events.handle_event(event, "webhook")
    return {"received": True}


@app.get("/health")
def health():
    out = {"ok": True, "db": True}
    try:
        from ..engine import vectors

        out["qdrant"] = bool(vectors.client().get_collections()) if hasattr(vectors, "client") else None
    except Exception:  # noqa: BLE001
        out["qdrant"] = False
    out["stripe_objects"] = settings.stripe_state_path.exists()
    out["pending_meter_events"] = db.scalar("SELECT COUNT(*) FROM usage_events WHERE status='pending'", (), 0)
    out["queued_jobs"] = db.scalar("SELECT COUNT(*) FROM jobs WHERE state IN ('queued','running')", (), 0)
    return out


# ---------------------------------------------------------------- media files
# Video and thumbnails are served without auth so <video> and <img> tags work; IDs are unguessable ULIDs.


def _file(path: Path, media_type: str) -> FileResponse:
    if not path.exists():
        raise HTTPException(404, detail={"type": "not_found", "message": "File not found"})
    return FileResponse(path, media_type=media_type, headers={"Cache-Control": "public, max-age=3600"})


@app.get("/media/{video_id}.mp4")
def media(video_id: str):
    row = db.one("SELECT media_path FROM videos WHERE id=?", (video_id,))
    if not row or not row["media_path"]:
        raise HTTPException(404, detail={"type": "not_found", "message": "No such video"})
    return _file(Path(row["media_path"]), "video/mp4")


@app.get("/thumbs/{video_id}/{name}")
def thumb(video_id: str, name: str):
    if "/" in name or ".." in name or not name.endswith(".jpg"):
        raise HTTPException(404, detail={"type": "not_found", "message": "No such thumbnail"})
    base = settings.thumbs_dir / video_id
    p = base / name
    if not p.exists() and name != "poster.jpg":
        # Nearest segment thumbnail at or before the requested time (moments merge segments).
        try:
            want = int(name[:-4])
            have = sorted(int(x.stem) for x in base.glob("*.jpg") if x.stem.isdigit())
            near = max((h for h in have if h <= want), default=have[0] if have else None)
            if near is not None:
                p = base / f"{near}.jpg"
        except ValueError:
            pass
    return _file(p, "image/jpeg")


@app.get("/clips/{clip_id}.mp4")
def clip_file(clip_id: str, download: int = 0):
    row = db.one("SELECT c.path, v.title, c.start_s FROM clips c JOIN videos v ON v.id=c.video_id WHERE c.id=?", (clip_id,))
    if not row:
        raise HTTPException(404, detail={"type": "not_found", "message": "No such clip"})
    resp = _file(Path(row["path"]), "video/mp4")
    if download:
        safe = "".join(ch for ch in row["title"] if ch.isalnum() or ch in " -_")[:60].strip() or "clip"
        resp.headers["Content-Disposition"] = f'attachment; filename="{safe} {int(row["start_s"])}s.mp4"'
    return resp
