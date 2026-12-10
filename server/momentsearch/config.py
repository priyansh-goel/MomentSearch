"""Settings, read once from the environment (and the repo-root .env).

Everything that changes between machines lives here, so the rest of the code
imports `settings` and never touches os.environ directly.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]  # repo root (MomentSearch/)


def _load_dotenv(path: Path) -> None:
    """Minimal .env loader: KEY=VALUE lines, no export, no interpolation.

    Real environment variables win over the file, so a shell override works.
    """
    if not path.exists():
        return
    for raw in path.read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        os.environ.setdefault(key, value)


_load_dotenv(ROOT / ".env")


def _bool(name: str, default: bool) -> bool:
    v = os.environ.get(name)
    if v is None:
        return default
    return v.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    # Paths
    data_dir: Path = field(default_factory=lambda: Path(os.environ.get("MS_DATA_DIR", ROOT / "data")))

    # Services
    api_host: str = os.environ.get("MS_API_HOST", "127.0.0.1")
    api_port: int = int(os.environ.get("MS_API_PORT", "8000"))
    public_api_url: str = os.environ.get("MS_PUBLIC_API_URL", "http://localhost:8000")
    console_url: str = os.environ.get("MS_CONSOLE_URL", "http://localhost:3100")
    qdrant_url: str = os.environ.get("MS_QDRANT_URL", "http://127.0.0.1:6333")
    qdrant_collection: str = os.environ.get("MS_QDRANT_COLLECTION", "segments")

    # Stripe
    stripe_secret_key: str = os.environ.get("STRIPE_SECRET_KEY", "")
    stripe_publishable_key: str = os.environ.get("STRIPE_PUBLISHABLE_KEY", "")
    stripe_webhook_secret: str = os.environ.get("STRIPE_WEBHOOK_SECRET", "")
    # Without a public URL for webhooks, poll /v1/events instead. Same handlers, same dedupe.
    stripe_poll_events: bool = _bool("MS_STRIPE_POLL_EVENTS", True)
    stripe_flush_interval_s: float = float(os.environ.get("MS_STRIPE_FLUSH_INTERVAL_S", "2"))
    # Off switch for working fully offline (the ledger keeps queueing; flusher catches up later).
    stripe_enabled: bool = _bool("MS_STRIPE_ENABLED", True)

    # Models
    embed_model: str = os.environ.get("MS_EMBED_MODEL", "google/embeddinggemma-2")
    whisper_model: str = os.environ.get("MS_WHISPER_MODEL", "mlx-community/whisper-large-v3-turbo")
    answer_model: str = os.environ.get("MS_ANSWER_MODEL", "mlx-community/Qwen3.5-9B-4bit")
    # "mlx" runs Qwen3.5 locally; "extractive" never loads it (fast fallback, still cites clips).
    answer_backend: str = os.environ.get("MS_ANSWER_BACKEND", "mlx")

    # Indexing
    segment_s: float = float(os.environ.get("MS_SEGMENT_S", "8"))
    frames_per_segment: int = int(os.environ.get("MS_FRAMES_PER_SEGMENT", "8"))
    frame_px: int = int(os.environ.get("MS_FRAME_PX", "448"))
    context_s: float = float(os.environ.get("MS_CONTEXT_S", "4"))
    download_height: int = int(os.environ.get("MS_DOWNLOAD_HEIGHT", "720"))
    channel_default_n: int = int(os.environ.get("MS_CHANNEL_DEFAULT_N", "10"))
    channel_max_n: int = int(os.environ.get("MS_CHANNEL_MAX_N", "50"))

    # Retrieval and answers
    retrieve_default_limit: int = 10
    answer_max_moments: int = 5
    # Answer only from clips scoring at least this share of the best one, so a weak match on another
    # product can't leak into the answer. The person can tick any clip back in and re-answer.
    answer_min_relative_score: float = float(os.environ.get("MS_ANSWER_MIN_RELATIVE_SCORE", "0.8"))
    answer_frames_per_moment: int = int(os.environ.get("MS_ANSWER_FRAMES", "4"))
    answer_frame_px: int = int(os.environ.get("MS_ANSWER_FRAME_PX", "448"))
    answer_max_tokens: int = int(os.environ.get("MS_ANSWER_MAX_TOKENS", "400"))

    # Billing
    signup_credit_usd: str = "5.00"
    topup_packs_usd: tuple[int, ...] = (10, 25, 50)

    # Live camera monitoring: YOLO on frames from a browser or phone camera.
    detect_model: str = os.environ.get("MS_DETECT_MODEL", "yolo26s.pt")
    live_phone_conf: float = float(os.environ.get("MS_LIVE_PHONE_CONF", "0.4"))
    live_fps: float = float(os.environ.get("MS_LIVE_FPS", "8"))
    storage_snapshot_interval_s: int = int(os.environ.get("MS_STORAGE_SNAPSHOT_S", "3600"))
    reconcile_interval_s: int = int(os.environ.get("MS_RECONCILE_S", "30"))
    price_cache_ttl_s: int = 300

    @property
    def db_path(self) -> Path:
        return self.data_dir / "momentsearch.sqlite"

    @property
    def media_dir(self) -> Path:
        return self.data_dir / "media"

    @property
    def thumbs_dir(self) -> Path:
        return self.data_dir / "thumbs"

    @property
    def frames_dir(self) -> Path:
        return self.data_dir / "frames"

    @property
    def clips_dir(self) -> Path:
        return self.data_dir / "clips"

    @property
    def uploads_dir(self) -> Path:
        return self.data_dir / "uploads"

    @property
    def work_dir(self) -> Path:
        return self.data_dir / "work"

    @property
    def stripe_state_path(self) -> Path:
        """IDs of the one-time Stripe objects (meters, prices) written by scripts/stripe_setup.py."""
        return self.data_dir / "stripe_objects.json"

    @property
    def live_dir(self) -> Path:
        return self.data_dir / "live"

    @property
    def models_dir(self) -> Path:
        return self.data_dir / "models"

    def ensure_dirs(self) -> None:
        for d in (self.data_dir, self.media_dir, self.thumbs_dir, self.frames_dir, self.clips_dir, self.uploads_dir, self.work_dir,
                  self.live_dir):
            d.mkdir(parents=True, exist_ok=True)


settings = Settings()
