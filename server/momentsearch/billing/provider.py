"""The billing provider seam.

Everything outside `stripe_provider.py` talks to this Protocol and gets plain
dicts back, never Stripe objects. Moving to Metronome (or anything else) means
writing one class that implements these methods; the ledger, outbox, credits,
402 cap, and reconciliation logic stay as they are.

Money crossing this boundary is integer micro-dollars (`*_micro`), times are
unix seconds, and meters are our meter keys (`meters.METER_KEYS`), not
provider IDs.
"""

from __future__ import annotations

from typing import Any, Protocol, TypedDict


class BillingError(Exception):
    """A provider call failed. `retryable` tells the outbox whether to back off and retry."""

    def __init__(self, message: str, *, retryable: bool, code: str | None = None, status: int | None = None):
        super().__init__(message)
        self.message = message
        self.retryable = retryable
        self.code = code
        self.status = status


class DuplicateMeterEvent(BillingError):
    """The provider already has an event with this identifier. For the outbox this means success."""


class MeterEventTooNew(BillingError):
    """The event's timestamp is ahead of the customer's clock (test clocks freeze time)."""


class SubscriptionInfo(TypedDict):
    id: str
    status: str
    collection_method: str
    period_start: int
    period_end: int
    default_payment_method: str | None


class ClockInfo(TypedDict):
    id: str
    frozen_time: int
    status: str  # ready | advancing | internal_failure


class CreditGrantInfo(TypedDict):
    id: str
    amount_micro: int
    category: str
    name: str
    effective_at: int | None
    metadata: dict[str, str]


class InvoiceLine(TypedDict):
    meter: str | None
    description: str
    quantity: float
    unit_amount_decimal: str | None
    amount_micro: int
    credits_micro: int
    period_start: int | None
    period_end: int | None


class InvoiceSummary(TypedDict):
    id: str | None
    number: str | None
    status: str
    currency: str
    period_start: int
    period_end: int
    subtotal_micro: int
    credits_applied_micro: int
    total_micro: int
    amount_due_micro: int
    amount_paid_micro: int
    hosted_url: str | None
    pdf_url: str | None
    lines: list[InvoiceLine]
    created: int | None
    finalized_at: int | None
    paid_at: int | None
    collection_method: str | None
    billing_reason: str | None
    customer_id: str | None


class CheckoutInfo(TypedDict):
    id: str
    mode: str  # payment | setup
    status: str | None  # open | complete | expired
    payment_status: str | None  # paid | unpaid | no_payment_required
    amount_total: int | None  # cents
    currency: str | None
    customer_id: str | None
    setup_payment_method: str | None
    metadata: dict[str, str]
    url: str | None


class CardInfo(TypedDict):
    payment_method: str
    brand: str
    last4: str


class CreditBalance(TypedDict):
    available_micro: int
    ledger_micro: int


class BillingProvider(Protocol):
    name: str

    # Catalog
    def get_unit_prices(self) -> dict[str, dict[str, Any]]:
        """{meter: {price_id, unit_amount_decimal (cents, str), currency}} for the live metered prices."""
        ...

    # Customers and subscriptions
    def create_test_clock(self, name: str, frozen_time: int) -> ClockInfo: ...
    def get_clock(self, clock_id: str) -> ClockInfo: ...
    def advance_clock(self, clock_id: str, frozen_time: int) -> ClockInfo: ...
    def delete_clock(self, clock_id: str) -> None: ...
    def create_customer(self, *, name: str, email: str, account_id: str, clock_id: str | None) -> str: ...
    def delete_customer(self, customer_id: str) -> None: ...
    def create_subscription(
        self, customer_id: str, *, account_id: str, anchor: int | None, days_until_due: int
    ) -> SubscriptionInfo: ...
    def get_subscription(self, subscription_id: str) -> SubscriptionInfo: ...
    def ensure_subscription_items(self, subscription_id: str) -> list[str]:
        """Add any metered price the subscription lacks (a meter added after it was created). Returns the meters added."""
        ...
    def get_default_card(self, customer_id: str) -> CardInfo | None: ...
    def save_card(self, customer_id: str, subscription_id: str | None, payment_method_id: str) -> CardInfo:
        """Make this the default card and switch the subscription to automatic charging."""
        ...

    # Credits
    def grant_credit(
        self,
        customer_id: str,
        amount_micro: int,
        *,
        category: str,
        name: str,
        idempotency_key: str,
        metadata: dict[str, str],
    ) -> CreditGrantInfo: ...
    def get_credit_grant(self, grant_id: str) -> CreditGrantInfo: ...
    def credit_balance(self, customer_id: str) -> CreditBalance: ...

    # Usage
    def send_meter_event(self, *, meter: str, customer_id: str, value: float, identifier: str, timestamp: int) -> None:
        """Raises DuplicateMeterEvent, MeterEventTooNew, or BillingError."""
        ...
    def meter_totals(self, customer_id: str, start: int, end: int) -> dict[str, float]:
        """Provider-side aggregated usage per meter for [start, end)."""
        ...

    # Invoices
    def preview_invoice(self, customer_id: str, subscription_id: str) -> InvoiceSummary: ...
    def list_invoices(self, customer_id: str, limit: int = 24) -> list[InvoiceSummary]: ...
    def get_invoice(self, invoice_id: str) -> InvoiceSummary: ...

    # Hosted pages
    def create_topup_checkout(
        self, *, customer_id: str, pack_usd: int, success_url: str, cancel_url: str, metadata: dict[str, str]
    ) -> CheckoutInfo:
        """Hosted payment page for a prepaid credit pack."""
        ...
    def create_card_setup_checkout(
        self, *, customer_id: str, success_url: str, cancel_url: str, metadata: dict[str, str]
    ) -> CheckoutInfo:
        """Hosted page that saves a card for future invoices."""
        ...
    def get_checkout_session(self, session_id: str) -> CheckoutInfo: ...
    def create_portal_session(self, customer_id: str, return_url: str) -> str: ...

    # Events
    def list_events(self, *, created_gte: int, types: list[str]) -> list[dict[str, Any]]:
        """Snapshot events, oldest first."""
        ...
    def list_meter_errors(self, *, created_gte: int) -> list[dict[str, Any]]: ...
    def verify_webhook(self, payload: bytes, sig_header: str, secret: str) -> dict[str, Any]: ...


_provider: BillingProvider | None = None


def get_provider() -> BillingProvider:
    """The process-wide provider. Built lazily so importing billing never needs a key."""
    global _provider
    if _provider is None:
        from .stripe_provider import StripeProvider

        _provider = StripeProvider()
    return _provider


def set_provider(provider: BillingProvider | None) -> None:
    """Swap the provider (tests, or a future Metronome implementation)."""
    global _provider
    _provider = provider
