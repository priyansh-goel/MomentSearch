"""Speech to text with mlx-whisper (large-v3-turbo), word timestamps, auto language.

Language is detected from the first 30 s, so English, Hindi, and Hinglish all
work without configuration.
"""

from __future__ import annotations

import logging
import threading
from pathlib import Path

from typing import Callable

import numpy as np

from ..config import settings
from .hub import local_path

log = logging.getLogger(__name__)

# MLX isn't guaranteed thread-safe; one transcription at a time per process.
_lock = threading.Lock()
_warm = False

# Word timestamps add ~30% (8.4 s -> 11.1 s warm for 8 min of audio on an M5 Pro) but let us
# cut transcripts exactly on segment boundaries. Keep them on.
WORD_TIMESTAMPS = True


def _words_from_segments(segments: list[dict]) -> list[dict]:
    """Words with timings. Uses Whisper's word timestamps when present; otherwise spreads
    each segment's words over its span in proportion to their length."""
    words: list[dict] = []
    for seg in segments:
        ws = seg.get("words") or []
        if ws:
            for w in ws:
                text = (w.get("word") or "").strip()
                if text:
                    words.append({"start": float(w["start"]), "end": float(w["end"]), "text": text})
            continue
        toks = (seg.get("text") or "").split()
        if not toks:
            continue
        s, e = float(seg["start"]), float(seg["end"])
        total = sum(len(t) + 1 for t in toks)
        t = s
        for tok in toks:
            d = (e - s) * (len(tok) + 1) / total
            words.append({"start": t, "end": t + d, "text": tok})
            t += d
    return words


class _WindowHook:
    """Stands in for the `tqdm` module inside mlx_whisper.transcribe. Whisper bumps its progress bar
    once per 30 s window, which is the one spot we can pause it between GPU passes."""

    def __init__(self, real, hook: Callable[[], None]):
        self._real = real
        outer = self

        class Bar(real.tqdm):
            def update(self, n=1):
                outer.hook()
                return super().update(n)

        self.hook, self.tqdm = hook, Bar

    def __getattr__(self, name):
        return getattr(self._real, name)


def transcribe(wav: Path | np.ndarray, between_windows: Callable[[], None] | None = None, *, language: str | None = None) -> dict:
    """{language, words: [{start,end,text}], text, segments: [{start,end,text}]}

    `between_windows` runs after each 30 s window; the indexer uses it to let an answer go first."""
    import importlib

    import mlx_whisper

    global _warm
    audio = str(wav) if isinstance(wav, Path) else wav
    wt = importlib.import_module("mlx_whisper.transcribe")
    with _lock:
        real_tqdm = wt.tqdm
        if between_windows is not None:
            wt.tqdm = _WindowHook(real_tqdm, between_windows)
        try:
            r = mlx_whisper.transcribe(
                audio,
                path_or_hf_repo=local_path(settings.whisper_model),
                language=language,
                word_timestamps=WORD_TIMESTAMPS,
                # Conditioning on previous text is the usual cause of Whisper's repetition
                # loops on music or silence. Off is safer for a live demo.
                condition_on_previous_text=False,
                verbose=None,
            )
        finally:
            wt.tqdm = real_tqdm
        _warm = True
    segments = [
        {"start": float(s["start"]), "end": float(s["end"]), "text": (s.get("text") or "").strip(), "words": s.get("words")}
        for s in r.get("segments") or []
        # Drop segments Whisper itself thinks are silence.
        if not (s.get("no_speech_prob", 0) > 0.8 and s.get("avg_logprob", 0) < -1.0)
    ]
    words = _words_from_segments(segments)
    return {
        "language": r.get("language"),
        "words": words,
        "text": " ".join(w["text"] for w in words),
        "segments": [{k: v for k, v in s.items() if k != "words"} for s in segments],
    }


def warmup() -> None:
    """Load the Whisper weights by transcribing one second of silence."""
    if _warm:
        return
    try:
        transcribe(np.zeros(16_000, dtype=np.float32))
    except Exception:  # noqa: BLE001
        log.exception("whisper warmup failed")
