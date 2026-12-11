"""Index the publisher's timestamped visual preview. Unassigned frames stay outside pitch rankings."""

import json

import numpy as np
from PIL import Image
from . import db, workspaces as ws
from .config import settings
from .engine import embed


def index_episode(aid, spec):
    sid = ws.stable(aid, spec["id"])
    base = ws.ASSETS / "episodes" / spec["id"]
    tracks = json.loads((base / "index.json").read_text())
    w, h = tracks["width"], tracks["height"]
    cache = settings.data_dir / "workspace-pages" / sid
    cache.mkdir(parents=True, exist_ok=True)
    already = {
        r["start_s"]
        for r in db.all_(
            "SELECT start_s FROM workspace_evidence WHERE source_id=? AND basis='Episode frame'",
            (sid,),
        )
    }
    batch = []

    def write():
        if not batch:
            return
        matrix = embed.embed_segments(
            [
                embed.SegmentMedia(np.asarray(im)[None, ...].copy())
                for _, _, _, im, _ in batch
            ]
        )
        with db.tx():
            for (startup, sec, end, _, path), v in zip(batch, matrix):
                ws.evidence(
                    sid,
                    startup,
                    f"Publisher frame from the {startup} pitch in {spec['edition']}.",
                    basis="Episode frame",
                    start=sec,
                    end=end,
                    path=path,
                    vector=v.astype(np.float32).tobytes(),
                )
        batch.clear()

    sheet, sheet_num = None, -1
    try:
        for i, sec in enumerate(tracks["times"]):
            chapter = next((c for c in spec["chapters"] if c[1] <= sec < c[2]), None)
            if not chapter or sec in already:
                continue
            n, cell = divmod(i, tracks["per_sheet"])
            if sheet is None or sheet_num != n:
                if sheet:
                    sheet.close()
                sheet = Image.open(base / f"{n}.webp")
                sheet_num = n
            x = cell % tracks["columns"] * w
            y = cell // tracks["columns"] * h
            frame = sheet.crop((x, y, x + w, y + h)).convert("RGB")
            path = cache / f"{int(sec * 1000)}.jpg"
            frame.save(path, quality=85)
            batch.append((chapter[0], sec, min(sec + 3, chapter[2]), frame, path))
            if len(batch) >= 24:
                write()
        write()
    finally:
        if sheet:
            sheet.close()
