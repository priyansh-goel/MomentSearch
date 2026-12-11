"""Billable actions, independent of HTTP.

Each action checks credit first, does the work, and commits the result and its
usage row in one transaction. The API routes and the console both call these.
"""

from __future__ import annotations

import json
import shutil
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Iterator

from . import db
from .config import settings
from .ids import new_id, stable_hash
from .meters import minutes_billed, usd



class NotFound(Exception):
    pass


class BadRequest(Exception):
    pass


# ---------------------------------------------------------------- helpers


def _billing():
    # Imported lazily so the API can start (and serve the console) even if Stripe setup is incomplete.
    from .billing import ledger, prices

    return ledger, prices


def price(meter: str) -> float:
    _, prices = _billing()
    return prices.unit_price_micro(meter)


def credit_remaining_micro(account_id: str) -> float:
    ledger, _ = _billing()
    return ledger.balance(account_id)["balance_micro"]


def usage_obj(row: dict, account_id: str, *, extra: dict | None = None) -> dict:
    out = {
        "meter": row["meter"],
        "quantity": row["value"],
        "cost_usd": usd(row["cost_micro"]),
        "ledger_id": row["id"],
        "credit_remaining_usd": usd(max(0.0, credit_remaining_micro(account_id))),
    }
    if extra:
        out.update(extra)
    return out


def account_row(account_id: str) -> dict:
    row = db.row_dict(db.one("SELECT * FROM accounts WHERE id=?", (account_id,)))
    if not row:
        raise NotFound(f"No account {account_id}")
    return row


def default_index(account_id: str) -> str:
    idx = db.scalar("SELECT id FROM indexes WHERE account_id=? ORDER BY created_at LIMIT 1", (account_id,))
    if idx:
        return idx
    idx = new_id("idx")
    with db.tx() as c:
        c.execute("INSERT INTO indexes(id, account_id, name, created_at) VALUES(?,?,?,?)", (idx, account_id, "Main", time.time()))
    return idx


def resolve_index(account_id: str, index_id: str | None) -> str:
    if not index_id:
        return default_index(account_id)
    ok = db.scalar("SELECT 1 FROM indexes WHERE id=? AND account_id=?", (index_id, account_id))
    if not ok:
        raise NotFound(f"No index {index_id} on this account")
    return index_id


# ---------------------------------------------------------------- ingest


def estimate_index_micro(duration_s: float) -> float:
    return minutes_billed(duration_s) * price("video_minutes_indexed")


def preview_link(account_id: str, url: str, limit: int | None = None) -> dict:
    """Probe a link without downloading or charging. Used by the Add video dialog."""
    from .engine import media

    n = min(limit or settings.channel_default_n, settings.channel_max_n)
    items = media.probe_link(url, limit=n)
    if not items:
        raise BadRequest("No videos found at that link.")
    ledger, _ = _billing()
    bal = ledger.balance(account_id)
    have = {
        r["external_id"]: r["id"]
        for r in db.all_(
            f"SELECT id, external_id FROM videos WHERE account_id=? AND status!='failed' AND external_id IN ({','.join('?' * len(items))})",
            (account_id, *[i.external_id for i in items]),
        )
    }
    est = sum(estimate_index_micro(i.duration_s) for i in items if i.external_id not in have)
    return {
        "items": [
            {
                "already_indexed_video_id": have.get(i.external_id),
                "external_id": i.external_id,
                "url": i.url,
                "title": i.title,
                "channel": i.channel,
                "duration_s": i.duration_s,
                "thumbnail_url": i.thumbnail_url,
                "estimate_micro": estimate_index_micro(i.duration_s),
            }
            for i in items
        ],
        "estimate_micro": est,
        "estimate_usd": usd(est),
        "balance_micro": bal["balance_micro"],
        "has_card": bool(bal["has_card"]),
        "affordable": bool(bal["has_card"]) or bal["balance_micro"] >= est,
    }


def _insert_video(c, *, account_id: str, index_id: str, source_url: str, source_kind: str, external_id: str | None,
                  title: str, channel: str, duration_s: float, media_path: str | None, size_bytes: int,
                  estimate_micro: float, thumb_path: str | None = None) -> dict:
    now = time.time()
    vid = new_id("vid")
    job = new_id("job")
    c.execute(
        "INSERT INTO videos(id, account_id, index_id, source_url, source_kind, external_id, title, channel, duration_s,"
        " size_bytes, media_path, thumb_path, status, progress, estimate_micro, created_at)"
        " VALUES(?,?,?,?,?,?,?,?,?,?,?,?, 'queued', 0, ?, ?)",
        (vid, account_id, index_id, source_url, source_kind, external_id, title, channel, duration_s, size_bytes,
         media_path, thumb_path, int(round(estimate_micro)), now),
    )
    c.execute(
        "INSERT INTO jobs(id, video_id, account_id, state, stage, progress, created_at, updated_at)"
        " VALUES(?,?,?, 'queued', 'queued', 0, ?, ?)",
        (job, vid, account_id, now, now),
    )
    return {"video_id": vid, "job_id": job}


def owner_for_ingest(account_id: str, client_id: str | None) -> str:
    """An agency adds footage to a client's account, so the client's invoice carries its indexing and storage."""
    if not client_id or client_id == account_id:
        return account_id
    if not _can_read(account_id, client_id):
        raise NotFound(f"No client {client_id}")
    return client_id


def add_link(account_id: str, url: str, index_id: str | None = None, limit: int | None = None) -> dict:
    """Queue every video behind a link. Checks credit for the whole batch first."""
    from .engine import media

    ledger, _ = _billing()
    index_id = resolve_index(account_id, index_id)
    n = min(limit or settings.channel_default_n, settings.channel_max_n)
    items = media.probe_link(url, limit=n)
    if not items:
        raise BadRequest("No videos found at that link.")

    existing = {
        r["external_id"]: dict(r)
        for r in db.all_(
            f"SELECT id, external_id, status FROM videos WHERE index_id=? AND external_id IN ({','.join('?' * len(items))})",
            (index_id, *[i.external_id for i in items]),
        )
    }
    new_items = [i for i in items if i.external_id not in existing]
    retry = [existing[i.external_id] for i in items if i.external_id in existing and existing[i.external_id]["status"] == "failed"]
    est = sum(estimate_index_micro(i.duration_s) for i in new_items)
    est += sum(estimate_index_micro(db.scalar("SELECT duration_s FROM videos WHERE id=?", (r["id"],), 0)) for r in retry)
    if est > 0:
        n_new = len(new_items) + len(retry)
        ledger.require_affordable(account_id, est, what="This video" if n_new == 1 else f"These {n_new} videos")

    queued: list[dict] = []
    with db.tx() as c:
        for i in new_items:
            ids = _insert_video(
                c, account_id=account_id, index_id=index_id, source_url=i.url, source_kind="link",
                external_id=i.external_id, title=i.title, channel=i.channel, duration_s=i.duration_s,
                media_path=None, size_bytes=0, estimate_micro=estimate_index_micro(i.duration_s),
            )
            queued.append({**ids, "title": i.title, "duration_s": i.duration_s, "estimate_usd": usd(estimate_index_micro(i.duration_s))})
        for r in retry:
            queued.append(_requeue(c, r["id"]))
    skipped = [
        {"video_id": existing[i.external_id]["id"], "title": i.title, "status": existing[i.external_id]["status"]}
        for i in items
        if i.external_id in existing and existing[i.external_id]["status"] != "failed"
    ]
    return {"queued": queued, "already_indexed": skipped, "estimate_usd": usd(est), "billed": "when each video is ready"}


def add_upload(account_id: str, src: Path, filename: str, index_id: str | None = None) -> dict:
    from .engine import media

    ledger, _ = _billing()
    index_id = resolve_index(account_id, index_id)
    info = media.probe_file(src)
    est = estimate_index_micro(info["duration_s"])
    try:
        ledger.require_affordable(account_id, est, what="This video")
    except Exception:
        src.unlink(missing_ok=True)
        raise
    title = Path(filename).stem.replace("_", " ").replace("-", " ").strip() or "Uploaded video"
    with db.tx() as c:
        ids = _insert_video(
            c, account_id=account_id, index_id=index_id, source_url=f"upload://{filename}", source_kind="upload",
            external_id=None, title=title, channel="Upload", duration_s=info["duration_s"], media_path=None,
            size_bytes=info["size_bytes"], estimate_micro=est,
        )
        dest = settings.media_dir / f"{ids['video_id']}.mp4"
        shutil.move(str(src), dest)
        c.execute("UPDATE videos SET media_path=? WHERE id=?", (str(dest), ids["video_id"]))
    return {"queued": [{**ids, "title": title, "duration_s": info["duration_s"], "estimate_usd": usd(est)}],
            "already_indexed": [], "estimate_usd": usd(est), "billed": "when the video is ready"}


def _requeue(c, video_id: str) -> dict:
    now = time.time()
    job = new_id("job")
    c.execute("UPDATE videos SET status='queued', progress=0, error=NULL WHERE id=?", (video_id,))
    c.execute(
        "INSERT INTO jobs(id, video_id, account_id, state, stage, progress, created_at, updated_at)"
        " SELECT ?, id, account_id, 'queued', 'queued', 0, ?, ? FROM videos WHERE id=?",
        (job, now, now, video_id),
    )
    v = db.one("SELECT title, duration_s, estimate_micro FROM videos WHERE id=?", (video_id,))
    return {"video_id": video_id, "job_id": job, "title": v["title"], "duration_s": v["duration_s"], "estimate_usd": usd(v["estimate_micro"])}


def retry_video(account_id: str, video_id: str) -> dict:
    ledger, _ = _billing()
    v = db.one("SELECT * FROM videos WHERE id=? AND account_id=?", (video_id, account_id))
    if not v:
        raise NotFound(f"No video {video_id}")
    if v["status"] != "failed":
        raise BadRequest("Only failed videos can be retried.")
    ledger.require_affordable(account_id, estimate_index_micro(v["duration_s"]), what="This video")
    with db.tx() as c:
        return _requeue(c, video_id)


def delete_video(account_id: str, video_id: str) -> dict:
    from .engine import vectors

    v = db.one("SELECT * FROM videos WHERE id=? AND account_id=?", (video_id, account_id))
    if not v:
        raise NotFound(f"No video {video_id}")
    if v["status"] in ("downloading", "indexing"):
        raise BadRequest("This video is being indexed. Delete it when the job finishes.")
    try:
        vectors.delete_video(video_id)
    except Exception:
        pass  # Qdrant offline: the rows below still go, and a re-index overwrites points by ID
    with db.tx() as c:
        c.execute("UPDATE jobs SET state='failed', last_error='deleted' WHERE video_id=? AND state='queued'", (video_id,))
        c.execute("DELETE FROM clips WHERE video_id=?", (video_id,))
        c.execute("UPDATE live_incidents SET video_id=NULL WHERE video_id=?", (video_id,))  # the alert keeps its snapshot
        c.execute("DELETE FROM jobs WHERE video_id=?", (video_id,))
        c.execute("DELETE FROM videos WHERE id=?", (video_id,))
    if v["source_kind"] != "bench":
        for p in (settings.media_dir / f"{video_id}.mp4",):
            p.unlink(missing_ok=True)
        shutil.rmtree(settings.thumbs_dir / video_id, ignore_errors=True)
    return {"id": video_id, "deleted": True}


# ---------------------------------------------------------------- retrieve and answer


def retrieve(account_id: str, question: str, *, index_id: str | None = None, video_id: str | None = None,
             limit: int = 10, source_type: str = "retrieve", answer_id: str | None = None,
             prefer_clips: bool = False) -> dict:
    """Ranked moments plus one `retrievals` usage row."""
    from .engine import retrieve as engine_retrieve

    ledger, _ = _billing()
    question = (question or "").strip()
    if not question:
        raise BadRequest("Ask a question first.")
    limit = max(1, min(limit, 50))
    scopes = search_scopes(account_id, index_id, video_id)
    ledger.require_affordable(account_id, price("retrievals"), what="This search")
    started = time.perf_counter()
    if len(scopes) == 1:
        acct, idx = scopes[0]
        res = engine_retrieve.retrieve(acct, idx, question, limit=limit, video_id=video_id)
    else:
        res = _fan_out(scopes, question, limit, video_id)
    if prefer_clips and not index_id and not video_id and len(scopes) == 1:
        from . import workspaces

        clips = workspaces.native_scene(account_id, question, res["moments"], limit=limit)
        if clips:
            res = {**res, "moments": clips, "took_ms": int((time.perf_counter() - started) * 1000)}
    index_id = scopes[0][1] if len(scopes) == 1 else (index_id or default_index(account_id))
    with db.tx() as c:
        row = ledger.record_usage(c, account_id, "retrievals", 1, source_type=source_type,
                                  source_id=answer_id or "", note=question[:140])
    return {"moments": res["moments"], "took_ms": res.get("took_ms"), "language": res.get("language"),
            "index_id": index_id, "usage_row": row}


def client_accounts(account_id: str) -> list[dict]:
    """An agency's client Creators (each its own Stripe customer)."""
    return [dict(r) for r in db.all_("SELECT * FROM accounts WHERE parent_account_id=? ORDER BY created_at", (account_id,))]


def search_scopes(account_id: str, index_id: str | None, video_id: str | None) -> list[tuple[str, str]]:
    """(account, index) pairs a question searches. An agency searches its own index plus every client's,
    unless a video or index pins it down. The agency is billed for the search; clients aren't."""
    if video_id:
        v = db.one("SELECT account_id, index_id FROM videos WHERE id=?", (video_id,))
        if not v or not _can_read(account_id, v["account_id"]):
            raise NotFound(f"No video {video_id}")
        return [(v["account_id"], v["index_id"])]
    if index_id:
        owner = db.scalar("SELECT account_id FROM indexes WHERE id=?", (index_id,))
        if not owner or not _can_read(account_id, owner):
            raise NotFound(f"No index {index_id} on this account")
        return [(owner, index_id)]
    scopes = [(account_id, default_index(account_id))]
    for c in client_accounts(account_id):
        scopes.append((c["id"], default_index(c["id"])))
    return scopes


def _can_read(account_id: str, owner_id: str) -> bool:
    if owner_id == account_id:
        return True
    return db.scalar("SELECT 1 FROM accounts WHERE id=? AND parent_account_id=?", (owner_id, account_id)) is not None


def _fan_out(scopes: list[tuple[str, str]], question: str, limit: int, video_id: str | None) -> dict:
    """Search the agency's index and every client's in one fused ranking, so scores compare across them."""
    from .engine import retrieve as engine_retrieve

    live = [(a, i) for a, i in scopes
            if db.scalar("SELECT 1 FROM videos WHERE account_id=? AND index_id=? AND status='ready'", (a, i))]
    if not live:
        return {"moments": [], "took_ms": 0, "language": None}
    r = engine_retrieve.retrieve(live[0][0], live[0][1], question, limit=limit, video_id=video_id, scopes=live)
    names = {a: db.scalar("SELECT name FROM accounts WHERE id=?", (a,)) for a, _ in live}
    for m in r["moments"]:
        m["client"] = names.get(m.get("account_id"))
    return r


_cancels: dict[str, threading.Event] = {}
_cancels_lock = threading.Lock()


def cancel_answer(account_id: str, answer_id: str) -> bool:
    with _cancels_lock:
        ev = _cancels.get(answer_id)
    if ev is None:
        return False
    ok = db.scalar("SELECT 1 FROM answers WHERE id=? AND account_id=?", (answer_id, account_id))
    if ok:
        ev.set()
    return bool(ok)


def _answer_moments(moments: list[dict], keep: list[int] | None) -> list[dict]:
    if keep:
        wanted = set(int(n) for n in keep)
        picked = [m for m in moments if int(m["n"]) in wanted]
    else:
        top = max((float(m.get("score") or 0) for m in moments), default=0.0)
        floor = top * settings.answer_min_relative_score
        picked = [m for m in moments if float(m.get("score") or 0) >= floor] or moments[:1]
    return picked[: settings.answer_max_moments]


def ask_parent(account_id, answer_id, evidence_id=None):
    """Resolve the conversation input in the caller's account before metering it."""
    if not answer_id:
        if evidence_id:
            raise BadRequest("Choose a previous answer for this citation.")
        return None
    parent = db.one("SELECT question,analysis_json FROM answers WHERE account_id=? AND id=? AND status='done'", (account_id, answer_id))
    if not parent:
        raise NotFound("This previous answer is unavailable in the current account.")
    analysis = json.loads(parent["analysis_json"]) if parent["analysis_json"] else None
    if evidence_id and evidence_id not in (analysis or {}).get("citations", {}):
        raise NotFound("This citation is unavailable in the previous answer.")
    if analysis:
        analysis.setdefault("search_question", parent["question"])
    return analysis


def ask_events(account_id: str, *, question: str, mode: str = "answer", index_id: str | None = None,
               video_id: str | None = None, limit: int | None = None, keep: list[int] | None = None,
               from_answer: str | None = None, parent_answer_id: str | None = None,
               selected_evidence_id: str | None = None, cancel: threading.Event | None = None) -> Iterator[tuple[str, dict]]:
    """The Ask flow as a stream of (event, data) pairs.

    retrieval -> answer.delta* -> answer.done   (or answer.cancelled / answer.error)
    With `from_answer` + `keep`, it skips retrieval and re-answers from the kept clips (only the answer is billed).
    """
    ledger, _ = _billing()
    cancel = cancel or threading.Event()
    mode = "clips" if mode == "clips" else "answer"
    t0 = time.time()
    answer_id = new_id("ans")
    with _cancels_lock:
        _cancels[answer_id] = cancel
    try:
        need = (price("answers_generated") if mode == "answer" else 0) + (0 if from_answer else price("retrievals"))
        ledger.require_affordable(account_id, need, what="This question" if mode == "answer" else "This search")

        from . import agent, corpus, workspaces

        retrieval_usage = None
        analysis = None
        # An agency's Ask fans out over its clients' indexes; workspace tools belong to single accounts.
        planned = account_row(account_id)["kind"] != "agency"
        previous_turn = ask_parent(account_id, parent_answer_id, selected_evidence_id)
        scoped_rows = focus = None
        if index_id or video_id:
            allowed = {r["id"] for r in db.all_("SELECT id FROM videos WHERE account_id=? AND index_id=?", (account_id, index_id))} if index_id else {video_id}
            scoped_rows = [r for r in workspaces.evidence_rows(account_id) if r["video_id"] in allowed and (not video_id or r["video_id"] == video_id)]
        if from_answer:
            prev = db.one("SELECT * FROM answers WHERE id=? AND account_id=?", (from_answer, account_id))
            if not prev:
                raise NotFound(f"No answer {from_answer}")
            moments = json.loads(prev["moments_json"])
            question = question or prev["question"]
            previous_turn = json.loads(prev["analysis_json"]) if prev["analysis_json"] else None
            if previous_turn:
                previous_turn.setdefault("search_question", prev["question"])
                focus = {eid for n, eid in enumerate(previous_turn["citations"], 1) if keep is None or n in keep}
                scoped_rows = [r for r in workspaces.evidence_rows(account_id) if r["id"] in focus]
            else:
                planned = False
            index_id = prev["index_id"]
            took_ms = 0
        else:
            res = retrieve(account_id, question, index_id=index_id, video_id=video_id, limit=limit or (5 if mode == "answer" else 10),
                           source_type="answer", answer_id=answer_id, prefer_clips=mode == "clips")
            moments, took_ms, index_id = res["moments"], res["took_ms"], res["index_id"]
            retrieval_usage = res["usage_row"]
        try:
            if planned:
                analysis = agent.respond(account_id, question, moments, previous=previous_turn, selected=selected_evidence_id,
                                         limit=limit or 5, cancel=cancel, scoped_rows=scoped_rows, focus_ids=focus,
                                         video_id=video_id, index_id=index_id if scoped_rows is not None and not from_answer else None)
        except InterruptedError:
            yield "answer.cancelled", {"answer_id": answer_id, "text": ""}
            return
        if planned and analysis is None and not from_answer and scoped_rows is None and mode == "answer":
            # A plain answer on a workspace reads the reviewed evidence first, as clips mode does.
            moments = workspaces.native_scene(account_id, question, moments, limit=limit or 5) or moments
        if analysis:
            analysis.setdefault("search_question", question)
            if parent_answer_id and (analysis.get("context_question") or analysis.get("kind") == "action"):
                analysis["parent_answer_id"] = parent_answer_id
            moments = corpus.video_moments(analysis)
            took_ms = int((time.time() - t0) * 1000)
        used = moments if analysis else _answer_moments(moments, keep) if mode == "answer" else []
        now_acct = ledger.account_now(account_id)
        with db.tx() as c:
            c.execute(
                "INSERT INTO answers(id, account_id, index_id, question, mode, video_filter, moments_json, kept_json,"
                " status, retrieval_usage_id, retrieval_ms, created_at, model, analysis_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (answer_id, account_id, index_id, question, mode, video_id, json.dumps(moments),
                 json.dumps([m["n"] for m in used]), "clips" if mode == "clips" else "streaming",
                 retrieval_usage["id"] if retrieval_usage else None, took_ms, now_acct, "",
                 json.dumps(analysis, ensure_ascii=False) if analysis else None),
            )
        yield "retrieval", {
            "answer_id": answer_id,
            "question": question,
            "moments": moments,
            "used": [m["n"] for m in used],
            **({"analysis": analysis} if analysis else {}),
            "took_ms": took_ms,
            "usage": usage_obj(retrieval_usage, account_id) if retrieval_usage else None,
        }
        if mode == "clips":
            with db.tx() as c:
                c.execute("UPDATE answers SET total_ms=?, credit_after_micro=? WHERE id=?",
                          (int((time.time() - t0) * 1000), int(credit_remaining_micro(account_id)), answer_id))
            yield "done", {"answer_id": answer_id}
            return
        if not used and not analysis:
            with db.tx() as c:
                c.execute("UPDATE answers SET status='failed', answer_text=? WHERE id=?",
                          ("No matching clips, so there was nothing to answer from.", answer_id))
            yield "answer.error", {"answer_id": answer_id, "message": "No matching clips in this index yet, so nothing was billed for an answer."}
            return

        from .engine import answer as engine_answer

        full = ""
        done: dict | None = None
        if analysis:
            text = corpus.answer_text(analysis)
            events = ({"type": "delta", "text": text}, {"type": "done", "text": text, "citations": list(range(1, len(analysis["citations"]) + 1)),
                      "model": analysis["method"], "first_token_ms": took_ms})
        else:
            events = engine_answer.stream_answer(question, used, cancel)
        for ev in events:
            if cancel.is_set():
                break
            if ev["type"] == "delta":
                full += ev["text"]
                yield "answer.delta", {"text": ev["text"]}
            elif ev["type"] == "done":
                done = ev
            elif ev["type"] == "error":
                with db.tx() as c:
                    c.execute("UPDATE answers SET status='failed', answer_text=? WHERE id=?", (full, answer_id))
                yield "answer.error", {"answer_id": answer_id, "message": ev.get("message") or "The answer model failed. You weren't charged for an answer."}
                return
        if cancel.is_set() or done is None:
            with db.tx() as c:
                c.execute("UPDATE answers SET status='cancelled', answer_text=?, total_ms=? WHERE id=?",
                          (full, int((time.time() - t0) * 1000), answer_id))
            yield "answer.cancelled", {"answer_id": answer_id, "text": full}
            return

        text = done.get("text") or full
        with db.tx() as c:
            row = None
            if not analysis or analysis.get("kind") != "clarification":
                row = ledger.record_usage(c, account_id, "answers_generated", 1, source_type="answer",
                                          source_id=answer_id, note=question[:140])
            credit_after = int(ledger.balance(account_id)["balance_micro"])
            c.execute(
                "UPDATE answers SET status='done', answer_text=?, cited_json=?, model=?, answer_usage_id=?,"
                " first_token_ms=?, total_ms=?, credit_after_micro=? WHERE id=?",
                (text, json.dumps(done.get("citations", [])), done.get("model", ""), row["id"] if row else None,
                 done.get("first_token_ms"), int((time.time() - t0) * 1000), credit_after, answer_id),
            )
        yield "answer.done", {
            "answer_id": answer_id,
            "text": text,
            "citations": done.get("citations", []),
            "model": done.get("model"),
            "first_token_ms": done.get("first_token_ms"),
            "total_ms": int((time.time() - t0) * 1000),
            "usage": usage_obj(row, account_id) if row else None,
        }
    finally:
        with _cancels_lock:
            _cancels.pop(answer_id, None)


# ---------------------------------------------------------------- clips


def _account_day(account_id: str) -> str:
    ledger, _ = _billing()
    return datetime.fromtimestamp(ledger.account_now(account_id), tz=timezone.utc).strftime("%Y-%m-%d")


def export_clip(account_id: str, video_id: str, start_s: float, end_s: float, padding_s: float = 1.0) -> dict:
    """MP4 of a moment. A same-day repeat of the same range reuses the file and its usage ID, so it's free."""
    from .engine import media

    ledger, _ = _billing()
    v = db.one("SELECT * FROM videos WHERE id=?", (video_id,))
    if not v or not _can_read(account_id, v["account_id"]):
        raise NotFound(f"No video {video_id}")
    if db.scalar("SELECT COUNT(*) FROM workspace_sources WHERE video_id=? AND exportable=0", (video_id,), 0):
        raise BadRequest("This edition allows source review. Save its citation and edit points in the workspace.")
    if v["status"] != "ready" or not v["media_path"]:
        raise BadRequest("This video isn't ready yet.")
    start_s, end_s = round(float(start_s), 1), round(float(end_s), 1)
    if end_s <= start_s:
        raise BadRequest("end_s must be after start_s.")
    usage_id = "use_clip_" + stable_hash(account_id, video_id, start_s, end_s, _account_day(account_id))

    existing = db.one("SELECT * FROM clips WHERE usage_event_id=?", (usage_id,))
    if existing and Path(existing["path"]).exists():
        with db.tx() as c:
            c.execute("UPDATE clips SET downloads=downloads+1 WHERE id=?", (existing["id"],))
        clip = db.row_dict(db.one("SELECT * FROM clips WHERE id=?", (existing["id"],)))
        return {"clip": clip, "reused": True,
                "usage": {"meter": "clip_exports", "cost_usd": "0.00", "ledger_id": usage_id,
                          "note": "Same clip exported today, so Stripe dedupes it and it isn't billed again.",
                          "credit_remaining_usd": usd(max(0.0, credit_remaining_micro(account_id)))}}

    ledger.require_affordable(account_id, price("clip_exports"), what="This clip")
    a = max(0.0, start_s - padding_s)
    b = min(float(v["duration_s"]) or end_s + padding_s, end_s + padding_s)
    clip_id = existing["id"] if existing else new_id("clip")
    dest = settings.clips_dir / f"{clip_id}.mp4"
    size = media.export_clip(Path(v["media_path"]), a, b, dest)
    with db.tx() as c:
        row = ledger.record_usage(c, account_id, "clip_exports", 1, source_type="clip", source_id=clip_id,
                                  note=f"{v['title'][:80]} {int(start_s)}-{int(end_s)}s", usage_id=usage_id)
        if existing:
            c.execute("UPDATE clips SET path=?, size_bytes=?, downloads=downloads+1 WHERE id=?", (str(dest), size, clip_id))
        else:
            c.execute(
                "INSERT INTO clips(id, account_id, video_id, start_s, end_s, path, size_bytes, usage_event_id, downloads, created_at)"
                " VALUES(?,?,?,?,?,?,?,?,1,?)",
                (clip_id, account_id, video_id, start_s, end_s, str(dest), size, usage_id, ledger.account_now(account_id)),
            )
    clip = db.row_dict(db.one("SELECT * FROM clips WHERE id=?", (clip_id,)))
    return {"clip": clip, "reused": False, "usage": usage_obj(row, account_id)}


# ---------------------------------------------------------------- serialization for the public API


def public_video(v: dict) -> dict:
    return {
        "id": v["id"],
        "object": "video",
        "index": v["index_id"],
        "title": v["title"],
        "channel": v["channel"],
        "source_url": v["source_url"],
        "duration_s": v["duration_s"],
        "size_bytes": v["size_bytes"],
        "status": v["status"],
        "progress": round(v["progress"] or 0, 3),
        "segments": v["segments"],
        "language": v["language"],
        "error": v["error"],
        "thumbnail_url": f"/thumbs/{v['id']}/poster.jpg" if v.get("thumb_path") else None,
        "play_url": f"/media/{v['id']}.mp4" if v.get("media_path") else None,
        "estimate_usd": usd(v["estimate_micro"] or 0),
        "usage_ledger_id": v["usage_event_id"],
        "created": int(v["created_at"]),
    }


def public_job(j: dict) -> dict:
    v = db.one("SELECT status, title FROM videos WHERE id=?", (j["video_id"],))
    return {
        "id": j["id"],
        "object": "job",
        "video": j["video_id"],
        "title": v["title"] if v else None,
        "state": j["state"],
        "stage": j["stage"],
        "progress": round(j["progress"] or 0, 3),
        "video_status": v["status"] if v else None,
        "attempts": j["attempts"],
        "error": j["last_error"],
        "created": int(j["created_at"]),
        "updated": int(j["updated_at"]),
    }


def public_clip(c: dict) -> dict:
    return {
        "id": c["id"],
        "object": "clip",
        "video": c["video_id"],
        "start_s": c["start_s"],
        "end_s": c["end_s"],
        "url": f"/clips/{c['id']}.mp4",
        "size_bytes": c["size_bytes"],
        "downloads": c["downloads"],
        "ledger_id": c["usage_event_id"],
    }


def on_stage_writer(video_id: str, job_id: str) -> Callable[[str, float], None]:
    """Progress callback for the indexer: maps engine stages onto video status + job stage."""
    status_for = {"downloading": "downloading", "transcribing": "indexing", "embedding": "indexing", "writing": "indexing"}
    # Overall progress within "indexing" spans transcribing -> embedding -> writing.
    span = {"transcribing": (0.0, 0.3), "embedding": (0.3, 0.92), "writing": (0.92, 1.0)}
    last = {"t": 0.0, "key": None}

    def on_stage(stage: str, fraction: float) -> None:
        now = time.time()
        key = (stage, round(fraction, 2))
        if key == last["key"] or (now - last["t"] < 0.25 and fraction < 1.0):
            return
        last.update(t=now, key=key)
        status = status_for.get(stage, "indexing")
        if stage in span:
            a, b = span[stage]
            prog = a + (b - a) * max(0.0, min(1.0, fraction))
        else:
            prog = max(0.0, min(1.0, fraction))
        with db.tx() as c:
            c.execute("UPDATE videos SET status=?, progress=? WHERE id=?", (status, prog, video_id))
            c.execute("UPDATE jobs SET stage=?, progress=?, updated_at=? WHERE id=?", (stage, fraction, now, job_id))

    return on_stage
