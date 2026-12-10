"""Stripe-style prefixed IDs. ULIDs sort by creation time, which keeps lists stable."""

from __future__ import annotations

import hashlib
import os
import secrets
import time

_CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def ulid(ts: float | None = None) -> str:
    ms = int((ts if ts is not None else time.time()) * 1000)
    rand = int.from_bytes(os.urandom(10), "big")
    value = (ms << 80) | rand
    out = []
    for _ in range(26):
        out.append(_CROCKFORD[value & 31])
        value >>= 5
    return "".join(reversed(out))


def new_id(prefix: str) -> str:
    return f"{prefix}_{ulid()}"


def short_id(prefix: str, n: int = 14) -> str:
    alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
    return f"{prefix}_" + "".join(secrets.choice(alphabet) for _ in range(n))


def stable_hash(*parts: object, n: int = 20) -> str:
    h = hashlib.sha256("|".join(str(p) for p in parts).encode()).hexdigest()
    return h[:n]


def new_api_key() -> str:
    return "ms_test_" + secrets.token_urlsafe(24).replace("-", "a").replace("_", "b")


def hash_key(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()
