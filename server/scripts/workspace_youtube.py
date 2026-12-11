"""Resumable downloads of the exact catalogued YouTube editions for internal review."""

from pathlib import Path
import time

import yt_dlp

from momentsearch.engine import media


def fetch_recording(key: str, directory: Path) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{key}.mp4"
    if path.is_file():
        media.probe_file(path)
        return path
    # A combined MP4 avoids hundreds of separate segment requests on long episodes.
    formats = (
        "b[protocol=https][ext=mp4][vcodec^=avc1][height<=720]/"
        "bv[protocol=https][ext=mp4][vcodec^=avc1][height<=480]+ba[protocol=https][ext=m4a]/"
        "bv[ext=mp4][height<=480]+ba[ext=m4a]/b[ext=mp4]"
    )
    options = media._ydl_opts(
        format=formats,
        outtmpl=str(directory / "%(id)s.%(ext)s"),
        merge_output_format="mp4",
        noplaylist=True,
        continuedl=True,
        concurrent_fragment_downloads=2,
        overwrites=False,
    )
    with yt_dlp.YoutubeDL(options) as downloader:
        info = downloader.extract_info(
            f"https://www.youtube.com/watch?v={key}", download=True
        )
    if not info or info.get("id") != key or not path.is_file():
        raise RuntimeError(f"The requested edition {key} was not downloaded.")
    media.probe_file(path)
    return path


def fetch_with_backoff(key, directory, attempts=4):
    for attempt in range(attempts):
        try:
            return fetch_recording(key, directory)
        except yt_dlp.utils.DownloadError as exc:
            text = str(exc).lower()
            if attempt + 1 == attempts or not any(
                t in text
                for t in (
                    "429",
                    "too many requests",
                    "not a bot",
                    "temporarily unavailable",
                )
            ):
                raise
            delay = 90 * (2**attempt)
            print(f"{key}: publisher rate limit. Retrying in {delay}s.", flush=True)
            time.sleep(delay)
