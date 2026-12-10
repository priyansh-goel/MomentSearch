"""One-time Stripe setup: 6 meters, 6 metered USD prices, top-up packs, portal config.

Safe to re-run. Meters are found by `event_name`, prices by `lookup_key`, and
products by a fixed product id, so a second run creates nothing new. Meters
can't be edited after creation (only renamed), so a meter whose config differs
from what we need is reported as an error rather than silently reused.

Run:  cd server && uv run python scripts/stripe_setup.py
Writes: data/stripe_objects.json
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from momentsearch.billing.stripe_provider import make_client  # noqa: E402
from momentsearch.config import settings  # noqa: E402
from momentsearch.meters import METERS, TOPUP_LOOKUP_KEYS, Meter, micro_to_cents_decimal  # noqa: E402

CURRENCY = "usd"
TOPUP_PRODUCT_ID = "ms_credit_topup"
PORTAL_KEY = "momentsearch_portal_v1"

client = make_client()


def _d(obj: Any) -> dict:
    return obj.to_dict() if hasattr(obj, "to_dict") else dict(obj)


def ensure_meter(m: Meter) -> dict:
    existing = [_d(x) for x in client.v1.billing.meters.list({"limit": 100}).auto_paging_iter() if x.event_name == m.key]
    want = {
        "formula": "sum",
        "customer_key": "stripe_customer_id",
        "value_key": "value",
    }
    if existing:
        meter = existing[0]
        got = {
            "formula": meter["default_aggregation"]["formula"],
            "customer_key": meter["customer_mapping"]["event_payload_key"],
            "value_key": meter["value_settings"]["event_payload_key"],
        }
        if got != want:
            raise SystemExit(f"Meter {m.key} ({meter['id']}) exists with a different config {got}; meters can't be edited.")
        if meter["status"] != "active":
            meter = _d(client.v1.billing.meters.reactivate(meter["id"]))
            print(f"  reactivated meter {m.key}")
        return meter
    meter = _d(
        client.v1.billing.meters.create(
            {
                "display_name": f"{m.product_name} ({m.unit}s)",
                "event_name": m.key,
                "default_aggregation": {"formula": "sum"},
                "customer_mapping": {"type": "by_id", "event_payload_key": "stripe_customer_id"},
                "value_settings": {"event_payload_key": "value"},
            }
        )
    )
    print(f"  created meter {m.key} -> {meter['id']}")
    return meter


def ensure_product(product_id: str, name: str, description: str, unit_label: str | None = None) -> dict:
    try:
        return _d(client.v1.products.retrieve(product_id))
    except Exception as e:  # noqa: BLE001 - stripe.InvalidRequestError for a missing id
        if getattr(e, "code", None) != "resource_missing":
            raise
    params: dict[str, Any] = {"id": product_id, "name": name, "description": description, "metadata": {"app": "momentsearch"}}
    if unit_label:
        params["unit_label"] = unit_label[:12]
    product = _d(client.v1.products.create(params))
    print(f"  created product {product_id}")
    return product


def find_price(lookup_key: str) -> dict | None:
    found = client.v1.prices.list({"lookup_keys": [lookup_key], "limit": 1}).data
    return _d(found[0]) if found else None


def ensure_metered_price(m: Meter, meter_id: str, product_id: str) -> dict:
    price = find_price(m.lookup_key)
    want_amount = micro_to_cents_decimal(m.default_price_micro)
    if price:
        rec = price.get("recurring") or {}
        if price["currency"] != CURRENCY or rec.get("usage_type") != "metered" or rec.get("meter") != meter_id:
            raise SystemExit(f"Price {m.lookup_key} ({price['id']}) doesn't match meter {meter_id} / {CURRENCY} metered.")
        if str(price.get("unit_amount_decimal")) != want_amount:
            # Prices live in Stripe; a Dashboard change is intentional, so keep it.
            print(f"  note: {m.lookup_key} is {price['unit_amount_decimal']}c in Stripe (default {want_amount}c); keeping Stripe's")
        return price
    price = _d(
        client.v1.prices.create(
            {
                "product": product_id,
                "currency": CURRENCY,
                "unit_amount_decimal": want_amount,
                "billing_scheme": "per_unit",
                "recurring": {"interval": "month", "usage_type": "metered", "meter": meter_id},
                "lookup_key": m.lookup_key,
                "nickname": f"{m.label} per {m.unit}",
                "tax_behavior": "exclusive",
                "metadata": {"app": "momentsearch", "meter": m.key},
            }
        )
    )
    print(f"  created price {m.lookup_key} -> {price['id']} ({want_amount}c per {m.unit})")
    return price


def ensure_topup_price(pack_usd: int, lookup_key: str) -> dict:
    price = find_price(lookup_key)
    if price:
        return price
    price = _d(
        client.v1.prices.create(
            {
                "product": TOPUP_PRODUCT_ID,
                "currency": CURRENCY,
                "unit_amount": pack_usd * 100,
                "lookup_key": lookup_key,
                "nickname": f"${pack_usd} credit pack",
                "metadata": {"app": "momentsearch", "pack_usd": str(pack_usd)},
            }
        )
    )
    print(f"  created top-up price ${pack_usd} -> {price['id']}")
    return price


def ensure_portal_configuration() -> str:
    for cfg in client.v1.billing_portal.configurations.list({"limit": 100}).auto_paging_iter():
        if (_d(cfg).get("metadata") or {}).get("ms_key") == PORTAL_KEY:
            return cfg.id
    cfg = client.v1.billing_portal.configurations.create(
        {
            "name": "MomentSearch",
            "business_profile": {"headline": "MomentSearch: invoices and payment methods"},
            "features": {
                "invoice_history": {"enabled": True},
                "payment_method_update": {"enabled": True},
                "customer_update": {"enabled": True, "allowed_updates": ["email", "name", "address"]},
            },
            "default_return_url": f"{settings.console_url}/billing",
            "metadata": {"ms_key": PORTAL_KEY},
        }
    )
    print(f"  created portal configuration -> {cfg.id}")
    return cfg.id


def main() -> dict:
    account = _d(client.v1.accounts.retrieve_current())
    print(f"Stripe account country={account.get('country')} default_currency={account.get('default_currency')}")

    state: dict[str, Any] = {"currency": CURRENCY, "meters": {}, "topups": {}}
    for m in METERS:
        meter = ensure_meter(m)
        product = ensure_product(f"ms_{m.key}", m.product_name, f"{m.label}, billed per {m.unit}", m.unit)
        price = ensure_metered_price(m, meter["id"], product["id"])
        state["meters"][m.key] = {
            "id": meter["id"],
            "event_name": m.key,
            "product_id": product["id"],
            "price_id": price["id"],
            "lookup_key": m.lookup_key,
            "unit_amount_decimal": str(price["unit_amount_decimal"]),
        }

    ensure_product(TOPUP_PRODUCT_ID, "MomentSearch credit", "Prepaid credit for MomentSearch usage")
    state["topup_product_id"] = TOPUP_PRODUCT_ID
    for pack, key in TOPUP_LOOKUP_KEYS.items():
        price = ensure_topup_price(pack, key)
        state["topups"][str(pack)] = {"price_id": price["id"], "lookup_key": key, "amount_cents": pack * 100}

    state["portal_configuration"] = ensure_portal_configuration()
    state["account_country"] = account.get("country")
    state["updated_at"] = int(time.time())

    settings.ensure_dirs()
    path = settings.stripe_state_path
    path.write_text(json.dumps(state, indent=2) + "\n")
    print(f"Wrote {path}")
    return state


if __name__ == "__main__":
    main()
