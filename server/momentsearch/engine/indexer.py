"""Index one video: download -> audio -> transcript -> frames -> embeddings -> Qdrant.

Stages reported through on_stage(stage, fraction):
  downloading   only when the row has a source_url and no media yet
  transcribing  Whisper (progress is time-estimated; Whisper has no callback)
  embedding     moment vectors (frames + audio), then speech vectors (transcript)
  writing       Qdrant upsert, poster, row update

Ordering: Whisper and EmbeddingGemma both run on the GPU, and running them at the
same time saved only ~5% in testing, so they run one after the other. The CPU work
(ffmpeg frame decode + thumbnails) overlaps Whisper in a background thread.

This module never touches videos.status or usage rows; the worker owns both.
"""

from __future__ import annotations

import logging
import math
import re
import shutil
import threading
import time
from pathlib import Path
from typing import Callable

import numpy as np

from .. import db
from ..config import settings
from . import embed, media, transcribe, vectors

log = logging.getLogger(__name__)

# Rough Whisper speed (x real time, warm, word timestamps) for the progress estimate only.
WHISPER_RTF = 40.0
# A tail shorter than this joins the previous segment instead of becoming a stub.
MIN_TAIL_S = 2.0


def _segments(duration: float, seg_s: float) -> list[tuple[float, float]]:
    n = max(1, int(duration // seg_s))
    if duration - n * seg_s >= MIN_TAIL_S:
        n += 1
    bounds = [(i * seg_s, min(duration, (i + 1) * seg_s)) for i in range(n)]
    s, _ = bounds[-1]
    bounds[-1] = (s, max(duration, s + 0.5))
    return bounds


_GLUE = re.compile(r"\s+(?=[-'’.,!?%:;)]|n't\b)|(?<=[-(])\s+(?=\w)")


def join_words(texts: list[str]) -> str:
    """Join Whisper word tokens without the stray spaces it leaves around hyphens and
    punctuation ("0 -60" -> "0-60", "production -ready" -> "production-ready")."""
    return _GLUE.sub("", " ".join(t.strip() for t in texts if t and t.strip())).strip()


def _words_in(words: list[dict], a: float, b: float) -> str:
    """Words whose midpoint falls in [a, b)."""
    return join_words([w["text"] for w in words if a <= (w["start"] + w["end"]) / 2 < b])


class _Ticker:
    """Reports a time-based fraction for a stage that has no progress callback."""

    def __init__(self, on_stage, stage: str, expected_s: float):
        self.on_stage, self.stage, self.expected = on_stage, stage, max(1.0, expected_s)
        self.stop = threading.Event()
        self.t0 = time.time()
        self.th = threading.Thread(target=self._run, daemon=True)

    def _run(self):
        while not self.stop.wait(0.5):
            frac = min(0.95, (time.time() - self.t0) / self.expected)
            _safe(self.on_stage, self.stage, frac)

    def __enter__(self):
        self.th.start()
        return self

    def __exit__(self, *exc):
        self.stop.set()
        self.th.join(timeout=2)


def _safe(on_stage, stage: str, frac: float) -> None:
    try:
        on_stage(stage, float(frac))
    except Exception:  # noqa: BLE001 - a progress write must never fail the job
        log.debug("on_stage failed", exc_info=True)


def _decode_frames(src: Path, out_path: Path, fps: float, size: tuple[int, int], max_frames: int,
                   result: dict) -> None:
    """Decode frames into a disk-backed array (bounded memory for long videos)."""
    try:
        w, h = size
        arr = np.lib.format.open_memmap(out_path, mode="w+", dtype=np.uint8, shape=(max_frames, h, w, 3))
        n = 0
        for f in media.iter_frames(src, fps=fps, width=w, height=h):
            if n >= max_frames:
                break
            arr[n] = f
            n += 1
        arr.flush()
        result["frames"], result["n"] = arr, n
    except BaseException as e:  # noqa: BLE001 - surfaced by the caller after join()
        result["error"] = e


def _answer_first(video_id: str) -> None:
    """Between GPU passes: if a question is being answered right now, wait for it. The answer model
    and the indexer share one GPU, and a person waiting on an answer matters more than a progress bar."""
    from .. import gpu

    waited = gpu.yield_to_answers()
    if waited > 0.5:
        log.info("indexing %s paused %.1fs for an answer", video_id, waited)


def index_video(video_id: str, on_stage: Callable[[str, float], None]) -> dict:
    """Returns {"segments","duration_s","language","size_bytes","thumb_path","timings"}."""
    t_all = time.time()
    timings: dict[str, float] = {}
    v = db.one("SELECT * FROM videos WHERE id=?", (video_id,))
    if v is None:
        raise RuntimeError(f"no video {video_id}")
    v = dict(v)
    settings.ensure_dirs()

    # ---- media: download if needed
    src = Path(v["media_path"]) if v.get("media_path") else None
    if (src is None or not src.exists()) and v.get("source_url") and "://" in v["source_url"] \
            and not v["source_url"].startswith("upload://"):
        t = time.time()
        _safe(on_stage, "downloading", 0.0)
        dest = settings.media_dir / f"{video_id}.mp4"
        info = media.download(v["source_url"], dest, lambda f: _safe(on_stage, "downloading", f))
        src = Path(info["path"])
        with db.tx() as c:
            c.execute(
                "UPDATE videos SET media_path=?, size_bytes=?, duration_s=?,"
                " title=CASE WHEN title='' THEN ? ELSE title END,"
                " channel=CASE WHEN channel='' THEN ? ELSE channel END WHERE id=?",
                (str(src), info["size_bytes"], info["duration_s"], info["title"], info["channel"], video_id),
            )
        v.update(media_path=str(src), title=v["title"] or info["title"], channel=v["channel"] or info["channel"])
        timings["download"] = time.time() - t
    if src is None or not src.exists():
        raise RuntimeError("no media file for this video")

    meta = media.probe_file(src)
    duration = float(meta["duration_s"])
    if duration <= 0:
        raise RuntimeError("invalid data: video has no duration")
    title = v.get("title") or src.stem
    seg_s = float(settings.segment_s)
    bounds = _segments(duration, seg_s)
    n_seg = len(bounds)
    fps = max(0.25, settings.frames_per_segment / seg_s)
    size = media.frame_size(meta["width"], meta["height"], settings.frame_px)

    work = settings.work_dir / video_id
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True, exist_ok=True)
    thumbs = settings.thumbs_dir / video_id
    thumbs.mkdir(parents=True, exist_ok=True)
    try:
        # ---- transcribing (frame decode runs alongside on the CPU)
        _safe(on_stage, "transcribing", 0.0)
        t = time.time()
        wav = media.extract_audio(src, work / "audio.wav") if meta["has_audio"] else None
        audio = media.load_wav(wav) if wav else None
        timings["audio"] = time.time() - t

        frames_res: dict = {}
        max_frames = int(math.ceil(bounds[-1][1] * fps)) + 2
        t_frames = time.time()
        fth = threading.Thread(
            target=_decode_frames, args=(src, work / "frames.npy", fps, size, max_frames, frames_res), daemon=True
        )
        fth.start()

        t = time.time()
        if wav is not None:
            with _Ticker(on_stage, "transcribing", duration / WHISPER_RTF):
                language = db.kv_get("speech-language/" + video_id)
                tr = transcribe.transcribe(wav, between_windows=lambda: _answer_first(video_id),
                                           **({"language": language} if language else {}))
        else:
            tr = {"language": None, "words": [], "text": "", "segments": []}
        timings["transcribe"] = time.time() - t
        _safe(on_stage, "transcribing", 1.0)
        words = tr["words"]

        fth.join()
        timings["frames"] = time.time() - t_frames  # wall time, overlapped with Whisper
        if "error" in frames_res:
            raise frames_res["error"]
        frames, n_frames = frames_res["frames"], frames_res["n"]
        if n_frames == 0:
            raise RuntimeError("invalid data: could not decode any video frames")

        # ---- segment media + thumbnails
        items: list[embed.SegmentMedia] = []
        thumb_names: list[str] = []
        for a, b in bounds:
            fa = min(int(round(a * fps)), n_frames - 1)
            fb = max(fa + 1, min(int(round(b * fps)), n_frames))
            seg_frames = np.asarray(frames[fa:fb])
            if len(seg_frames) > settings.frames_per_segment:
                pick = np.linspace(0, len(seg_frames) - 1, settings.frames_per_segment).round().astype(int)
                seg_frames = seg_frames[pick]
            seg_audio = None
            if audio is not None:
                seg_audio = audio[int(a * media.SAMPLE_RATE) : int(b * media.SAMPLE_RATE)]
            items.append(embed.SegmentMedia(frames=seg_frames, audio=seg_audio))
            name = f"{int(round(a * 1000))}.jpg"
            media.save_jpeg(seg_frames[len(seg_frames) // 2], thumbs / name)
            thumb_names.append(name)

        # ---- embedding
        t = time.time()
        _safe(on_stage, "embedding", 0.0)
        def embed_progress(f: float) -> None:
            _answer_first(video_id)
            _safe(on_stage, "embedding", 0.9 * f)

        moment = embed.embed_segments(items, on_progress=embed_progress)
        timings["embed_moment"] = time.time() - t

        t = time.time()
        own = [_words_in(words, a, b) for a, b in bounds]
        ctx = [_words_in(words, a - settings.context_s, b + settings.context_s) for a, b in bounds]
        has_speech = [i for i, x in enumerate(ctx) if x]
        speech = np.zeros((n_seg, embed.DIM), dtype=np.float32)
        if has_speech:
            _answer_first(video_id)
            speech[has_speech] = embed.embed_documents([ctx[i] for i in has_speech], [title] * len(has_speech))
        timings["embed_speech"] = time.time() - t
        _safe(on_stage, "embedding", 1.0)

        # ---- writing
        t = time.time()
        _safe(on_stage, "writing", 0.0)
        poster_path = thumbs / "poster.jpg"
        try:
            media.poster(src, poster_path, at_s=min(duration * 0.1, 30.0))
        except Exception:  # noqa: BLE001 - fall back to a segment thumbnail
            shutil.copyfile(thumbs / thumb_names[min(len(thumb_names) - 1, n_seg // 10)], poster_path)

        points = []
        for i, (a, b) in enumerate(bounds):
            p = {
                "id": vectors.point_id(video_id, i),
                "moment": moment[i],
                "bm25": vectors.bm25_sparse(own[i]),
                "payload": {
                    "account_id": v["account_id"],
                    "index_id": v["index_id"],
                    "video_id": video_id,
                    "segment": i,
                    "start_s": round(a, 3),
                    "end_s": round(b, 3),
                    "transcript": own[i],
                    "title": title,
                    "channel": v.get("channel") or "",
                    "thumb_path": str(thumbs / thumb_names[i]),
                    "language": tr.get("language"),
                },
            }
            if ctx[i]:
                p["speech"] = speech[i]
            points.append(p)
        # Drop old points first so a re-index with fewer segments leaves no strays.
        vectors.delete_video(video_id)
        vectors.upsert_segments(points, on_progress=lambda f: _safe(on_stage, "writing", 0.1 + 0.85 * f))

        with db.tx() as c:
            c.execute(
                "UPDATE videos SET media_path=?, size_bytes=?, duration_s=?, thumb_path=?, language=?, segments=?"
                " WHERE id=?",
                (str(src), meta["size_bytes"], duration, str(poster_path), tr.get("language"), n_seg, video_id),
            )
        timings["write"] = time.time() - t
        _safe(on_stage, "writing", 1.0)
    finally:
        shutil.rmtree(work, ignore_errors=True)
        from .. import gpu

        gpu.release_caches()  # hand Whisper's and EmbeddingGemma's GPU memory back, even if the job failed

    timings["total"] = time.time() - t_all
    log.info("indexed %s: %d segments, %.0fs of video in %.1fs (%s)", video_id, n_seg, duration, timings["total"],
             ", ".join(f"{k} {v:.1f}s" for k, v in timings.items()))
    return {
        "segments": n_seg,
        "duration_s": duration,
        "language": tr.get("language"),
        "size_bytes": meta["size_bytes"],
        "thumb_path": str(poster_path),
        "timings": timings,
    }

