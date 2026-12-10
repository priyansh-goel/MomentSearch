"""Unit prices, read from Stripe Price objects (by lookup key) into `price_cache`.

`unit_price_micro()` is called inside write transactions, so it never blocks on
the network: it reads the cache and, when the cache is older than the TTL,
starts one background refresh. If Stripe is unreachable we keep the last known
price, and with no cache at all we use `meters.METER[m].default_price_micro`.
"""

from __future__ import annotations

import logging
import threading
import time
from typing import Any

from .. import db
from ..config import settings
from ..meters import METER, METER_KEYS, cents_decimal_to_micro
from .provider import get_provider

log = logging.getLogger(__name__)
_refreshing = threading.Lock()


def refresh_prices() -> None:
    """Read the 5 metered prices from Stripe and upsert them into price_cache."""
    if not settings.stripe_enabled:
        return
    prices = get_provider().get_unit_prices()
    now = time.time()
    with db.tx() as c:
        for meter, p in prices.items():
            c.execute(
                "INSERT INTO price_cache(meter, stripe_price_id, unit_amount_decimal, unit_price_micro, currency, fetched_at) "
                "VALUES(?,?,?,?,?,?) ON CONFLICT(meter) DO UPDATE SET stripe_price_id=excluded.stripe_price_id, "
                "unit_amount_decimal=excluded.unit_amount_decimal, unit_price_micro=excluded.unit_price_micro, "
                "currency=excluded.currency, fetched_at=excluded.fetched_at",
                (meter, p["price_id"], p["unit_amount_decimal"], cents_decimal_to_micro(p["unit_amount_decimal"]), p["currency"], now),
            )


def _refresh_in_background() -> None:
    if not _refreshing.acquire(blocking=False):
        return  # one refresh at a time

    def run() -> None:
        try:
            refresh_prices()
        except Exception as e:  # noqa: BLE001 - Stripe down: keep the cached price
            log.warning("price refresh failed: %s", e)
        finally:
            _refreshing.release()

    threading.Thread(target=run, name="price-refresh", daemon=True).start()


def _cached(meter: str) -> dict[str, Any] | None:
    return db.row_dict(db.one("SELECT * FROM price_cache WHERE meter=?", (meter,)))


def unit_price_micro(meter: str) -> float:
    if meter not in METER:
        raise ValueError(f"unknown meter {meter}")
    row = _cached(meter)
    if row is None or time.time() - row["fetched_at"] > settings.price_cache_ttl_s:
        _refresh_in_background()
    return float(row["unit_price_micro"]) if row else float(METER[meter].default_price_micro)


def price_table() -> dict[str, dict[str, Any]]:
    """All 5 prices for the UI and receipts: value, source (stripe|default), and age."""
    out: dict[str, dict[str, Any]] = {}
    now = time.time()
    for m in METER_KEYS:
        row = _cached(m)
        out[m] = {
            "meter": m,
            "label": METER[m].label,
            "unit": METER[m].unit,
            "unit_price_micro": float(row["unit_price_micro"]) if row else float(METER[m].default_price_micro),
            "stripe_price_id": row["stripe_price_id"] if row else None,
            "source": "stripe" if row else "default",
            "age_s": round(now - row["fetched_at"], 1) if row else None,
        }
    return out
