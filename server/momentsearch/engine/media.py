"""Media plumbing: yt-dlp for links, ffprobe/ffmpeg for everything else.

Nothing here loads a model. Frames come out of ffmpeg as raw RGB through a
pipe, so we never write thousands of JPEGs just to read them back.
"""

from __future__ import annotations

import json
import logging
import re
import shutil
import subprocess
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterator

import numpy as np

from ..config import settings

log = logging.getLogger(__name__)

FFMPEG = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
FFPROBE = shutil.which("ffprobe") or "/opt/homebrew/bin/ffprobe"
SAMPLE_RATE = 16_000


@dataclass
class LinkItem:
    external_id: str
    url: str
    title: str
    channel: str
    duration_s: float
    thumbnail_url: str | None


# ---------------------------------------------------------------- yt-dlp


def _normalize_link(url: str) -> str:
    """A bare YouTube channel URL (/@x, /channel/UC.., /c/x) lists tabs, not videos.
    Point it at the Videos tab so "latest N" means the latest uploads."""
    url = url.strip()
    m = re.match(r"^(https?://)?(www\.|m\.)?youtube\.com/(@[^/?#]+|channel/[^/?#]+|c/[^/?#]+|user/[^/?#]+)/?$", url)
    if m:
        return f"https://www.youtube.com/{m.group(3)}/videos"
    if url.startswith("@"):
        return f"https://www.youtube.com/{url}/videos"
    return url


def _js_runtimes() -> dict:
    """YouTube now gates many format URLs behind a JS challenge. Without a JS runtime
    yt-dlp still lists formats, but downloads can fail with HTTP 403. The solver scripts
    ship in the yt-dlp-ejs package; the runtime is whichever of deno/node/bun we can find
    (including nvm's node, which isn't on PATH for launchd/IDE-started processes)."""
    import glob
    import os

    found: dict = {}
    for name in ("deno", "node", "bun"):
        path = shutil.which(name)
        if not path and name == "node":
            cands = sorted(glob.glob(os.path.expanduser("~/.nvm/versions/node/*/bin/node")))
            path = cands[-1] if cands else None
        if path:
            found[name] = {"path": path}
    return found


def _ydl_opts(**extra) -> dict:
    opts = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "socket_timeout": 20,
        "retries": 3,
        "fragment_retries": 5,
        "logger": log,
    }
    runtimes = _js_runtimes()
    if runtimes:
        opts["js_runtimes"] = runtimes
    opts.update(extra)
    return opts


def _best_thumb(info: dict) -> str | None:
    if info.get("thumbnail"):
        return info["thumbnail"]
    thumbs = info.get("thumbnails") or []
    return thumbs[-1].get("url") if thumbs else None


def _entry_url(e: dict) -> str:
    url = e.get("webpage_url") or e.get("url") or ""
    if url and not url.startswith("http") and e.get("ie_key") == "Youtube":
        url = f"https://www.youtube.com/watch?v={url}"
    if not url and e.get("id"):
        url = f"https://www.youtube.com/watch?v={e['id']}"
    return url


_PROBE_TTL_S = 600.0
_probe_cache: dict[tuple[str, int], tuple[float, list]] = {}
_probe_lock = threading.Lock()


def probe_link(url: str, limit: int = 10) -> list[LinkItem]:
    """Metadata only, no download. Works for a video, a channel, or a playlist.

    Channels and playlists return their latest `limit` entries (flat extraction,
    so this stays fast even for big channels). Results are kept for 10 minutes, so
    adding a link right after previewing it doesn't ask YouTube again (~3 s saved).
    """
    url = _normalize_link(url)
    limit = max(1, int(limit or settings.channel_default_n))
    key = (url, limit)
    with _probe_lock:
        hit = _probe_cache.get(key)
        if hit and time.time() - hit[0] < _PROBE_TTL_S:
            return list(hit[1])
    items = _probe_link(url, limit)
    with _probe_lock:
        if len(_probe_cache) > 256:
            _probe_cache.clear()
        _probe_cache[key] = (time.time(), items)
    return list(items)


def _probe_link(url: str, limit: int) -> list[LinkItem]:
    import yt_dlp

    opts = _ydl_opts(extract_flat="in_playlist", playlistend=limit, skip_download=True)
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=False)
    if not info:
        return []

    def item(e: dict, parent: dict | None = None) -> LinkItem | None:
        if not e or not e.get("id"):
            return None
        if e.get("_type") in ("playlist",) or e.get("ie_key") in ("YoutubeTab",):
            return None  # nested tab (e.g. Shorts); skip
        parent = parent or {}
        return LinkItem(
            external_id=str(e["id"]),
            url=_entry_url(e),
            title=e.get("title") or e.get("fulltitle") or str(e["id"]),
            channel=e.get("channel") or e.get("uploader") or parent.get("channel") or parent.get("uploader") or "",
            duration_s=float(e.get("duration") or 0.0),
            thumbnail_url=_best_thumb(e),
        )

    if info.get("_type") in ("playlist", "multi_video") or info.get("entries") is not None:
        out = []
        for e in info.get("entries") or []:
            it = item(e, info)
            if it:
                out.append(it)
            if len(out) >= limit:
                break
        return out
    it = item(info)
    return [it] if it else []


def download(url: str, dest: Path, on_progress: Callable[[float], None] | None = None) -> dict:
    """Download one video as MP4 at <= settings.download_height.

    Prefers H.264 + AAC so browsers, ffmpeg seeks, and clip export are all fast;
    falls back to whatever MP4/merge yt-dlp can get.
    Returns {path,title,channel,duration_s,size_bytes,external_id}.
    """
    import yt_dlp

    dest = Path(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    h = settings.download_height
    fmt = (
        f"bv*[height<={h}][vcodec^=avc1]+ba[ext=m4a]/"
        f"b[height<={h}][vcodec^=avc1][ext=mp4]/"
        f"bv*[height<={h}][ext=mp4]+ba[ext=m4a]/"
        f"bv*[height<={h}]+ba/b[height<={h}]/b"
    )
    state = {"files": {}, "n": 1, "last": 0.0}

    def hook(d: dict) -> None:
        if on_progress is None:
            return
        info = d.get("info_dict") or {}
        state["n"] = max(state["n"], len(info.get("requested_formats") or []) or 1)
        fn = d.get("filename") or d.get("tmpfilename") or "?"
        if d.get("status") == "finished":
            state["files"][fn] = 1.0
        elif d.get("status") == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            if total:
                state["files"][fn] = min(1.0, (d.get("downloaded_bytes") or 0) / total)
        frac = min(0.99, sum(state["files"].values()) / state["n"])
        if frac > state["last"]:  # keep it monotonic across the video and audio files
            state["last"] = frac
            try:
                on_progress(frac)
            except Exception:  # noqa: BLE001 - progress must never break a download
                log.debug("progress callback failed", exc_info=True)

    opts = _ydl_opts(
        format=fmt,
        merge_output_format="mp4",
        outtmpl=str(dest.with_suffix("")) + ".%(ext)s",
        progress_hooks=[hook],
        noplaylist=True,
        overwrites=True,
        concurrent_fragment_downloads=4,
        postprocessor_args={"merger": ["-movflags", "+faststart"]},
    )
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=True)
    if info and info.get("entries"):
        info = info["entries"][0]

    # yt-dlp may pick a non-mp4 container when it falls back; normalize to dest.
    got = dest if dest.exists() else None
    if got is None:
        cands = sorted(dest.parent.glob(dest.stem + ".*"), key=lambda p: p.stat().st_size, reverse=True)
        cands = [p for p in cands if p.suffix not in (".part", ".ytdl", ".jpg", ".webp")]
        if not cands:
            raise RuntimeError("download produced no file")
        src = cands[0]
        if src.suffix.lower() == ".mp4":
            src.rename(dest)
        else:
            _run([FFMPEG, "-v", "error", "-y", "-i", str(src), "-c", "copy", "-movflags", "+faststart", str(dest)])
            src.unlink(missing_ok=True)
    if on_progress:
        on_progress(1.0)
    meta = probe_file(dest)
    return {
        "path": str(dest),
        "title": (info or {}).get("title") or dest.stem,
        "channel": (info or {}).get("channel") or (info or {}).get("uploader") or "",
        "duration_s": meta["duration_s"] or float((info or {}).get("duration") or 0),
        "size_bytes": meta["size_bytes"],
        "external_id": str((info or {}).get("id") or ""),
    }


# ---------------------------------------------------------------- ffprobe / ffmpeg


def _run(cmd: list[str], timeout: float = 600) -> subprocess.CompletedProcess:
    p = subprocess.run(cmd, capture_output=True, timeout=timeout)
    if p.returncode != 0:
        err = p.stderr.decode(errors="replace").strip().splitlines()
        raise RuntimeError(f"{Path(cmd[0]).name} failed: {' | '.join(err[-3:]) or p.returncode}")
    return p


def probe_file(path: Path) -> dict:
    """{duration_s,size_bytes,width,height,has_audio}. Raises if it isn't a video."""
    path = Path(path)
    p = _run([FFPROBE, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)], timeout=60)
    data = json.loads(p.stdout or b"{}")
    streams = data.get("streams") or []
    v = next((s for s in streams if s.get("codec_type") == "video" and s.get("disposition", {}).get("attached_pic") != 1), None)
    if v is None:
        raise RuntimeError("invalid data: no video stream")
    a = next((s for s in streams if s.get("codec_type") == "audio"), None)
    dur = float((data.get("format") or {}).get("duration") or v.get("duration") or 0.0)
    w, h = int(v.get("width") or 0), int(v.get("height") or 0)
    # Phone videos often carry a rotation tag; report display dimensions.
    rot = 0
    for sd in v.get("side_data_list") or []:
        if "rotation" in sd:
            rot = abs(int(float(sd["rotation"])))
    if rot in (90, 270):
        w, h = h, w
    return {
        "duration_s": dur,
        "size_bytes": path.stat().st_size,
        "width": w,
        "height": h,
        "has_audio": a is not None,
    }


def extract_audio(src: Path, wav: Path) -> Path:
    """16 kHz mono PCM WAV (what both Whisper and EmbeddingGemma want)."""
    wav = Path(wav)
    wav.parent.mkdir(parents=True, exist_ok=True)
    _run([FFMPEG, "-v", "error", "-y", "-i", str(src), "-vn", "-ac", "1", "-ar", str(SAMPLE_RATE),
          "-c:a", "pcm_s16le", str(wav)])
    return wav


def load_wav(wav: Path) -> np.ndarray:
    import soundfile as sf

    data, sr = sf.read(str(wav), dtype="float32", always_2d=False)
    if data.ndim > 1:
        data = data.mean(axis=1)
    if sr != SAMPLE_RATE:
        raise RuntimeError(f"expected {SAMPLE_RATE} Hz audio, got {sr}")
    return data


def frame_size(width: int, height: int, px: int) -> tuple[int, int]:
    """Scale so the longer side is `px`, both sides even."""
    if width <= 0 or height <= 0:
        return px, px * 9 // 16 // 2 * 2
    s = px / max(width, height)
    return max(2, int(round(width * s / 2)) * 2), max(2, int(round(height * s / 2)) * 2)


def iter_frames(src: Path, fps: float, width: int, height: int, start_s: float = 0.0,
                duration_s: float | None = None) -> Iterator[np.ndarray]:
    """Yield RGB frames (H, W, 3) uint8 at `fps`, scaled to exactly width x height.

    Frame i is the picture at about start_s + i / fps. Streams from an ffmpeg pipe,
    so memory stays flat no matter how long the video is.
    """
    cmd = [FFMPEG, "-v", "error", "-nostdin"]
    if start_s > 0:
        cmd += ["-ss", f"{start_s:.3f}"]
    cmd += ["-i", str(src)]
    if duration_s is not None:
        cmd += ["-t", f"{duration_s:.3f}"]
    cmd += ["-an", "-sn", "-vf", f"fps={fps},scale={width}:{height}:flags=bilinear",
            "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]
    n = width * height * 3
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=n * 4)
    try:
        assert proc.stdout is not None
        while True:
            buf = proc.stdout.read(n)
            if not buf or len(buf) < n:
                break
            yield np.frombuffer(buf, dtype=np.uint8).reshape(height, width, 3)
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.wait()


def grab_frames(src: Path, start_s: float, end_s: float, n: int, px: int,
                size: tuple[int, int] | None = None) -> list[np.ndarray]:
    """`n` evenly spaced frames from [start_s, end_s], longer side `px`. Used by answers."""
    dur = max(0.5, end_s - start_s)
    if size is None:
        meta = probe_file(src)
        size = frame_size(meta["width"], meta["height"], px)
    w, h = size
    # Sample at the centers of n equal slices: one frame per `step`, starting half a slice in.
    step = dur / max(1, n)
    frames = list(iter_frames(src, fps=1.0 / step, width=w, height=h, start_s=max(0.0, start_s + step / 2),
                              duration_s=dur - step / 2 + 0.05))
    if not frames:
        return []
    if len(frames) > n:
        idx = np.linspace(0, len(frames) - 1, n).round().astype(int)
        frames = [frames[i] for i in idx]
    return frames


def save_jpeg(frame: np.ndarray, dest: Path, quality: int = 82) -> None:
    from PIL import Image

    dest.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(frame).save(dest, "JPEG", quality=quality, optimize=False)


def poster(src: Path, dest: Path, at_s: float, px: int = 640) -> Path:
    """One nicer, larger frame for the video card."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    _run([FFMPEG, "-v", "error", "-y", "-ss", f"{max(0.0, at_s):.3f}", "-i", str(src), "-frames:v", "1",
          "-vf", f"scale='if(gt(iw,ih),{px},-2)':'if(gt(iw,ih),-2,{px})'", "-q:v", "3", str(dest)], timeout=60)
    return dest


def export_clip(src: Path, start_s: float, end_s: float, dest: Path) -> int:
    """Frame-accurate MP4 of [start_s, end_s]. Re-encodes (so the first frame is exact,
    not the previous keyframe). Padding is the caller's job. Returns the file size."""
    dest = Path(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    start_s = max(0.0, float(start_s))
    dur = max(0.1, float(end_s) - start_s)
    tmp = dest.with_suffix(".part.mp4")
    # -ss before -i seeks fast to the keyframe, then ffmpeg decodes and drops frames up to
    # start_s exactly, because we transcode (accurate_seek is on by default).
    _run([FFMPEG, "-v", "error", "-y", "-ss", f"{start_s:.3f}", "-i", str(src), "-t", f"{dur:.3f}",
          "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21",
          "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart",
          "-avoid_negative_ts", "make_zero", str(tmp)], timeout=300)
    tmp.replace(dest)
    return dest.stat().st_size
