"""Sample feeds: a recorded clip played into a live session as if a phone were streaming it.

For the stage, when fewer people scan the code than hoped. A sample feed is a normal camera in every other
way: same rules, alerts, clips, and per-minute billing. It plays until someone removes it, or until nobody
has had the Live page open for UNWATCHED_STOP_S (the public link is shared, so a reviewer who closes the
tab mustn't leave cameras burning credit and CPU all night). Phone feeds never stop on their own.

The clips live in assets/sample_cameras (free stock footage, see CREDITS.md there), already cut to 640 px
at 8 fps. Each is decoded once and kept in memory as JPEGs, so playing one costs almost nothing.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections import Counter
from pathlib import Path

from . import live
from .config import settings

log = logging.getLogger(__name__)

SAMPLE_DIR = Path(__file__).parent / "assets" / "sample_cameras"
UNWATCHED_STOP_S = 120.0

_frames: dict[str, list[bytes]] = {}
_playing: dict[str, str] = {}  # session id -> the clip it's playing


def clips() -> list[Path]:
    return sorted(SAMPLE_DIR.glob("*.mp4"))


def pick(account_id: str) -> Path | None:
    """The clip this account is playing least, in name order, so the first few clicks each show something new."""
    every = clips()
    if not every:
        return None
    used = Counter(_playing.get(s.id) for s in live.live_for(account_id))
    return min(every, key=lambda p: (used[str(p)], every.index(p)))


def _load(path: Path) -> list[bytes]:
    import cv2

    key = str(path)
    if key not in _frames:
        cap = cv2.VideoCapture(key)
        out: list[bytes] = []
        while True:
            ok, img = cap.read()
            if not ok:
                break
            h, w = img.shape[:2]
            if max(h, w) > 640:
                s = 640 / max(h, w)
                img = cv2.resize(img, (round(w * s), round(h * s)))
            ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 72])
            if ok:
                out.append(buf.tobytes())
        cap.release()
        _frames[key] = out
    return _frames[key]


def start(s: live.Session, clip: Path) -> None:
    """Called on the event loop right after live.create()."""
    _playing[s.id] = str(clip)
    s.tasks.append(asyncio.get_running_loop().create_task(_play(s, clip), name=f"live-sample-{s.id}"))


async def _play(s: live.Session, clip: Path) -> None:
    try:
        frames = await asyncio.to_thread(_load, clip)
        if not frames:
            log.warning("sample clip %s has no frames", clip.name)
            return
        gap = 1.0 / max(1.0, settings.live_fps)
        t0, n = time.monotonic(), 0
        watched = t0
        while s.status == "live":
            now = time.monotonic()
            if s.viewers:
                watched = now
            elif now - watched > UNWATCHED_STOP_S:
                log.info("sample feed %s stopped: nobody watching for %.0f s", s.id, UNWATCHED_STOP_S)
                await s.stop("unwatched")
                break
            s.push_frame(frames[n % len(frames)])
            n += 1
            await asyncio.sleep(max(0.0, t0 + n * gap - time.monotonic()))
    finally:
        _playing.pop(s.id, None)
