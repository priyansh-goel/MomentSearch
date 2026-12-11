"""Register inspectable source ranges, embed the corresponding frames, and seed real reviews."""

from __future__ import annotations

import json
import shutil
from pathlib import Path
import numpy as np
from PIL import Image

from . import db, workspaces as ws
from .config import settings
from .engine import embed, media

PROFILES = Path(__file__).resolve().parents[2] / "web/lib/company-workspaces.json"


def seed_sources(slug, aid, *, cached_only=False):
    from scripts.workspace_documents import document_sources

    items = json.loads((ws.ASSETS / f"{slug}.json").read_text())
    profile = next(c for c in json.loads(PROFILES.read_text()) if c["slug"] == slug)
    for s in [*items, *document_sources(slug, cached_only=cached_only)]:
        key = s["id"]
        video = db.one(
            "SELECT id,duration_s,status,media_path,thumb_path FROM videos WHERE account_id=? AND (external_id=? OR source_url=?) ORDER BY created_at LIMIT 1",
            (aid, key, "upload://" + key),
        )
        kind = s.get("kind", "video")
        sid = ws.stable(aid, key)
        prepared = []
        for m in s.get("moments", []):
            at = m["at"]
            file = (
                Path(m["page_image"])
                if m.get("page_image")
                else ws.ASSETS / "stills" / key / f"{at}.jpg"
            )
            if video and video["media_path"] and Path(video["media_path"]).is_file():
                file = settings.data_dir / "workspace-pages" / sid / f"anchor-{at}.jpg"
                if not file.is_file():
                    media.poster(Path(video["media_path"]), file, at)
            first, last = m.get("original_range", m.get("range", (None, None)))
            eid = ws.stable(
                sid,
                m.get("original_entity", m.get("entity", s["entity"])).casefold(),
                first,
                last,
                m.get("page"),
            )
            vector = None
            if file.is_file() and not db.scalar(
                "SELECT visual_vector IS NOT NULL AND image_path=? FROM workspace_evidence WHERE id=?",
                (str(file), eid),
            ):
                with Image.open(file) as image:
                    image.thumbnail((512, 512))
                    frame = np.array(image.convert("RGB"))[None, ...]
                vector = (
                    embed.embed_segments([embed.SegmentMedia(frame)])[0]
                    .astype(np.float32)
                    .tobytes()
                )
            if file.is_file() or (video and video["status"] == "ready"):
                prepared.append((eid, m, file if file.is_file() else None, vector))
        if video and not video["thumb_path"] and prepared and prepared[0][2]:
            poster = settings.thumbs_dir / video["id"] / "poster.jpg"
            poster.parent.mkdir(parents=True, exist_ok=True)
            if not poster.is_file():
                shutil.copyfile(prepared[0][2], poster)
            with db.tx() as c:
                c.execute(
                    "UPDATE videos SET thumb_path=? WHERE id=? AND (thumb_path IS NULL OR thumb_path='')",
                    (str(poster), video["id"]),
                )
        with db.tx() as c:
            ws.source(
                aid,
                key,
                video["id"] if video else None,
                title=s["title"],
                publisher=s["publisher"],
                url=s.get("url", f"https://www.youtube.com/watch?v={key}"),
                edition=s["edition"],
                published=s.get("published", ""),
                reference=s.get("reference", ""),
                context=s["context"],
                duration_s=s.get("duration", video["duration_s"] if video else 0),
                exportable=s.get("exportable", 0),
                kind=kind,
            )
            if profile.get("pitches"):
                if s.get("previous_entity") and not s.get("chapters"):
                    # Correct this edition only. Preserve evidence IDs, saved clip times
                    # and user-authored notes, including on already-indexed speech.
                    c.execute(
                        "UPDATE workspace_outputs SET title=? WHERE title=? AND account_id=? "
                        "AND evidence_id IN (SELECT id FROM workspace_evidence WHERE source_id=?)",
                        (s["entity"], s["previous_entity"], aid, sid),
                    )
                    c.execute(
                        "UPDATE workspace_evidence SET entity=? WHERE source_id=? AND entity=?",
                        (s["entity"], sid, s["previous_entity"]),
                    )
                c.execute(
                    "DELETE FROM workspace_pitch_facts WHERE evidence_id IN "
                    "(SELECT id FROM workspace_evidence WHERE source_id=?)",
                    (sid,),
                )
            for eid, m, path, vector in prepared:
                start, end = m.get("range", (None, None))
                if m.get("original_range"):
                    c.execute(
                        "UPDATE workspace_outputs SET start_s=?,end_s=? WHERE evidence_id=? AND start_s=? AND end_s=?",
                        (start, end, eid, *m["original_range"]),
                    )
                ws.evidence(
                    sid,
                    m.get("entity", s["entity"]),
                    m["observation"],
                    basis=m["basis"],
                    tags=m.get("tags", ""),
                    start=start,
                    end=end,
                    page=m.get("page"),
                    path=path,
                    vector=vector,
                    evidence_id=eid,
                    sequence_name=m.get("sequence", ""),
                )

                if m.get("page_text"):
                    c.execute(
                        "INSERT INTO workspace_page_text VALUES(?,?) ON CONFLICT(evidence_id) DO UPDATE SET text=excluded.text",
                        (eid, m["page_text"]),
                    )
                if m.get("pitch_fact"):
                    c.execute(
                        "INSERT INTO workspace_pitch_facts(evidence_id,data) VALUES(?,?)",
                        (eid, json.dumps(m["pitch_fact"], ensure_ascii=False)),
                    )

        if s.get("chapters"):
            from .episode_index import index_episode

            index_episode(aid, s)


def seed_reviews(slug, aid):
    """Give a fresh workspace one saved decision: the best evidence for its first prepared prompt."""
    config = next(c for c in json.loads(PROFILES.read_text()) if c["slug"] == slug)
    if db.one("SELECT id FROM workspace_outputs WHERE account_id=?", (aid,)):
        return
    hits = ws.ranked(aid, config["prompts"][0])
    if hits:
        row = hits[0]
        ws.save(aid, row["id"], config["decisions"][0], row["entity"], row["observation"])


def seed(slug, aid, *, cached_only=False):
    seed_sources(slug, aid, cached_only=cached_only)
    seed_reviews(slug, aid)


def seed_native_history(slug, aid):
    """Run each prepared prior prompt through the normal Ask agent so Home and Ask history show real answers."""
    from scripts.stage_demo import ask

    profile = next(c for c in json.loads(PROFILES.read_text()) if c["slug"] == slug)
    prior_ids = []
    for prompt in profile["prior"]:
        query = ("SELECT id,analysis_json FROM answers WHERE account_id=? AND question=? AND status='done' "
                 "AND answer_text!='' ORDER BY created_at,id LIMIT 1")
        existing = db.one(query, (aid, prompt))
        if not existing:
            ask(aid, prompt, "answer")
            existing = db.one(query, (aid, prompt))
        if not existing:
            raise RuntimeError(f"{slug}: the prepared prompt {prompt!r} produced no answer")
        brief = json.loads(existing["analysis_json"] or "{}").get("brief_id")
        if brief:
            ws.save_brief(aid, brief)
        prior_ids.append(existing["id"])
    with db.tx():
        db.kv_set(f"demo_prior_answers/{aid}", prior_ids)
