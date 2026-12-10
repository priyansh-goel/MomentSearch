"""Stripe Customer Portal: invoice history and payment methods."""

from __future__ import annotations

from ..origin import console_url
from .accounts import get_account
from .provider import get_provider


def create_portal_session(account_id: str, return_path: str = "/billing") -> str:
    acct = get_account(account_id)
    path = return_path if return_path.startswith("/") else f"/{return_path}"
    return get_provider().create_portal_session(acct["stripe_customer_id"], f"{console_url()}{path}")
