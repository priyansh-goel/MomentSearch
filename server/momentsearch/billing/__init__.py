"""Billing: usage ledger, Stripe meters, credits, invoices, and the test clock.

Everything Stripe-specific sits behind `provider.BillingProvider`; see
`stripe_provider.StripeProvider` for today's implementation.
"""
