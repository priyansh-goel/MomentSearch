"""Alert clips: a few seconds of camera video around each Live alert, saved into the Library.

A clip runs from PRE_S before the first alert until POST_S after the last one clears (MAX_S at most).
Alerts that overlap on one camera share a clip. Each clip becomes an ordinary video (source_kind
'live', channel = the camera's name), so the worker indexes it like an upload: it's billed as indexing
minutes when it's ready, counts toward storage, and Ask can find it ("when did someone use a phone?").
"""

from __future__ import annotations

import logging
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from . import db
from .config import settings
from .ids import new_id

log = logging.getLogger(__name__)

PRE_S = 4.0     # video kept from before the alert opened
POST_S = 1.5    # video kept after the last alert in the clip clears
MAX_S = 20.0    # a clip never runs longer than this
KEEP_S = PRE_S + 1.0  # how much recent video each camera holds in memory for the pre-roll


def encode(frames: list[tuple[float, bytes]], dest: Path) -> dict[str, float]:
    """JPEG frames with their arrival times -> an H.264 MP4 that browsers play. Frames are resized to
    the first one's size, so a phone flipping cameras mid-clip doesn't break it."""
    from .engine.media import FFMPEG

    first = next((cv2.imdecode(np.frombuffer(j, np.uint8), cv2.IMREAD_COLOR) for _, j in frames), None)
    if first is None:
        raise RuntimeError("no frames")
    h, w = first.shape[:2]
    w, h = w - w % 2, h - h % 2
    span = frames[-1][0] - frames[0][0]
    fps = max(2.0, min(15.0, (len(frames) - 1) / span)) if span > 0 else 8.0
    cmd = [FFMPEG, "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{w}x{h}", "-r", f"{fps:.3f}",
           "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(dest)]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    assert p.stdin is not None
    try:
        for _, jpeg in frames:
            img = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
            if img is None:
                continue
            if img.shape[1] != w or img.shape[0] != h:
                img = cv2.resize(img, (w, h))
            p.stdin.write(img.tobytes())
    finally:
        p.stdin.close()
    err = p.stderr.read() if p.stderr else b""
    if p.wait(timeout=60) != 0 or not dest.exists():
        raise RuntimeError(f"ffmpeg failed: {err[-300:]!r}")
    return {"duration_s": round(len(frames) / fps, 2), "size_bytes": dest.stat().st_size, "fps": fps}


def _title(incidents: list[dict[str, Any]], started_at: float) -> str:
    titles = list(dict.fromkeys(i["title"] for i in incidents))
    what = titles[0] if len(titles) == 1 else ", ".join(titles[:-1]) + " and " + titles[-1]
    return f"{what} at {time.strftime('%-I:%M:%S %p', time.localtime(started_at))}"


def save(account_id: str, session_id: str, camera: str, incidents: list[dict[str, Any]],
         frames: list[tuple[float, bytes]]) -> str | None:
    """Encode the clip and add it to the account's Library, queued for indexing. Returns the video id."""
    from . import actions

    if len(frames) < 4:
        return None
    settings.ensure_dirs()
    tmp = settings.work_dir / f"{new_id('clip')}.mp4"
    info = encode(frames, tmp)
    index_id = actions.default_index(account_id)
    with db.tx() as c:
        ids = actions._insert_video(
            c, account_id=account_id, index_id=index_id, source_url=f"live://{session_id}", source_kind="live",
            external_id=None, title=_title(incidents, frames[0][0]), channel=camera, duration_s=info["duration_s"],
            media_path=None, size_bytes=int(info["size_bytes"]), estimate_micro=actions.estimate_index_micro(info["duration_s"]),
        )
        dest = settings.media_dir / f"{ids['video_id']}.mp4"
        shutil.move(str(tmp), dest)
        c.execute("UPDATE videos SET media_path=? WHERE id=?", (str(dest), ids["video_id"]))
        c.executemany("UPDATE live_incidents SET video_id=? WHERE id=?", [(ids["video_id"], i["id"]) for i in incidents])
    log.info("live %s: saved a %.1f s clip as %s (%s)", session_id, info["duration_s"], ids["video_id"], camera)
    return ids["video_id"]
