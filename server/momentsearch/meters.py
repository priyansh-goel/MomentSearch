"""The six meters, their default prices, and money helpers.

Default prices are only used until the price cache is filled from Stripe
(prices live in Stripe, not in code). Units:
- price_micro: micro-dollars per unit
- Stripe unit_amount_decimal: cents per unit, as a decimal string
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP


@dataclass(frozen=True)
class Meter:
    key: str            # Stripe meter event_name
    label: str
    unit: str
    default_price_micro: float
    lookup_key: str     # Stripe price lookup_key, used to find prices idempotently
    product_name: str


METERS: tuple[Meter, ...] = (
    Meter("video_minutes_indexed", "Indexing", "minute", 20_000, "ms_video_minutes_indexed_v1", "MomentSearch indexing"),
    Meter("storage_gb_months", "Storage", "GB-month", 50_000, "ms_storage_gb_months_v1", "MomentSearch storage"),
    Meter("retrievals", "Retrievals", "retrieval", 2_000, "ms_retrievals_v1", "MomentSearch retrievals"),
    Meter("answers_generated", "Answers", "answer", 20_000, "ms_answers_generated_v1", "MomentSearch answers"),
    Meter("clip_exports", "Clips", "clip", 10_000, "ms_clip_exports_v1", "MomentSearch clip exports"),
    # Live camera monitoring: one row per watched minute, the last one rounded up to 0.1.
    Meter("live_minutes", "Live", "minute", 10_000, "ms_live_minutes_v1", "MomentSearch live monitoring"),
)
METER = {m.key: m for m in METERS}
METER_KEYS = tuple(m.key for m in METERS)

TOPUP_LOOKUP_KEYS = {10: "ms_topup_10_v1", 25: "ms_topup_25_v1", 50: "ms_topup_50_v1"}
SIGNUP_CREDIT_MICRO = 5_000_000


def cents_decimal_to_micro(unit_amount_decimal: str | float) -> float:
    """Stripe's unit_amount_decimal is in cents. 0.2 cents = 2000 micro-dollars."""
    return float(Decimal(str(unit_amount_decimal)) * Decimal(10_000))


def micro_to_cents_decimal(micro: float) -> str:
    d = (Decimal(str(micro)) / Decimal(10_000)).normalize()
    return format(d, "f")


def usd(micro: float, decimals: int | None = None) -> str:
    """'0.022' style string for API responses. Sub-cent amounts keep 3 decimals."""
    dollars = Decimal(str(micro)) / Decimal(1_000_000)
    if decimals is None:
        cents_exact = (dollars * 100) == (dollars * 100).to_integral_value()
        decimals = 2 if cents_exact else 3
    q = Decimal(1).scaleb(-decimals)
    return str(dollars.quantize(q, rounding=ROUND_HALF_UP))


def minutes_billed(duration_s: float) -> float:
    """Minutes rounded up to 0.1, as the PRD bills indexing."""
    return math.ceil(duration_s / 60 * 10 - 1e-9) / 10
