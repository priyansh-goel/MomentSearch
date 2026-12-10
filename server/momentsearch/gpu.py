"""Answers go first on the shared GPU.

The API (answer model) and the worker (Whisper + embeddings) run in separate processes on one
Apple GPU. When a video indexes while someone asks a question, both fight for it and the answer's
first words slow from ~3 s to 6-9 s. So the API marks "answering" with a small file while it
generates, and the worker waits between embedding batches until it's gone. Indexing loses a few
seconds; the person waiting on an answer doesn't.
"""

from __future__ import annotations

import contextlib
import logging
import os
import time
from pathlib import Path

from .config import settings

log = logging.getLogger(__name__)

STALE_S = 120.0  # a mark older than this is left over from a crashed API; ignore it
MAX_WAIT_S = 45.0  # never hold indexing longer than this for one batch


def _mark() -> Path:
    return Path(settings.data_dir) / "run" / "answering"


@contextlib.contextmanager
def answering():
    """API side: hold the mark for the length of one generation."""
    p = _mark()
    try:
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(str(os.getpid()))
    except OSError:
        log.debug("couldn't write the answering mark", exc_info=True)
    try:
        yield
    finally:
        with contextlib.suppress(OSError):
            p.unlink()


def clear() -> None:
    """API startup: drop a mark left by a previous run."""
    with contextlib.suppress(OSError):
        _mark().unlink()


def busy() -> bool:
    try:
        return time.time() - _mark().stat().st_mtime < STALE_S
    except OSError:
        return False


def release_caches() -> None:
    """Hand cached GPU memory back. PyTorch's MPS allocator (EmbeddingGemma) and MLX (Whisper) both keep
    freed buffers cached; after a job that's gigabytes the answer model then has to fight for."""
    import sys

    try:
        if "torch" in sys.modules:
            import torch

            if torch.backends.mps.is_available():
                torch.mps.synchronize()
                torch.mps.empty_cache()
        if "mlx.core" in sys.modules:
            import mlx.core as mx

            mx.clear_cache()
    except Exception:  # noqa: BLE001 - best effort
        log.debug("couldn't release GPU caches", exc_info=True)


def yield_to_answers() -> float:
    """Worker side: wait while an answer is being generated. Returns seconds waited."""
    if not busy():
        return 0.0
    t0 = time.time()
    release_caches()
    while busy() and time.time() - t0 < MAX_WAIT_S:
        time.sleep(0.1)
    return time.time() - t0
