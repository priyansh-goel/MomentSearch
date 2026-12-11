"""Index page images and text together, and attach ready recordings to their startup."""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

import numpy as np
import pypdfium2 as pdfium

from . import actions, db, workspaces as ws
from .config import settings
from .engine import embed, vectors

# PDFium is not thread-safe, including operations on different documents.
_pdf_lock = threading.Lock()


def prepare_deck(aid, startup, path):
    """Render and embed before taking a database write lock."""
    with path.open("rb") as content:
        digest = hashlib.file_digest(content, "sha256").hexdigest()
    key = "pdf/" + startup.casefold() + "/" + digest
    sid = ws.stable(aid, key)
    folder = settings.data_dir / "workspace-pages" / sid
    folder.mkdir(parents=True, exist_ok=True)
    with _pdf_lock:
        if db.one("SELECT id FROM workspace_sources WHERE id=?", (sid,)):
            return key, []
        try:
            doc = pdfium.PdfDocument(path)
        except pdfium.PdfiumError as exc:
            raise actions.BadRequest("Upload a readable, unencrypted PDF.") from exc
        pages = []
        try:
            if not 1 <= len(doc) <= 160:
                raise actions.BadRequest("Use a deck of 1 to 160 pages.")
            for i in range(len(doc)):
                page = doc[i]
                try:
                    textpage = page.get_textpage()
                    text = textpage.get_text_bounded().strip()
                    textpage.close()
                    scale = min(2, 1440 / max(page.get_size()))
                    bitmap = page.render(scale=scale)
                    image = bitmap.to_pil().convert("RGB")
                    bitmap.close()
                finally:
                    page.close()
                filename = folder / f"{i + 1}.jpg"
                image.save(filename, quality=88)
                if len(text) < 40 and shutil.which("tesseract"):
                    proc = subprocess.run(
                        ["tesseract", str(filename), "stdout", "--psm", "3"],
                        capture_output=True,
                        timeout=55,
                    )
                    text = proc.stdout.decode(errors="replace").strip() or text
                image.thumbnail((512, 512))
                frame = np.array(image)[None, ...]
                vector = (
                    embed.embed_segments([embed.SegmentMedia(frame)])[0]
                    .astype(np.float32)
                    .tobytes()
                )
                pages.append((i + 1, filename, " ".join(text.split()), vector))
        finally:
            doc.close()
    return key, pages


def store_deck(
    aid,
    startup,
    prepared,
    title,
    *,
    publisher="Founder submission",
    url="",
    edition="Submitted deck",
    date="",
    reference="",
):
    key, pages = prepared
    sid = ws.stable(aid, key)
    if db.one("SELECT id FROM workspace_sources WHERE id=?", (sid,)):
        return sid
    ws.source(
        aid,
        key,
        title=title,
        publisher=publisher,
        url=url,
        edition=edition,
        published=date,
        reference=reference,
        context="Historical public pitch" if url else "Founder submission",
        kind="deck",
    )
    for n, filename, text, vector in pages:
        eid = ws.evidence(
            sid,
            startup,
            text[:4000] or f"Slide {n} contains a graphic.",
            basis="Deck page",
            page=n,
            path=filename,
            vector=vector,
        )
        db.conn().execute(
            "INSERT OR REPLACE INTO workspace_page_text VALUES(?,?)", (eid, text)
        )
    return sid


def index_deck(aid, startup, path, title, **metadata):
    prepared = prepare_deck(aid, startup, path)
    with db.tx():
        return store_deck(aid, startup, prepared, title, **metadata)


def attach_recording(aid, startup, vid):
    if not db.one("SELECT id FROM videos WHERE account_id=? AND id=?", (aid, vid)):
        raise actions.NotFound("Choose a recording from this account.")
    with db.tx() as c:
        existing = c.execute(
            "SELECT startup FROM pitch_recordings WHERE video_id=?", (vid,)
        ).fetchone()
        if existing and existing["startup"].casefold() != startup.casefold():
            raise actions.BadRequest(
                "This recording already belongs to another submission."
            )
        c.execute(
            "INSERT OR IGNORE INTO pitch_recordings(account_id,video_id,startup) VALUES(?,?,?)",
            (aid, vid, startup),
        )


def index_catalog_recordings(aid, slug):
    """Attribute full-length speech and frames only inside the reviewed pitch boundaries."""
    sources = db.all_(
        "SELECT s.id,s.source_key,s.video_id,v.segments,v.language FROM workspace_sources s "
        "JOIN videos v ON v.id=s.video_id AND v.account_id=s.account_id "
        "WHERE s.account_id=? AND v.status='ready' AND v.segments>0",
        (aid,),
    )
    catalog = {s["id"]: s for s in json.loads((ws.ASSETS / f"{slug}.json").read_text())}
    pitch = next((c.get("pitches", False) for c in json.loads(ws.PROFILES.read_text()) if c["slug"] == slug), False)
    for row in sources:
        spec = catalog.get(row["source_key"])
        if spec is None:
            continue
        revision = ws.stable(
            row["video_id"],
            row["segments"],
            spec.get("chapters", []),
            spec.get("speech_ranges", []),
            slug,
        )
        if spec.get("speech_language") or spec.get("previous_entity"):
            revision = ws.stable(revision, row["language"], spec["entity"])
        key = "pitch-catalog-index/" + row["id"]
        if db.kv_get(key) == revision:
            continue
        segments = vectors.video_segments(row["video_id"])
        if len(segments) != row["segments"]:
            continue
        chapters = spec.get("chapters")
        with db.tx():
            for segment in segments:
                start, end = segment["start_s"], segment["end_s"]
                if spec.get("speech_ranges") and not any(
                    a <= start < end <= b for a, b in spec["speech_ranges"]
                ):
                    continue
                entity = spec["entity"]
                if chapters:
                    entity = next(
                        (name for name, a, b in chapters if a <= start < end <= b), None
                    )
                    if not entity:
                        continue
                # A manually verified scene keeps its observation when its edit points coincide.
                existing = db.one(
                    "SELECT id,basis FROM workspace_evidence WHERE source_id=? AND entity=? COLLATE NOCASE "
                    "AND start_s=? AND end_s=?",
                    (row["id"], entity, start, end),
                )
                if existing and existing["basis"] not in {
                    "Pitch discussion",
                    "Pitch footage",
                    "Recording transcript",
                }:
                    continue
                text = (segment["transcript"] or "").strip()
                if not pitch and not text:
                    continue
                ws.evidence(
                    row["id"],
                    entity,
                    text or "Recorded pitch frames with no transcribed speech.",
                    start=start,
                    end=end,
                    basis="Recording transcript"
                    if not pitch
                    else "Pitch discussion"
                    if text
                    else "Pitch footage",
                    evidence_id=existing["id"] if existing else None,
                )
            db.kv_set(key, revision)


def index_ready(aid):
    index_catalog_recordings(aid, ws.company(aid))
    rows = db.all_(
        "SELECT v.*,p.startup FROM pitch_recordings p JOIN videos v ON v.id=p.video_id AND v.account_id=p.account_id "
        "WHERE p.account_id=? AND p.indexed=0 AND v.status='ready'",
        (aid,),
    )
    for row in rows:
        segments = vectors.video_segments(row["id"])
        if not segments:
            continue
        with db.tx() as c:
            sid = ws.source(
                aid,
                "submission/" + row["id"],
                row["id"],
                title=row["title"],
                publisher=row["channel"],
                url=row["source_url"] if row["source_kind"] == "link" else "",
                edition="Pitch recording",
                context="Founder submission",
                kind="video",
            )
            for s in segments:
                ws.evidence(
                    sid,
                    row["startup"],
                    s["transcript"] or "Recorded frames without transcribed speech.",
                    start=s["start_s"],
                    end=s["end_s"],
                    basis="Founder claim" if s["transcript"] else "Recorded frames",
                )
            c.execute(
                "UPDATE pitch_recordings SET indexed=1 WHERE account_id=? AND video_id=?",
                (aid, row["id"]),
            )


def submit(aid, startup, deck, recording, video_id):
    if not (deck or recording or video_id):
        raise actions.BadRequest("Attach a pitch deck or recording.")
    if video_id and recording:
        raise actions.BadRequest("Choose one recording per submission.")
    if video_id and not db.one(
        "SELECT id FROM videos WHERE id=? AND account_id=?", (video_id, aid)
    ):
        raise actions.NotFound("Choose a recording from this account.")
    from .engine import media

    with tempfile.TemporaryDirectory(dir=settings.uploads_dir) as tmp:
        prepared = None
        if recording:
            recording_path = Path(tmp) / "pitch.mp4"
            with recording_path.open("wb") as dest:
                shutil.copyfileobj(recording.file, dest)
            try:
                media.probe_file(recording_path)
            except (RuntimeError, ValueError) as exc:
                raise actions.BadRequest("Upload a readable video recording.") from exc
            with recording_path.open("rb") as content:
                digest = hashlib.file_digest(content, "sha256").hexdigest()
            upload_key = "pitch-upload/" + ws.stable(aid, startup.casefold(), digest)
        if deck:
            path = Path(tmp) / "deck.pdf"
            with path.open("wb") as dest:
                shutil.copyfileobj(deck.file, dest)
            if path.stat().st_size > 64 * 1024 * 1024:
                raise actions.BadRequest("Choose a pitch deck smaller than 64 MB.")
            prepared = prepare_deck(aid, startup, path)
        with db.tx():
            if recording:
                video_id = db.kv_get(upload_key)
                if not video_id:
                    queued = actions.add_upload(
                        aid,
                        recording_path,
                        Path(recording.filename or "pitch.mp4").name,
                    )
                    video_id = queued["queued"][0]["video_id"]
                    db.kv_set(upload_key, video_id)
            if video_id:
                attach_recording(aid, startup, video_id)
            if deck:
                sid = store_deck(
                    aid, startup, prepared, Path(deck.filename or "Pitch deck.pdf").name
                )
                family = ws.stable(
                    aid,
                    startup.casefold(),
                    Path(deck.filename or "Pitch deck.pdf").name.casefold(),
                )
                db.conn().execute(
                    "UPDATE workspace_deck_revisions SET active=0 WHERE family=? AND source_id!=?",
                    (family, sid),
                )
                db.conn().execute(
                    "INSERT INTO workspace_deck_revisions VALUES(?,?,1) ON CONFLICT(source_id) DO UPDATE SET family=excluded.family,active=1",
                    (sid, family),
                )
    index_ready(aid)
