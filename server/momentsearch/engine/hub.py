"""Resolve model repos to local snapshot folders, offline first.

Every loader (transformers, mlx-whisper, mlx-vlm) otherwise pings huggingface.co
on load. On venue Wi-Fi that's a hang or a failure; with the cache already
filled, we never need the network.
"""

from __future__ import annotations

import functools
import logging
from pathlib import Path

log = logging.getLogger(__name__)


@functools.lru_cache(maxsize=None)
def local_path(repo: str) -> str:
    if Path(repo).expanduser().exists():
        return str(Path(repo).expanduser())
    from huggingface_hub import snapshot_download

    try:
        return snapshot_download(repo, local_files_only=True)
    except Exception:  # noqa: BLE001 - not cached yet: fetch it once
        log.info("model %s not in the local cache; downloading", repo)
        return snapshot_download(repo)
