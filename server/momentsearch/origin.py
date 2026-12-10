"""Where the console is being used from, and the public Tailscale link if there is one.

The console runs on http://localhost:3100 on the Mac, and can also be shared through Tailscale
Funnel at https://<mac>.<tailnet>.ts.net, where the API sits under /api on the same origin
(see scripts/tailscale_up.sh). Links the API hands out (Checkout return pages, the Portal,
the phone camera page) must point back to whichever of those the person is using.
"""

from __future__ import annotations

import contextvars
import json
import os
import shutil
import subprocess
import time

from .config import settings

_origin: contextvars.ContextVar[str | None] = contextvars.ContextVar("console_origin", default=None)
_public: dict = {"at": 0.0, "url": None}
LOCAL_CONSOLES = ("http://localhost:3100", "http://127.0.0.1:3100", "http://localhost:3000")
API_PREFIX = "/api"  # where the API is mounted on the public origin


def public_url() -> str | None:
    """https://<mac>.<tailnet>.ts.net when Tailscale serves this Mac, else None. Cached for 30 s."""
    env = os.environ.get("MS_PUBLIC_URL", "").strip().rstrip("/")
    if env:
        return env
    now = time.time()
    if now - _public["at"] < 30:
        return _public["url"]
    url = None
    exe = shutil.which("tailscale") or "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
    try:
        out = subprocess.run([exe, "serve", "status", "--json"], capture_output=True, text=True, timeout=3)
        web = (json.loads(out.stdout or "{}") or {}).get("Web") or {}
        host = next((k.rsplit(":", 1)[0] for k in web if k.endswith(":443")), None)
        if host:
            url = f"https://{host}"
    except Exception:  # noqa: BLE001 - no Tailscale: local only
        url = None
    _public.update(at=now, url=url)
    return url


def is_public_request(headers) -> bool:
    """Traffic that came in through Tailscale Funnel (the open internet), not the Mac itself."""
    return bool(headers.get("tailscale-funnel-request")) or headers.get("x-forwarded-host", "").endswith(".ts.net")


def allowed(origin: str | None) -> bool:
    if not origin:
        return False
    origin = origin.rstrip("/")
    return origin in LOCAL_CONSOLES or origin == settings.console_url.rstrip("/") or origin == (public_url() or "")


def set_from_request(origin: str | None):
    return _origin.set(origin.rstrip("/") if allowed(origin) else None)


def console_url() -> str:
    """The console origin this request came from, or the configured one."""
    return _origin.get() or settings.console_url.rstrip("/")


def api_url_for(console: str) -> str:
    """The API base the person's browser uses: same origin under /api when public, :8000 locally."""
    if console.startswith("https://") and console == (public_url() or ""):
        return console + API_PREFIX
    return settings.public_api_url.rstrip("/")
