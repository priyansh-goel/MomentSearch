"""Question in, ranked moments out.

1. Embed the question once (EmbeddingGemma 2 query prompt) and build its BM25 terms.
2. Three searches in one Qdrant round trip: `moment` (frames + audio), `speech`
   (transcript), `bm25` (keywords), all filtered to the account / index / video.
3. Reciprocal rank fusion (k=60) on the client.
4. Merge hits from the same video that touch (gap <= 4 s) into one moment, keep at
   most 3 moments per video, return the top `limit`.
"""

from __future__ import annotations

import logging
import re
import time

from ..config import settings
from . import embed, vectors

log = logging.getLogger(__name__)

RRF_K = 60
CANDIDATES = 60          # per signal
MERGE_GAP_S = 4.0
MAX_PER_VIDEO = 3
MAX_MOMENT_S = 24.0      # three segments; longer runs split into separate moments
POOL_FACTOR = 2          # merge over the top limit x 2 fused hits
SNIPPET_CHARS = 360
SIGNALS = ("moment", "speech", "bm25")
UI_NAME = {"moment": "visual", "speech": "speech", "bm25": "keyword"}
PAYLOAD = ["video_id", "start_s", "end_s", "transcript", "title", "channel", "segment", "account_id"]


def _language(text: str) -> str | None:
    """Script-level guess, enough to tell the answer model which language to use."""
    if re.search(r"[ऀ-ॿ]", text):
        return "hi"
    if re.search(r"[A-Za-z]", text):
        return "en"
    return None


def _scope(account_id: str, index_id: str | None) -> list:
    from qdrant_client import models

    must = [models.FieldCondition(key="account_id", match=models.MatchValue(value=account_id))]
    if index_id:
        must.append(models.FieldCondition(key="index_id", match=models.MatchValue(value=index_id)))
    return must


def _filter(account_id: str, index_id: str | None, video_id: str | None,
            scopes: list[tuple[str, str | None]] | None = None):
    """One (account, index) scope, or several OR'd together (an agency searching its clients too)."""
    from qdrant_client import models

    vid = [models.FieldCondition(key="video_id", match=models.MatchValue(value=video_id))] if video_id else []
    if scopes and len(scopes) > 1:
        return models.Filter(must=vid or None, should=[models.Filter(must=_scope(a, i)) for a, i in scopes])
    return models.Filter(must=_scope(account_id, index_id) + vid)


def _fmt_t(x: float) -> str:
    return f"{round(x, 2):g}"


def _snippet(text: str) -> str:
    text = " ".join(text.split())
    if len(text) <= SNIPPET_CHARS:
        return text
    cut = text[:SNIPPET_CHARS].rsplit(" ", 1)[0]
    return cut + " ..."


def retrieve(account_id: str, index_id: str | None, question: str, limit: int = 10,
             video_id: str | None = None, scopes: list[tuple[str, str | None]] | None = None) -> dict:
    """-> {"moments": [Moment...], "took_ms": int, "language": str|None}

    `scopes` searches several (account, index) pairs in one fused ranking, so scores compare
    across them; each moment then carries its owner's `account_id`.
    """
    from qdrant_client import models

    t0 = time.perf_counter()
    question = (question or "").strip()
    limit = max(1, int(limit or settings.retrieve_default_limit))
    if not question:
        return {"moments": [], "took_ms": 0, "language": None}

    qvec = embed.embed_queries([question])[0].tolist()
    sparse = vectors.bm25_sparse(question, query=True)
    flt = _filter(account_id, index_id, video_id, scopes)
    k = max(CANDIDATES, limit * 5)
    reqs = [
        models.QueryRequest(query=qvec, using="moment", filter=flt, limit=k, with_payload=PAYLOAD),
        models.QueryRequest(query=qvec, using="speech", filter=flt, limit=k, with_payload=PAYLOAD),
    ]
    if sparse.indices:
        reqs.append(models.QueryRequest(query=sparse, using="bm25", filter=flt, limit=k, with_payload=PAYLOAD))
    vectors.ensure_collection()
    results = vectors.client().query_batch_points(settings.qdrant_collection, requests=reqs)

    # ---- RRF fusion, keeping each signal's raw score for the UI
    hits: dict[str, dict] = {}
    raw: dict[str, dict[str, float]] = {s: {} for s in SIGNALS}
    for sig, res in zip(SIGNALS, results):
        for rank, p in enumerate(res.points):
            pid = str(p.id)
            h = hits.setdefault(pid, {"id": pid, "payload": p.payload or {}, "rrf": 0.0})
            h["rrf"] += 1.0 / (RRF_K + rank + 1)
            raw[sig][pid] = float(p.score)
    n_signals = len(reqs)

    # Per-signal 0..1 for the UI: dense cosine is min-max scaled over that signal's candidates
    # (raw cosines sit in a narrow band); BM25 is divided by the best BM25 score. A segment that
    # didn't make a signal's candidate list gets 0 for it.
    norm: dict[str, dict[str, float]] = {}
    for sig in SIGNALS:
        vals = raw[sig]
        if not vals:
            norm[sig] = {}
            continue
        hi, lo = max(vals.values()), min(vals.values())
        if sig == "bm25":
            norm[sig] = {pid: (v / hi if hi > 0 else 0.0) for pid, v in vals.items()}
        else:
            span = hi - lo
            norm[sig] = {pid: ((v - lo) / span if span > 1e-9 else 1.0) for pid, v in vals.items()}
    best_rrf = n_signals / (RRF_K + 1)  # rank 1 on every signal

    # ---- merge neighbors within a video
    # Greedy, best hit first. Only strong hits (the top POOL_FACTOR x limit) may extend an
    # existing moment, when they're from the same video and within MERGE_GAP_S of it; that
    # keeps weak neighbors from chaining every moment out to the length cap. Weaker hits can
    # still open new moments, so a one-video index still fills `limit`.
    ranked = sorted(hits.values(), key=lambda h: -h["rrf"])
    pool_n = max(limit * POOL_FACTOR, 10)
    groups: list[list[dict]] = []
    opened: dict[str, int] = {}  # moments opened per video
    for i, h in enumerate(ranked):
        pl = h["payload"]
        vid, s, e = pl.get("video_id", ""), float(pl.get("start_s", 0.0)), float(pl.get("end_s", 0.0))
        joined = False
        for g in groups:
            if g[0]["payload"].get("video_id") != vid:
                continue
            g_start = min(float(x["payload"]["start_s"]) for x in g)
            g_end = max(float(x["payload"]["end_s"]) for x in g)
            if s - g_end <= MERGE_GAP_S and g_start - e <= MERGE_GAP_S:
                # Overlapping/adjacent to a moment we already have: merge if strong, else drop
                # (it would only duplicate that moment).
                if i < pool_n and max(e, g_end) - min(s, g_start) <= MAX_MOMENT_S:
                    g.append(h)
                joined = True
                break
        if not joined:
            groups.append([h])
            opened[vid] = opened.get(vid, 0) + 1
        usable = sum(min(n, MAX_PER_VIDEO) for n in opened.values())
        if i >= pool_n and usable >= limit:
            break  # enough moments to fill `limit` under the per-video cap

    moments: list[dict] = []
    per_video: dict[str, int] = {}
    for g in groups:  # already in best-hit order
        best = g[0]
        pl = best["payload"]
        vid = pl.get("video_id", "")
        if per_video.get(vid, 0) >= MAX_PER_VIDEO:
            continue
        per_video[vid] = per_video.get(vid, 0) + 1
        g.sort(key=lambda x: float(x["payload"]["start_s"]))
        start = float(g[0]["payload"]["start_s"])
        end = max(float(x["payload"]["end_s"]) for x in g)
        text = " ".join((x["payload"].get("transcript") or "") for x in g).strip()
        moments.append({
            "n": len(moments) + 1,
            "video_id": vid,
            "title": pl.get("title") or "",
            "channel": pl.get("channel") or "",
            "start_s": start,
            "end_s": end,
            "score": round(min(1.0, best["rrf"] / best_rrf), 4),
            "signals": {UI_NAME[sig]: round(max(norm[sig].get(x["id"], 0.0) for x in g), 4) for sig in SIGNALS},
            # The best-matching segment's frame, not just the first one, makes a better card.
            "thumbnail_url": vectors.thumb_url(vid, float(pl.get("start_s", start))),
            "transcript": _snippet(text),
            "play_url": f"/media/{vid}.mp4#t={_fmt_t(start)},{_fmt_t(end)}",
            "segment_ids": [x["id"] for x in g],
            "account_id": pl.get("account_id") or account_id,
        })
        if len(moments) >= limit:
            break
    took_ms = int((time.perf_counter() - t0) * 1000)
    return {"moments": moments, "took_ms": took_ms, "language": _language(question)}
