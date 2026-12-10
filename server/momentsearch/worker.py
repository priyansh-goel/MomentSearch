"""The worker process: indexing jobs, the meter-event outbox, and storage snapshots.

Run: uv run python -m momentsearch.worker

- One indexing job at a time (the GPU is the bottleneck), claimed with an
  atomic UPDATE so two workers never take the same job.
- A video is billed only when it reaches ready, in the same transaction that
  marks it ready.
- The outbox flusher runs on its own thread every 2 s, so a long indexing job
  never delays meter events.
"""

from __future__ import annotations

import logging
import os
import signal
import socket
import threading
import time
import traceback

from . import db
from .actions import on_stage_writer
from .config import settings
from .meters import minutes_billed

log = logging.getLogger("momentsearch.worker")
WORKER_ID = f"{socket.gethostname()}:{os.getpid()}"
MAX_ATTEMPTS = 3
_stop = threading.Event()


def recover_stale_jobs() -> None:
    """Jobs left running by a crashed worker go back to the queue."""
    with db.tx() as c:
        n = c.execute(
            "UPDATE jobs SET state='queued', locked_by=NULL, locked_at=NULL, updated_at=? WHERE state='running'",
            (time.time(),),
        ).rowcount
        c.execute("UPDATE videos SET status='queued', progress=0 WHERE status IN ('downloading','indexing')"
                  " AND id IN (SELECT video_id FROM jobs WHERE state='queued')")
    if n:
        log.info("requeued %d stale job(s)", n)


STALE_JOB_S = 300  # a running job whose progress hasn't moved in 5 min belongs to a dead worker


def requeue_abandoned() -> None:
    """Jobs held by a worker that died mid-job (no progress heartbeat) go back to the queue."""
    cutoff = time.time() - STALE_JOB_S
    with db.tx() as c:
        rows = c.execute("SELECT id, video_id FROM jobs WHERE state='running' AND updated_at<? AND locked_by!=?",
                         (cutoff, WORKER_ID)).fetchall()
        for r in rows:
            c.execute("UPDATE jobs SET state='queued', locked_by=NULL, updated_at=? WHERE id=?", (time.time(), r["id"]))
            c.execute("UPDATE videos SET status='queued', progress=0 WHERE id=? AND status IN ('downloading','indexing')", (r["video_id"],))
    if rows:
        log.warning("requeued %d abandoned job(s)", len(rows))


def claim_job() -> dict | None:
    with db.tx() as c:
        row = c.execute(
            "SELECT j.* FROM jobs j JOIN videos v ON v.id=j.video_id WHERE j.state='queued' ORDER BY j.created_at LIMIT 1"
        ).fetchone()
        if not row:
            return None
        c.execute(
            "UPDATE jobs SET state='running', locked_by=?, locked_at=?, attempts=attempts+1, updated_at=? WHERE id=? AND state='queued'",
            (WORKER_ID, time.time(), time.time(), row["id"]),
        )
        return dict(row)


# ---------------------------------------------------------------- download prefetch
# Downloading is network-bound and indexing is GPU-bound, so while one video indexes the
# next one in the queue downloads. A channel of 10 videos finishes ~20% sooner.
_prefetch: dict[str, threading.Thread] = {}
_prefetch_lock = threading.Lock()


def prefetch_next(current_video_id: str) -> None:
    row = db.one(
        "SELECT v.* FROM jobs j JOIN videos v ON v.id=j.video_id WHERE j.state='queued' AND v.id!=?"
        " AND (v.media_path IS NULL OR v.media_path='') AND v.source_kind='link' ORDER BY j.created_at LIMIT 1",
        (current_video_id,),
    )
    if row is None:
        return
    vid = row["id"]
    with _prefetch_lock:
        if vid in _prefetch:
            return

        def run() -> None:
            from .engine import media

            try:
                dest = settings.media_dir / f"{vid}.mp4"
                last = {"t": 0.0}

                def progress(f: float) -> None:
                    if time.time() - last["t"] > 0.5:
                        last["t"] = time.time()
                        with db.tx() as c:
                            c.execute("UPDATE videos SET status='downloading', progress=? WHERE id=? AND status IN ('queued','downloading')", (f, vid))

                info = media.download(row["source_url"], dest, progress)
                with db.tx() as c:
                    c.execute(
                        "UPDATE videos SET media_path=?, size_bytes=?, duration_s=?, status=CASE WHEN status='downloading' THEN 'queued' ELSE status END,"
                        " progress=CASE WHEN status='downloading' THEN 0 ELSE progress END,"
                        " title=CASE WHEN title='' THEN ? ELSE title END, channel=CASE WHEN channel='' THEN ? ELSE channel END WHERE id=?",
                        (str(info["path"]), info["size_bytes"], info["duration_s"], info["title"], info["channel"], vid),
                    )
                log.info("prefetched %s", vid)
            except Exception as e:  # noqa: BLE001 - the job downloads it again and reports the error
                log.info("prefetch of %s failed (%s); the job will retry", vid, str(e)[:120])
                with db.tx() as c:
                    c.execute("UPDATE videos SET status='queued', progress=0 WHERE id=? AND status='downloading'", (vid,))

        t = threading.Thread(target=run, name=f"prefetch-{vid}", daemon=True)
        _prefetch[vid] = t
        t.start()


def _await_prefetch(video_id: str) -> None:
    with _prefetch_lock:
        t = _prefetch.pop(video_id, None)
    if t is not None:
        t.join(timeout=900)


def run_job(job: dict) -> None:
    from .billing import ledger
    from .engine import indexer

    video_id, job_id = job["video_id"], job["id"]
    v = db.one("SELECT * FROM videos WHERE id=?", (video_id,))
    if v is None:
        with db.tx() as c:
            c.execute("UPDATE jobs SET state='failed', last_error='video deleted' WHERE id=?", (job_id,))
        return
    _await_prefetch(video_id)
    v = db.one("SELECT * FROM videos WHERE id=?", (video_id,))
    if v is None:
        return
    log.info("indexing %s %r", video_id, v["title"])
    t0 = time.time()
    try:
        prefetch_next(video_id)
    except Exception:  # noqa: BLE001
        log.exception("prefetch scheduling failed")
    on_stage = on_stage_writer(video_id, job_id)
    on_stage("downloading" if not v["media_path"] else "transcribing", 0.0)
    try:
        from . import reuse

        src = reuse.find_source(dict(v))
        result = reuse.clone_index(src, dict(v), on_stage) if src else indexer.index_video(video_id, on_stage)
    except Exception as e:  # noqa: BLE001 - every failure lands on the video row, unbilled
        msg = _friendly_error(e)
        log.warning("index failed %s: %s", video_id, msg)
        log.debug(traceback.format_exc())
        attempts = (job["attempts"] or 0) + 1
        retryable = attempts < MAX_ATTEMPTS and _retryable(e)
        with db.tx() as c:
            if retryable:
                c.execute("UPDATE jobs SET state='queued', last_error=?, locked_by=NULL, updated_at=? WHERE id=?",
                          (msg, time.time(), job_id))
                c.execute("UPDATE videos SET status='queued', progress=0, error=? WHERE id=?", (msg, video_id))
            else:
                c.execute("UPDATE jobs SET state='failed', last_error=?, updated_at=? WHERE id=?", (msg, time.time(), job_id))
                c.execute("UPDATE videos SET status='failed', error=? WHERE id=?", (msg, video_id))
        return

    v = db.one("SELECT * FROM videos WHERE id=?", (video_id,))
    if v is None:  # deleted while indexing
        return
    duration = float(result.get("duration_s") or v["duration_s"] or 0)
    minutes = minutes_billed(duration)
    with db.tx() as c:
        usage = ledger.record_usage(c, v["account_id"], "video_minutes_indexed", minutes, source_type="video",
                                    source_id=video_id, note=v["title"][:140])
        c.execute(
            "UPDATE videos SET status='ready', progress=1, error=NULL, ready_at=?, usage_event_id=?, segments=?,"
            " duration_s=?, language=COALESCE(?, language) WHERE id=?",
            (ledger.account_now(v["account_id"]), usage["id"], int(result.get("segments") or 0), duration,
             result.get("language"), video_id),
        )
        c.execute("UPDATE jobs SET state='done', stage='done', progress=1, last_error=NULL, updated_at=? WHERE id=?",
                  (time.time(), job_id))
    took = time.time() - t0
    log.info("ready %s: %.1f min in %.1fs (%.1fx real time), billed %s", video_id, minutes, took,
             duration / max(took, 0.001), usage["id"])


def _retryable(e: Exception) -> bool:
    text = str(e).lower()
    permanent = ("private", "unavailable", "removed", "copyright", "members-only", "not a video", "unsupported url",
                 "no video", "invalid data", "sign in")
    return not any(p in text for p in permanent)


def _friendly_error(e: Exception) -> str:
    text = str(e).strip().splitlines()[-1] if str(e).strip() else e.__class__.__name__
    text = text.replace("ERROR: ", "")
    return text[:300]


def job_loop() -> None:
    last_sweep = 0.0
    while not _stop.is_set():
        try:
            if time.time() - last_sweep > 60:
                requeue_abandoned()
                last_sweep = time.time()
            job = claim_job()
        except Exception:  # noqa: BLE001
            log.exception("claim failed")
            _stop.wait(2)
            continue
        if job is None:
            _stop.wait(0.5)
            continue
        run_job(job)


def outbox_loop() -> None:
    from .billing import outbox

    while not _stop.is_set():
        try:
            if not db.kv_get("simulate_offline", False):
                outbox.flush_once()
        except Exception:  # noqa: BLE001 - the ledger keeps the rows; next tick retries
            log.exception("outbox flush failed")
        _stop.wait(settings.stripe_flush_interval_s)


def storage_loop() -> None:
    from .billing import outbox

    while not _stop.is_set():
        try:
            outbox.storage_snapshot_once()
        except Exception:  # noqa: BLE001
            log.exception("storage snapshot failed")
        _stop.wait(60)  # storage_snapshot_once itself only writes once per interval


def warm_models() -> None:
    """Load the indexing models before the first job, so the first video doesn't pay for it."""
    try:
        from .engine import embed, transcribe

        for mod in (embed, transcribe):
            fn = getattr(mod, "warmup", None)
            if fn:
                fn()
        log.info("models warm")
    except Exception:  # noqa: BLE001
        log.exception("warmup failed (jobs will load models on demand)")


def main() -> None:
    logging.basicConfig(level=os.environ.get("MS_LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    for noisy in ("stripe", "httpx", "httpcore", "urllib3"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    settings.ensure_dirs()
    db.init()
    try:
        from .engine import vectors

        vectors.ensure_collection()
    except Exception:  # noqa: BLE001
        log.exception("Qdrant not reachable yet; indexing jobs will retry")
    recover_stale_jobs()

    def _handle(sig, _frame):
        # Stop now. A job cut off mid-way stays 'running' and is requeued on the next start.
        # A second signal during shutdown is ignored, so exit hooks finish quietly.
        if _stop.is_set():
            return
        log.info("stopping (signal %s)", sig)
        _stop.set()
        raise SystemExit(0)

    signal.signal(signal.SIGINT, _handle)
    signal.signal(signal.SIGTERM, _handle)

    threads = [threading.Thread(target=outbox_loop, name="outbox", daemon=True)]
    threads.append(threading.Thread(target=storage_loop, name="storage", daemon=True))
    for t in threads:
        t.start()
    if os.environ.get("MS_WORKER_WARM", "1") == "1":
        warm_models()
    log.info("worker %s ready", WORKER_ID)
    job_loop()


if __name__ == "__main__":
    main()
