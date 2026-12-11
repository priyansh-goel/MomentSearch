"""Evidence, saved decisions, and thesis screening for a single workspace."""

from __future__ import annotations

import hashlib
import json
import math
import time
from collections import Counter
from pathlib import Path

from . import actions, db
from .engine import vectors

ASSETS = Path(__file__).parent / "assets/workspaces"
PROFILES = Path(__file__).resolve().parents[2] / "web/lib/company-workspaces.json"
SOURCE_COLUMNS = (
    "title",
    "publisher",
    "url",
    "edition",
    "published",
    "reference",
    "context",
    "exportable",
    "kind",
    "duration_s",
)
EVIDENCE_SQL = """
SELECT e.id,e.entity,e.observation,e.tags,e.sequence_name,e.basis,e.start_s,e.end_s,e.page,e.source_id,pf.data AS pitch_fact_json,
       COALESCE(pt.text,'') AS page_text,s.title,s.publisher,s.url,s.edition,s.published,s.reference,s.context,s.exportable,s.video_id,
       COALESCE(NULLIF(v.duration_s,0),s.duration_s) AS duration_s, s.kind,
       e.image_path IS NOT NULL AS has_image, s.source_key,
       CASE WHEN v.media_path IS NOT NULL THEN 1 ELSE 0 END AS local_playback
FROM workspace_evidence e JOIN workspace_sources s ON e.source_id=s.id
LEFT JOIN workspace_page_text pt ON pt.evidence_id=e.id
LEFT JOIN workspace_pitch_facts pf ON pf.evidence_id=e.id
LEFT JOIN videos v ON s.video_id=v.id AND v.account_id=s.account_id
WHERE s.account_id=? AND (e.image_path IS NOT NULL OR (v.status='ready' AND v.media_path IS NOT NULL))
"""


def company(aid):
    presets = {c["preset"]: c["slug"] for c in json.loads(PROFILES.read_text())}
    for preset, account in (db.kv_get("console_presets", {}) or {}).items():
        if account == aid and preset in presets:
            return presets[preset]
    raise actions.NotFound("This account has no company workspace.")


def profile(aid):
    """The workspace's configured role, task and decision labels, or None for an ordinary account."""
    try:
        slug = company(aid)
    except actions.NotFound:
        return None
    return next((c for c in json.loads(PROFILES.read_text()) if c["slug"] == slug), None)


def episodes(aid, rows=None):
    """Full recordings that carry a chapter index, from this account's own catalog sources."""
    rows = evidence_rows(aid) if rows is None else rows
    present_sources = {r["source_id"] for r in rows}
    found = []
    for catalog in sorted(ASSETS.glob("*.json")):
        try:
            sources = json.loads(catalog.read_text())
        except ValueError:
            continue
        for s in sources if isinstance(sources, list) else []:
            if not isinstance(s, dict) or not s.get("chapters"):
                continue
            sid = stable(aid, s["id"])
            if sid not in present_sources:
                continue
            track = json.loads((ASSETS / "episodes" / s["id"] / "index.json").read_text())
            found.append({"source_id": sid, "key": s["id"], "edition": s["edition"],
                          "chapters": s["chapters"], "duration": s["duration"], "track": track})
    return found


def stable(*parts):
    return hashlib.sha256(json.dumps(parts, ensure_ascii=False).encode()).hexdigest()[
        :32
    ]


def source(aid, key, video=None, **spec):
    sid = stable(aid, key)
    values = [
        spec.get(k, 0 if k in ("exportable", "duration_s") else "")
        for k in SOURCE_COLUMNS
    ]
    db.conn().execute(
        "INSERT INTO workspace_sources(id, account_id, source_key, video_id,"
        + ",".join(SOURCE_COLUMNS)
        + ") "
        "VALUES("
        + ",".join("?" for _ in range(4 + len(values)))
        + ") ON CONFLICT(id) DO UPDATE SET "
        "video_id=excluded.video_id,"
        + ",".join(f"{k}=excluded.{k}" for k in SOURCE_COLUMNS),
        (sid, aid, key, video, *values),
    )
    return sid


def evidence(
    sid,
    entity,
    observation,
    *,
    basis,
    tags="",
    start=None,
    end=None,
    page=None,
    path=None,
    vector=None,
    evidence_id=None,
    sequence_name="",
):
    eid = evidence_id or stable(sid, entity.casefold(), start, end, page)
    db.conn().execute(
        """INSERT INTO workspace_evidence(id,source_id,entity,observation,tags,basis,start_s,end_s,page,image_path,visual_vector,sequence_name)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET entity=excluded.entity,observation=excluded.observation,tags=excluded.tags,sequence_name=excluded.sequence_name,
        basis=excluded.basis,start_s=excluded.start_s,end_s=excluded.end_s,image_path=COALESCE(excluded.image_path,image_path),visual_vector=COALESCE(excluded.visual_vector,visual_vector)""",
        (
            eid,
            sid,
            entity,
            observation,
            tags,
            basis,
            start,
            end,
            page,
            str(path) if path else None,
            vector,
            sequence_name,
        ),
    )
    return eid


CURRENT_EDITION = " AND NOT EXISTS (SELECT 1 FROM workspace_deck_revisions d WHERE d.source_id=s.id AND d.active=0)"


def evidence_rows(aid, *, include_episode_frames=True):
    scope = (
        ""
        if include_episode_frames
        else " AND e.basis NOT IN ('Episode frame','Pitch discussion','Pitch footage','Camera alert','Recording transcript')"
    )
    return [dict(r) for r in db.all_(EVIDENCE_SQL + CURRENT_EDITION + scope, (aid,))]


def present(row):
    item = dict(row)
    item.pop("tags", None)
    item.pop("page_text", None)
    item.pop("pitch_fact_json", None)
    item["thumbnail"] = (
        f"/v1/workspace/pages/{item['id']}"
        if item["has_image"]
        else vectors.thumb_url(item["video_id"], item["start_s"])
    )
    return item


def view(aid):
    slug = company(aid)
    rows = evidence_rows(aid, include_episode_frames=False)
    saved = []
    lookup = {r["id"]: r for r in rows}
    for r in db.all_(
        "SELECT * FROM workspace_outputs WHERE account_id=? ORDER BY created_at DESC,id",
        (aid,),
    ):
        if r["evidence_id"] not in lookup:
            found = db.one(EVIDENCE_SQL + " AND e.id=?", (aid, r["evidence_id"]))
            if found:
                lookup[r["evidence_id"]] = dict(found)
        if r["evidence_id"] in lookup:
            saved.append({**dict(r), "evidence": present(lookup[r["evidence_id"]])})
    theses = [
        dict(r)
        for r in db.all_(
            "SELECT id,thesis FROM workspace_theses WHERE account_id=? ORDER BY updated_at DESC",
            (aid,),
        )
    ]
    return {
        "company": slug,
        "episodes": episodes(aid, rows),
        "count": len(rows),
        "subjects": len({r["entity"].strip().casefold() for r in rows}),
        "sources": len({r["source_id"] for r in rows}),
        "examples": [
            present(r)
            for r in sorted(
                rows, key=lambda x: (x["page"] or 0, x["title"], x["start_s"] or 0)
            )
        ],
        "saved": saved,
        "briefs": [
            {
                "id": r["id"],
                "question": r["question"],
                "report": json.loads(r["report"]),
                "saved_at": r["saved_at"],
            }
            for r in db.all_(
                "SELECT id,question,report,saved_at FROM workspace_briefs WHERE account_id=? AND saved_at IS NOT NULL ORDER BY saved_at DESC",
                (aid,),
            )
        ],
        "theses": theses,
        "pending": db.scalar(
            "SELECT COUNT(*) FROM pitch_recordings p JOIN videos v ON v.id=p.video_id WHERE p.account_id=? AND p.indexed=0 AND v.status!='failed'",
            (aid,),
        ),
        "failed": [
            dict(r)
            for r in db.all_(
                "SELECT p.startup,v.id,v.error FROM pitch_recordings p JOIN videos v ON v.id=p.video_id WHERE p.account_id=? AND v.status='failed'",
                (aid,),
            )
        ],
    }


VISUAL_BASES = {"Demonstrated", "Visual observation", "Property photograph", "Frame analysis"}
# Words that phrase a search request rather than describe its subject.
COMMAND_WORDS = set(
    "a an the near next where when that those which who while over into on me show find from as at are is their with and "
    "beside by these do does both can someone where around there here it this how what visible would please footage shot".split()
)


def terms(text):
    return [w for w in vectors.tokenize(text) if w not in COMMAND_WORDS]


def ranked(aid, question, *, retrieved=None, rows=None, visual_only=False):
    """Rank evidence by lexical overlap plus the retrieval index's frame and page similarity."""
    import numpy as np
    from .engine import embed, retrieve

    rows = [r for r in (evidence_rows(aid) if rows is None else rows)
            if r["basis"] not in {"Camera alert", "Recording transcript"}]
    if visual_only:
        rows = [r for r in rows if r["basis"] in VISUAL_BASES]
    if not rows:
        return []
    query = set(terms(question))
    docs = [Counter(terms(f"{r['observation']} {r['tags']} {r['entity']}")) for r in rows]
    freq = Counter(k for d in docs for k in d)
    idf = {k: math.log1p((len(docs) - v + 0.5) / (v + 0.5)) for k, v in freq.items()}
    query_weight = sum(idf.get(k, 1) for k in query) or 1
    moments = retrieved if retrieved is not None else retrieve.retrieve(aid, None, question, limit=24)["moments"]
    by_video = {}
    for i, m in enumerate(moments):
        by_video.setdefault(m["video_id"], []).append((i, m["start_s"], m["end_s"]))
    page_vectors = db.all_(
        "SELECT e.id,e.visual_vector FROM workspace_evidence e JOIN workspace_sources s ON s.id=e.source_id WHERE s.account_id=? AND e.visual_vector IS NOT NULL",
        (aid,),
    )
    page_scores = {}
    if page_vectors:
        q = embed.embed_queries([question])[0]
        matrix = np.stack([np.frombuffer(r["visual_vector"], dtype=np.float32) for r in page_vectors])
        page_scores = dict(zip((r["id"] for r in page_vectors), (matrix @ q).tolist()))
    scores = []
    for row, doc in zip(rows, docs):
        overlap = query & doc.keys()
        lexical = sum(idf[k] * (1 + 0.1 * min(2, doc[k] - 1)) for k in overlap) / query_weight
        if row["page"] or not row["local_playback"]:
            media_score = max(0.0, page_scores.get(row["id"], 0))
        else:
            media_score = max(
                (1 / (1 + 0.16 * i) for i, a, b in by_video.get(row["video_id"], []) if a < row["end_s"] and b > row["start_s"]),
                default=0.0,
            )
        media_score = max(media_score, page_scores.get(row["id"], 0))
        score = lexical + 0.18 * media_score
        # Weak embedding neighbours alone fill unrelated searches with plausible-looking clips.
        strong_visual = page_scores.get(row["id"], 0) >= 0.55 and row["basis"] in VISUAL_BASES
        if lexical >= 0.10 and overlap or strong_visual:
            item = present(row)
            item["relevance"] = round(score, 4)
            item["reason"] = row["observation"][:360]
            scores.append((score, item))
    scores.sort(key=lambda x: (-x[0], x[1]["id"]))
    picked = []
    for score, item in scores[:60]:
        if score < max(0.13, scores[0][0] * 0.24):
            break
        # One citation per moment: overlapping ranges in the same source add nothing.
        if any(item["source_id"] == p["source_id"] and (item["page"] == p["page"] if item["page"] else
               item["start_s"] is not None and p["start_s"] is not None and abs(item["start_s"] - p["start_s"]) < 3)
               for p in picked):
            continue
        picked.append(item)
        if len(picked) == 30:
            break
    return picked


def native_scene(aid, question, retrieved, *, limit=5):
    """Clips mode on a workspace: return its reviewed ranges as playable moments."""
    from . import corpus

    if profile(aid) is None:
        return []
    hits = [h for h in ranked(aid, question, retrieved=retrieved)
            if h["local_playback"] and h["video_id"] and h["start_s"] is not None and h["page"] is None]
    if not hits or hits[0]["relevance"] < 0.36:
        return []
    picked = [h for h in hits if h["relevance"] >= hits[0]["relevance"] * 0.48][:limit]
    citations = {h["id"]: h for h in picked}
    moments = corpus.video_moments({"citations": citations})
    for m in moments:
        h = citations[m["id"]]
        m["score"] = round(h["relevance"] / hits[0]["relevance"], 4)
        m["account_id"] = aid
        m["observation"] = h["observation"] if h["basis"] in VISUAL_BASES else ""
        if m["observation"]:
            m["transcript"] = ""
    return moments

def save_brief(aid, brief_id):
    with db.tx() as c:
        result = c.execute(
            "UPDATE workspace_briefs SET saved_at=COALESCE(saved_at,?) WHERE id=? AND account_id=?",
            (time.time(), brief_id, aid),
        )
        if not result.rowcount:
            raise actions.NotFound("This review is unavailable in the current account.")
    return {"id": brief_id}


def remember_thesis(aid, question):
    db.conn().execute(
        "INSERT INTO workspace_theses(id,account_id,thesis,updated_at) VALUES(?,?,?,?) "
        "ON CONFLICT(account_id,thesis) DO UPDATE SET updated_at=excluded.updated_at",
        (stable(aid, question), aid, question, time.time()),
    )


def save(aid, eid, decision, title, rationale, thesis="", start=None, end=None):
    config = profile(aid)
    if config is None:
        raise actions.NotFound("This account has no company workspace.")
    row = db.one(EVIDENCE_SQL + " AND e.id=?", (aid, eid))
    if not row:
        raise actions.NotFound("This evidence is unavailable in the current workspace.")
    if decision not in config["decisions"]:
        raise actions.BadRequest("Choose one of this workspace's decisions: " + ", ".join(config["decisions"]) + ".")
    if row["page"] is None:
        start = row["start_s"] if start is None else start
        end = row["end_s"] if end is None else end
        if not 0 <= start < end <= row["duration_s"] + 0.01:
            raise actions.BadRequest("Choose a range inside the source recording.")
    elif start is not None or end is not None:
        raise actions.BadRequest("A slide citation uses its original page number.")
    if row["exportable"] and row["video_id"]:
        actions.export_clip(aid, row["video_id"], start, end, padding_s=0)
    oid = stable(aid, eid, decision, thesis)
    with db.tx() as c:
        # One current decision per piece of evidence: a new verdict replaces the earlier one.
        c.execute(
            "DELETE FROM workspace_outputs WHERE account_id=? AND evidence_id=? AND decision!=?",
            (aid, eid, decision),
        )
        c.execute(
            """INSERT INTO workspace_outputs(id,account_id,evidence_id,title,decision,rationale,thesis,start_s,end_s,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,rationale=excluded.rationale,
        start_s=excluded.start_s,end_s=excluded.end_s,created_at=excluded.created_at""",
            (oid, aid, eid, title or row["entity"], decision, rationale or row["observation"], thesis, start, end, time.time()),
        )
    return oid
