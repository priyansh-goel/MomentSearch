"""Stripe implementation of BillingProvider (stripe-python StripeClient).

Notes from testing against our sandbox (IN account, API 2026-11-18.endive):
- Meter event values may be decimals (3.1 minutes, 0.000685 GB-months).
- For test-clock customers Stripe validates meter event timestamps against the
  clock's *frozen* time (at most +300 s ahead), not real time.
- Subscription periods live on the items (`items.data[].current_period_*`).
- Invoice lines round to whole cents per line; credits show up as
  `pretax_credit_amounts` of type `credit_balance_transaction`.
- Checkout in setup mode needs `currency`. On-session card payments always ask
  for 3DS on an Indian account; Checkout handles that step.
- The Search API isn't available to Indian accounts, so nothing here uses it.
"""

from __future__ import annotations

import datetime as dt
import json
import threading
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from typing import Any, Callable, TypeVar

import stripe

from ..config import settings
from ..meters import METER, METER_KEYS
from .provider import (
    BillingError,
    CardInfo,
    CheckoutInfo,
    ClockInfo,
    CreditBalance,
    CreditGrantInfo,
    DuplicateMeterEvent,
    InvoiceLine,
    InvoiceSummary,
    MeterEventTooNew,
    SubscriptionInfo,
)

CURRENCY = "usd"
CENTS_TO_MICRO = 10_000
# India: export payments need the customer's name and billing address, so
# Checkout always collects them and saves them onto the Customer.
REQUIRE_BILLING_ADDRESS = True

T = TypeVar("T")


def make_client() -> stripe.StripeClient:
    key = settings.stripe_secret_key
    if not key.startswith(("sk_test_", "rk_test_")):
        raise RuntimeError("STRIPE_SECRET_KEY must be a test-mode key (sk_test_...) in the repo-root .env")
    # Short timeouts: a live demo should fail fast and fall back, not hang for 80 s.
    return stripe.StripeClient(key, max_network_retries=2, http_client=stripe.RequestsClient(timeout=(5, 20)))


def load_catalog() -> dict[str, Any]:
    path = settings.stripe_state_path
    if not path.exists():
        raise BillingError(f"{path} is missing; run `uv run python scripts/stripe_setup.py`", retryable=False)
    return json.loads(path.read_text())


def _d(obj: Any) -> dict[str, Any]:
    if obj is None:
        return {}
    if isinstance(obj, dict):
        return obj
    return obj.to_dict()


def _to_billing_error(e: stripe.StripeError) -> BillingError:
    status = e.http_status
    retryable = (
        isinstance(e, (stripe.APIConnectionError, stripe.RateLimitError, stripe.AuthenticationError))
        or status is None
        or status >= 500
        or status in (409, 429)
    )
    message = (e.error.message if e.error and e.error.message else None) or e.user_message or str(e)
    return BillingError(message, retryable=retryable, code=e.code, status=status)


def _call(fn: Callable[[], T]) -> T:
    try:
        return fn()
    except stripe.StripeError as e:
        raise _to_billing_error(e) from e


def _meter_for_product(product_id: str | None) -> str | None:
    if product_id and product_id.startswith("ms_") and product_id[3:] in METER:
        return product_id[3:]
    return None


def _credits_cents(amounts: list[dict[str, Any]] | None) -> int:
    return sum(int(a.get("amount") or 0) for a in amounts or [] if a.get("type") == "credit_balance_transaction")


def format_meter_value(value: float) -> str:
    """Plain decimal string, never exponent notation (1e-05 would be rejected)."""
    text = format(Decimal(repr(float(value))), "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def _invoice_summary(inv: dict[str, Any]) -> InvoiceSummary:
    lines: list[InvoiceLine] = []
    for ln in (inv.get("lines") or {}).get("data", []):
        pricing = ln.get("pricing") or {}
        details = pricing.get("price_details") or {}
        period = ln.get("period") or {}
        qty = ln.get("quantity_decimal") if ln.get("quantity_decimal") is not None else ln.get("quantity")
        lines.append(
            InvoiceLine(
                meter=_meter_for_product(details.get("product")),
                description=ln.get("description") or "",
                quantity=float(qty or 0),
                unit_amount_decimal=str(pricing["unit_amount_decimal"]) if pricing.get("unit_amount_decimal") is not None else None,
                amount_micro=int(ln.get("amount") or 0) * CENTS_TO_MICRO,
                credits_micro=_credits_cents(ln.get("pretax_credit_amounts")) * CENTS_TO_MICRO,
                period_start=period.get("start"),
                period_end=period.get("end"),
            )
        )
    transitions = inv.get("status_transitions") or {}
    return InvoiceSummary(
        id=inv.get("id"),
        number=inv.get("number"),
        status=inv.get("status") or "draft",
        currency=inv.get("currency") or CURRENCY,
        period_start=int(inv.get("period_start") or 0),
        period_end=int(inv.get("period_end") or 0),
        subtotal_micro=int(inv.get("subtotal") or 0) * CENTS_TO_MICRO,
        credits_applied_micro=_credits_cents(inv.get("total_pretax_credit_amounts")) * CENTS_TO_MICRO,
        total_micro=int(inv.get("total") or 0) * CENTS_TO_MICRO,
        amount_due_micro=int(inv.get("amount_due") or 0) * CENTS_TO_MICRO,
        amount_paid_micro=int(inv.get("amount_paid") or 0) * CENTS_TO_MICRO,
        hosted_url=inv.get("hosted_invoice_url"),
        pdf_url=inv.get("invoice_pdf"),
        lines=lines,
        created=inv.get("created"),
        finalized_at=transitions.get("finalized_at"),
        paid_at=transitions.get("paid_at"),
        collection_method=inv.get("collection_method"),
        billing_reason=inv.get("billing_reason"),
        customer_id=inv.get("customer") if isinstance(inv.get("customer"), str) else _d(inv.get("customer")).get("id"),
    )


def _subscription_info(sub: dict[str, Any]) -> SubscriptionInfo:
    items = (sub.get("items") or {}).get("data") or []
    starts = [i["current_period_start"] for i in items if i.get("current_period_start")]
    ends = [i["current_period_end"] for i in items if i.get("current_period_end")]
    pm = sub.get("default_payment_method")
    return SubscriptionInfo(
        id=sub["id"],
        status=sub.get("status") or "",
        collection_method=sub.get("collection_method") or "send_invoice",
        period_start=int(min(starts) if starts else sub.get("current_period_start") or 0),
        period_end=int(max(ends) if ends else sub.get("current_period_end") or 0),
        default_payment_method=pm if isinstance(pm, str) or pm is None else pm.get("id"),
    )


def _clock_info(clk: dict[str, Any]) -> ClockInfo:
    return ClockInfo(id=clk["id"], frozen_time=int(clk["frozen_time"]), status=clk.get("status") or "ready")


def _grant_info(g: dict[str, Any]) -> CreditGrantInfo:
    monetary = (g.get("amount") or {}).get("monetary") or {}
    return CreditGrantInfo(
        id=g["id"],
        amount_micro=int(monetary.get("value") or 0) * CENTS_TO_MICRO,
        category=g.get("category") or "",
        name=g.get("name") or "",
        effective_at=g.get("effective_at"),
        metadata=dict(g.get("metadata") or {}),
    )


def _card_info(pm: dict[str, Any]) -> CardInfo | None:
    card = pm.get("card") or {}
    if not pm.get("id") or not card:
        return None
    return CardInfo(payment_method=pm["id"], brand=card.get("display_brand") or card.get("brand") or "card", last4=card.get("last4") or "")


class StripeProvider:
    name = "stripe"

    def __init__(self, client: stripe.StripeClient | None = None):
        self._client = client
        self._catalog: dict[str, Any] | None = None
        self._lock = threading.Lock()

    @property
    def client(self) -> stripe.StripeClient:
        if self._client is None:
            with self._lock:
                if self._client is None:
                    self._client = make_client()
        return self._client

    @property
    def catalog(self) -> dict[str, Any]:
        if self._catalog is None:
            self._catalog = load_catalog()
        return self._catalog

    def meter_id(self, meter: str) -> str:
        return self.catalog["meters"][meter]["id"]

    def price_id(self, meter: str) -> str:
        return self.catalog["meters"][meter]["price_id"]

    def topup_price_id(self, pack_usd: int) -> str:
        return self.catalog["topups"][str(pack_usd)]["price_id"]

    # Catalog

    def get_unit_prices(self) -> dict[str, dict[str, Any]]:
        by_key = {METER[m].lookup_key: m for m in METER_KEYS}
        prices = _call(lambda: self.client.v1.prices.list({"lookup_keys": list(by_key), "limit": 20, "active": True}))
        out: dict[str, dict[str, Any]] = {}
        for p in prices.data:
            p = _d(p)
            meter = by_key.get(p.get("lookup_key") or "")
            if meter and p.get("unit_amount_decimal") is not None:
                out[meter] = {"price_id": p["id"], "unit_amount_decimal": str(p["unit_amount_decimal"]), "currency": p["currency"]}
        return out

    # Test clocks

    def create_test_clock(self, name: str, frozen_time: int) -> ClockInfo:
        clk = _call(lambda: self.client.v1.test_helpers.test_clocks.create({"frozen_time": int(frozen_time), "name": name[:300]}))
        return _clock_info(_d(clk))

    def get_clock(self, clock_id: str) -> ClockInfo:
        return _clock_info(_d(_call(lambda: self.client.v1.test_helpers.test_clocks.retrieve(clock_id))))

    def advance_clock(self, clock_id: str, frozen_time: int) -> ClockInfo:
        clk = _call(lambda: self.client.v1.test_helpers.test_clocks.advance(clock_id, {"frozen_time": int(frozen_time)}))
        return _clock_info(_d(clk))

    def delete_clock(self, clock_id: str) -> None:
        _call(lambda: self.client.v1.test_helpers.test_clocks.delete(clock_id))

    # Customers and subscriptions

    def create_customer(self, *, name: str, email: str, account_id: str, clock_id: str | None) -> str:
        params: dict[str, Any] = {"name": name, "metadata": {"account_id": account_id, "app": "momentsearch"}}
        if email:
            params["email"] = email
        if clock_id:
            params["test_clock"] = clock_id
        cus = _call(lambda: self.client.v1.customers.create(params, {"idempotency_key": f"ms-customer-{account_id}"}))
        return cus.id

    def delete_customer(self, customer_id: str) -> None:
        _call(lambda: self.client.v1.customers.delete(customer_id))

    def create_subscription(self, customer_id: str, *, account_id: str, anchor: int | None, days_until_due: int) -> SubscriptionInfo:
        params: dict[str, Any] = {
            "customer": customer_id,
            "items": [{"price": self.price_id(m)} for m in METER_KEYS],
            "collection_method": "send_invoice",
            "days_until_due": days_until_due,
            "proration_behavior": "none",
            "metadata": {"account_id": account_id},
        }
        if anchor:
            params["billing_cycle_anchor"] = int(anchor)
        sub = _call(lambda: self.client.v1.subscriptions.create(params, {"idempotency_key": f"ms-subscription-{account_id}"}))
        return _subscription_info(_d(sub))

    def get_subscription(self, subscription_id: str) -> SubscriptionInfo:
        return _subscription_info(_d(_call(lambda: self.client.v1.subscriptions.retrieve(subscription_id))))

    def ensure_subscription_items(self, subscription_id: str) -> list[str]:
        sub = _d(_call(lambda: self.client.v1.subscriptions.retrieve(subscription_id)))
        have = {(i.get("price") or {}).get("id") for i in (sub.get("items") or {}).get("data") or []}
        added = []
        for m in METER_KEYS:
            pid = self.price_id(m)
            if pid in have:
                continue
            _call(lambda pid=pid: self.client.v1.subscription_items.create(
                {"subscription": subscription_id, "price": pid, "proration_behavior": "none"},
                {"idempotency_key": f"ms-subitem-{subscription_id}-{pid}"},
            ))
            added.append(m)
        return added

    def get_default_card(self, customer_id: str) -> CardInfo | None:
        cus = _d(_call(lambda: self.client.v1.customers.retrieve(customer_id, {"expand": ["invoice_settings.default_payment_method"]})))
        pm = (cus.get("invoice_settings") or {}).get("default_payment_method")
        return _card_info(pm) if isinstance(pm, dict) else None

    def save_card(self, customer_id: str, subscription_id: str | None, payment_method_id: str) -> CardInfo:
        pm = _d(_call(lambda: self.client.v1.payment_methods.retrieve(payment_method_id)))
        if pm.get("customer") != customer_id:
            # Checkout already attached it; this covers other paths. Attach can return a new id.
            pm = _d(_call(lambda: self.client.v1.payment_methods.attach(payment_method_id, {"customer": customer_id})))
        pm_id = pm["id"]
        _call(lambda: self.client.v1.customers.update(customer_id, {"invoice_settings": {"default_payment_method": pm_id}}))
        if subscription_id:
            _call(
                lambda: self.client.v1.subscriptions.update(
                    subscription_id, {"collection_method": "charge_automatically", "default_payment_method": pm_id}
                )
            )
        return _card_info(pm) or CardInfo(payment_method=pm_id, brand="card", last4="")

    # Credits

    def grant_credit(
        self, customer_id: str, amount_micro: int, *, category: str, name: str, idempotency_key: str, metadata: dict[str, str]
    ) -> CreditGrantInfo:
        if amount_micro % CENTS_TO_MICRO:
            raise ValueError("credit grants are whole cents")
        params = {
            "customer": customer_id,
            "name": name,
            "category": category,
            "amount": {"type": "monetary", "monetary": {"currency": CURRENCY, "value": amount_micro // CENTS_TO_MICRO}},
            "applicability_config": {"scope": {"price_type": "metered"}},
            "metadata": metadata,
        }
        g = _call(lambda: self.client.v1.billing.credit_grants.create(params, {"idempotency_key": idempotency_key}))
        return _grant_info(_d(g))

    def get_credit_grant(self, grant_id: str) -> CreditGrantInfo:
        return _grant_info(_d(_call(lambda: self.client.v1.billing.credit_grants.retrieve(grant_id))))

    def credit_balance(self, customer_id: str) -> CreditBalance:
        params = {"customer": customer_id, "filter": {"type": "applicability_scope", "applicability_scope": {"price_type": "metered"}}}
        summary = _d(_call(lambda: self.client.v1.billing.credit_balance_summary.retrieve(params)))
        available = ledger = 0
        for b in summary.get("balances") or []:
            a = ((b.get("available_balance") or {}).get("monetary") or {})
            lg = ((b.get("ledger_balance") or {}).get("monetary") or {})
            if (a.get("currency") or CURRENCY) == CURRENCY:
                available += int(a.get("value") or 0)
                ledger += int(lg.get("value") or 0)
        return CreditBalance(available_micro=available * CENTS_TO_MICRO, ledger_micro=ledger * CENTS_TO_MICRO)

    # Usage

    def send_meter_event(self, *, meter: str, customer_id: str, value: float, identifier: str, timestamp: int) -> None:
        params = {
            "event_name": meter,
            "payload": {"stripe_customer_id": customer_id, "value": format_meter_value(value)},
            "identifier": identifier,
            "timestamp": int(timestamp),
        }
        try:
            # The outbox owns retries (with backoff), so the SDK shouldn't stack its own.
            self.client.v1.billing.meter_events.create(params, {"max_network_retries": 0})
        except stripe.StripeError as e:
            err = _to_billing_error(e)
            if "already exists with identifier" in err.message:
                raise DuplicateMeterEvent(err.message, retryable=False, status=err.status) from e
            if "cannot be in future" in err.message:
                raise MeterEventTooNew(err.message, retryable=True, status=err.status) from e
            raise err from e

    def meter_totals(self, customer_id: str, start: int, end: int) -> dict[str, float]:
        start_m = int(start) // 60 * 60  # Stripe wants minute-aligned bounds
        end_m = -(-int(end) // 60) * 60

        def one(meter: str) -> tuple[str, float]:
            page = _call(
                lambda: self.client.v1.billing.meters.event_summaries.list(
                    self.meter_id(meter), {"customer": customer_id, "start_time": start_m, "end_time": end_m, "limit": 100}
                )
            )
            return meter, float(sum(float(s.aggregated_value) for s in page.data))

        with ThreadPoolExecutor(max_workers=len(METER_KEYS)) as pool:
            return dict(pool.map(one, METER_KEYS))

    # Invoices

    def preview_invoice(self, customer_id: str, subscription_id: str) -> InvoiceSummary:
        inv = _call(lambda: self.client.v1.invoices.create_preview({"customer": customer_id, "subscription": subscription_id}))
        return _invoice_summary(_d(inv))

    def list_invoices(self, customer_id: str, limit: int = 24) -> list[InvoiceSummary]:
        page = _call(lambda: self.client.v1.invoices.list({"customer": customer_id, "limit": limit}))
        return [_invoice_summary(_d(i)) for i in page.data]

    def get_invoice(self, invoice_id: str) -> InvoiceSummary:
        return _invoice_summary(_d(_call(lambda: self.client.v1.invoices.retrieve(invoice_id))))

    # Hosted pages

    def create_topup_checkout(
        self, *, customer_id: str, pack_usd: int, success_url: str, cancel_url: str, metadata: dict[str, str]
    ) -> CheckoutInfo:
        return self._create_checkout_session(
            mode="payment",
            customer_id=customer_id,
            price_id=self.topup_price_id(pack_usd),
            success_url=success_url,
            cancel_url=cancel_url,
            description=f"MomentSearch credit top-up (${pack_usd})",
            metadata=metadata,
        )

    def create_card_setup_checkout(
        self, *, customer_id: str, success_url: str, cancel_url: str, metadata: dict[str, str]
    ) -> CheckoutInfo:
        return self._create_checkout_session(
            mode="setup", customer_id=customer_id, success_url=success_url, cancel_url=cancel_url, metadata=metadata
        )

    def _create_checkout_session(
        self,
        *,
        mode: str,
        customer_id: str,
        success_url: str,
        cancel_url: str,
        metadata: dict[str, str],
        price_id: str | None = None,
        description: str | None = None,
    ) -> CheckoutInfo:
        params: dict[str, Any] = {
            "mode": mode,
            "customer": customer_id,
            "success_url": success_url,
            "cancel_url": cancel_url,
            "metadata": metadata,
            "client_reference_id": metadata.get("account_id"),
        }
        if REQUIRE_BILLING_ADDRESS:
            params["billing_address_collection"] = "required"
            params["customer_update"] = {"address": "auto", "name": "auto"}
        if mode == "payment":
            if not price_id:
                raise ValueError("payment sessions need a price")
            params["line_items"] = [{"price": price_id, "quantity": 1}]
            params["payment_intent_data"] = {"description": description or "MomentSearch credit", "metadata": metadata}
        elif mode == "setup":
            params["currency"] = CURRENCY  # required for setup mode
            params["setup_intent_data"] = {"description": description or "MomentSearch card on file", "metadata": metadata}
        else:
            raise ValueError(f"unsupported checkout mode {mode}")
        return self._checkout_info(_d(_call(lambda: self.client.v1.checkout.sessions.create(params))))

    def get_checkout_session(self, session_id: str) -> CheckoutInfo:
        s = _call(lambda: self.client.v1.checkout.sessions.retrieve(session_id, {"expand": ["setup_intent"]}))
        return self._checkout_info(_d(s))

    @staticmethod
    def _checkout_info(s: dict[str, Any]) -> CheckoutInfo:
        si = s.get("setup_intent")
        pm = si.get("payment_method") if isinstance(si, dict) else None
        cus = s.get("customer")
        return CheckoutInfo(
            id=s["id"],
            mode=s.get("mode") or "",
            status=s.get("status"),
            payment_status=s.get("payment_status"),
            amount_total=s.get("amount_total"),
            currency=s.get("currency"),
            customer_id=cus if isinstance(cus, str) or cus is None else cus.get("id"),
            setup_payment_method=pm if isinstance(pm, str) or pm is None else pm.get("id"),
            metadata=dict(s.get("metadata") or {}),
            url=s.get("url"),
        )

    def create_portal_session(self, customer_id: str, return_url: str) -> str:
        params: dict[str, Any] = {"customer": customer_id, "return_url": return_url}
        cfg = self.catalog.get("portal_configuration")
        if cfg:
            params["configuration"] = cfg
        return _call(lambda: self.client.v1.billing_portal.sessions.create(params)).url

    # Events

    def list_events(self, *, created_gte: int, types: list[str]) -> list[dict[str, Any]]:
        params = {"created": {"gte": int(created_gte)}, "types": types[:20], "limit": 100}
        page = _call(lambda: self.client.v1.events.list(params))
        out: list[dict[str, Any]] = []
        for e in page.auto_paging_iter():
            out.append(_d(e))
            if len(out) >= 1000:
                break
        out.reverse()  # Stripe lists newest first
        return out

    def list_meter_errors(self, *, created_gte: int) -> list[dict[str, Any]]:
        since = dt.datetime.fromtimestamp(created_gte, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        params = {
            "types": ["v1.billing.meter.error_report_triggered", "v1.billing.meter.no_meter_found"],
            "created": {"gte": since},
            "limit": 50,
        }
        page = _call(lambda: self.client.v2.core.events.list(params))
        out = [_d(e) for e in page.data]
        out.sort(key=lambda e: str(e.get("created") or ""))
        return out

    def verify_webhook(self, payload: bytes, sig_header: str, secret: str) -> dict[str, Any]:
        text = payload.decode("utf-8")
        try:
            stripe.WebhookSignature.verify_header(text, sig_header, secret, tolerance=300)
        except stripe.SignatureVerificationError as e:
            raise BillingError("invalid Stripe signature", retryable=False, status=400) from e
        return json.loads(text)
