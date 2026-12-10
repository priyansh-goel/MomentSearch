"""Stream a video file into a live camera session, as if it were a camera. For tests and a stage backup.

    uv run python scripts/live_feed.py --preset business --video ../data/media/clip.mp4           # start a session and feed it
    uv run python scripts/live_feed.py --session live_... --key <publish token> --video clip.mp4  # feed an existing session
    uv run python scripts/live_feed.py ... --start 95 --seconds 70 --stop                        # a slice, then stop the session

The video loops until --seconds runs out (default: forever). Frames go out at the session's fps.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path

import cv2
import httpx
import websockets

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from momentsearch import db  # noqa: E402
from momentsearch.api.deps import console_token  # noqa: E402


async def feed(api: str, session_id: str, key: str, video: str, start: float, seconds: float | None, fps_default: int) -> None:
    ws_url = api.replace("http", "ws", 1) + f"/v1/live/sessions/{session_id}/publish?k={key}"
    cap = cv2.VideoCapture(video)
    if not cap.isOpened():
        raise SystemExit(f"Can't open {video}")
    src_fps = cap.get(cv2.CAP_PROP_FPS) or 30
    cap.set(cv2.CAP_PROP_POS_MSEC, start * 1000)
    async with websockets.connect(ws_url, max_size=None) as ws:
        hello = json.loads(await ws.recv())
        fps = int(hello.get("fps") or fps_default)
        print(f"feeding {Path(video).name} into {session_id} at {fps} fps")

        async def read_msgs():
            async for m in ws:
                try:
                    msg = json.loads(m)
                except Exception:  # noqa: BLE001
                    continue
                if msg.get("type") == "alert":
                    inc = msg["incident"]
                    print(f"  ALERT {inc['title']}: {inc['detail']}")
                elif msg.get("type") in ("stopped", "cutoff"):
                    print(f"  session {msg['type']}")
                    return

        reader = asyncio.create_task(read_msgs())
        t0 = time.time()
        step = max(1, round(src_fps / fps))
        n = 0
        while not reader.done():
            if seconds is not None and time.time() - t0 >= seconds:
                break
            ok = True
            for _ in range(step):
                ok = cap.grab()
                if not ok:
                    break
            if not ok:
                cap.set(cv2.CAP_PROP_POS_MSEC, start * 1000)
                continue
            ok, frame = cap.retrieve()
            if not ok:
                continue
            h, w = frame.shape[:2]
            if w > 640:
                frame = cv2.resize(frame, (640, round(h * 640 / w)))
            ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 72])
            await ws.send(buf.tobytes())
            n += 1
            await asyncio.sleep(max(0.0, t0 + n / fps - time.time()))
        reader.cancel()
    print(f"sent {n} frames in {time.time() - t0:.0f}s")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", default="http://127.0.0.1:8000")
    ap.add_argument("--preset", help="start a new session on this staged account (demo, business, ...)")
    ap.add_argument("--account", help="or on this account id")
    ap.add_argument("--session", help="feed an existing session (with --key)")
    ap.add_argument("--key", help="the session's publish token")
    ap.add_argument("--name", default=None, help='default: the next free "Camera N"')
    ap.add_argument("--video", required=True)
    ap.add_argument("--start", type=float, default=0.0, help="seconds into the video")
    ap.add_argument("--seconds", type=float, help="stop feeding after this long")
    ap.add_argument("--stop", action="store_true", help="stop the session at the end (bills the last part-minute)")
    ap.add_argument("--fps", type=int, default=8)
    args = ap.parse_args()

    db.init()
    session_id, key, token = args.session, args.key, None
    account = args.account or ((db.kv_get("console_presets", {}) or {}).get(args.preset) if args.preset else None)
    if not session_id:
        if not account:
            raise SystemExit("Pass --preset or --account to start a session, or --session and --key to feed one.")
        token = console_token(account)
        r = httpx.post(f"{args.api}/v1/live/sessions", json={"name": args.name, "source": "browser"} if args.name else {"source": "browser"},
                       headers={"Authorization": f"Bearer {token}"}, timeout=30)
        if r.status_code != 200:
            raise SystemExit(f"start failed: HTTP {r.status_code} {r.text[:300]}")
        s = r.json()
        session_id = s["id"]
        key = s["publish_ws"].split("k=", 1)[1]
        print(f"started {session_id} on {account}")
    try:
        asyncio.run(feed(args.api, session_id, key, args.video, args.start, args.seconds, args.fps))
    except KeyboardInterrupt:
        pass
    if args.stop:
        token = token or (console_token(account) if account else None)
        if token:
            r = httpx.post(f"{args.api}/v1/live/sessions/{session_id}/stop", headers={"Authorization": f"Bearer {token}"}, timeout=30)
            out = r.json()
            print(f"stopped: watched {out.get('active_s')}s, billed {out.get('billed_minutes')} min, {out.get('cost_usd', '')}")


if __name__ == "__main__":
    main()
