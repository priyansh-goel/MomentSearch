"""Reuse an already-indexed copy of the same video instead of embedding it again.

When two accounts add the same YouTube video (say an agency and its client), the
second index is a copy of the first one's segments with the tenant fields
rewritten. The customer still gets (and pays for) indexed minutes in their own
index; we just skip the GPU work. Media is hard-linked, so disk isn't doubled.
"""

from __future__ import annotations

import logging
import os
import shutil
from pathlib import Path

from . import db
from .config import settings

log = logging.getLogger(__name__)


def find_source(video: dict) -> dict | None:
    """Another ready video with the same external ID whose files are still on disk."""
    if not video.get("external_id") or os.environ.get("MS_REUSE_INDEX", "1") != "1":
        return None
    for r in db.all_(
        "SELECT * FROM videos WHERE external_id=? AND status='ready' AND id!=? AND segments>0 ORDER BY ready_at",
        (video["external_id"], video["id"]),
    ):
        if r["media_path"] and Path(r["media_path"]).exists() and (settings.thumbs_dir / r["id"]).exists():
            return dict(r)
    return None


def clone_index(src: dict, dst: dict, on_stage) -> dict:
    """Copy src's Qdrant points, thumbnails, and media to dst. Returns the same shape as indexer.index_video."""
    from qdrant_client import models

    from .engine import vectors

    vectors.ensure_collection()
    c = vectors.client()
    on_stage("downloading", 0.5)
    media_dst = settings.media_dir / f"{dst['id']}.mp4"
    if not media_dst.exists():
        try:
            os.link(src["media_path"], media_dst)
        except OSError:
            shutil.copy2(src["media_path"], media_dst)
    thumbs_src, thumbs_dst = settings.thumbs_dir / src["id"], settings.thumbs_dir / dst["id"]
    if not thumbs_dst.exists():
        shutil.copytree(thumbs_src, thumbs_dst)
    on_stage("embedding", 0.2)

    points, offset = [], None
    flt = models.Filter(must=[models.FieldCondition(key="video_id", match=models.MatchValue(value=src["id"]))])
    while True:
        batch, offset = c.scroll(settings.qdrant_collection, scroll_filter=flt, limit=256, offset=offset,
                                 with_payload=True, with_vectors=True)
        points.extend(batch)
        if offset is None:
            break
    points.sort(key=lambda p: float((p.payload or {}).get("start_s", 0)))
    out = []
    for i, p in enumerate(points):
        payload = dict(p.payload or {})
        for k, v in list(payload.items()):
            if isinstance(v, str) and src["id"] in v:
                payload[k] = v.replace(src["id"], dst["id"])
        payload.update(account_id=dst["account_id"], index_id=dst["index_id"], video_id=dst["id"])
        out.append(models.PointStruct(id=vectors.point_id(dst["id"], i), vector=p.vector, payload=payload))
    on_stage("writing", 0.5)
    for s in range(0, len(out), 128):
        c.upsert(settings.qdrant_collection, points=out[s : s + 128], wait=True)
    on_stage("writing", 1.0)

    with db.tx() as cx:
        cx.execute(
            "UPDATE videos SET media_path=?, thumb_path=?, size_bytes=?, title=CASE WHEN title='' THEN ? ELSE title END,"
            " channel=CASE WHEN channel='' THEN ? ELSE channel END, language=? WHERE id=?",
            (str(media_dst), str(thumbs_dst / "poster.jpg"), src["size_bytes"], src["title"], src["channel"], src["language"], dst["id"]),
        )
    log.info("reused index of %s for %s (%d segments)", src["id"], dst["id"], len(out))
    return {"segments": len(out), "duration_s": src["duration_s"], "language": src["language"],
            "size_bytes": src["size_bytes"], "thumb_path": str(thumbs_dst / "poster.jpg"), "reused_from": src["id"]}
