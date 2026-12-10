"""Background billing loops, so the API and worker each start them with one call.

API process:    start_api_loops(stop)     events poller, price refresh, reconcile
Worker process: start_worker_loops(stop)  outbox flusher (every 2 s), storage snapshots

Each loop catches and logs its own errors, so a Stripe outage never kills a
process; the ledger keeps queueing and the flusher catches up afterwards.
"""

from __future__ import annotations

import logging
import threading
from typing import Callable

from .. import db
from ..config import settings
from . import events, outbox, prices, reconcile

log = logging.getLogger(__name__)

EVENTS_POLL_S = 5.0
STORAGE_CHECK_S = 60.0


def _loop(name: str, interval_s: float, fn: Callable[[], object], stop: threading.Event) -> threading.Thread:
    def run() -> None:
        while not stop.is_set():
            try:
                fn()
            except Exception as e:  # noqa: BLE001
                log.warning("billing loop %s: %s", name, e)
            stop.wait(interval_s)

    t = threading.Thread(target=run, name=f"billing-{name}", daemon=True)
    t.start()
    return t


def reconcile_all() -> None:
    for row in db.all_("SELECT id FROM accounts WHERE stripe_customer_id IS NOT NULL"):
        reconcile.reconcile_once(row["id"])


def start_api_loops(stop: threading.Event) -> list[threading.Thread]:
    threads = [
        _loop("prices", settings.price_cache_ttl_s, prices.refresh_prices, stop),
        _loop("reconcile", settings.reconcile_interval_s, reconcile_all, stop),
    ]
    if settings.stripe_poll_events:
        threads.append(_loop("events", EVENTS_POLL_S, events.poll_events_once, stop))
    return threads


def start_worker_loops(stop: threading.Event) -> list[threading.Thread]:
    return [
        _loop("outbox", settings.stripe_flush_interval_s, outbox.flush_once, stop),
        _loop("storage", STORAGE_CHECK_S, outbox.storage_snapshot_once, stop),
    ]
