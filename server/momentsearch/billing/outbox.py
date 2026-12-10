"""The outbox: pending usage rows -> Stripe meter events.

- The row id is the meter event `identifier`, so Stripe dedupes retries. A
  "duplicate identifier" error therefore counts as success.
- Rows are claimed with a short lease (`next_attempt_at` pushed forward) inside
  a write transaction, so the API and worker processes never send the same
  row at the same time.
- One call in flight per (customer, meter), which is Stripe's concurrency
  limit; different pairs go in parallel.
- Retryable failures back off exponentially (capped at 30 s so a reconnect
  catches up fast); permanent ones are marked failed with the Stripe error.
- Test-clock customers: the timestamp is clamped to the clock's frozen time,
  because Stripe rejects anything more than 300 s past it.
"""

from __future__ import annotations

import json
import logging
import random
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any

from .. import db
from ..config import settings
from ..ids import stable_hash
from .accounts import clock_state, set_clock_state
from .ledger import account_now, record_usage
from .provider import BillingError, DuplicateMeterEvent, MeterEventTooNew, get_provider

log = logging.getLogger(__name__)

LEASE_S = 60
MAX_BACKOFF_S = 30
MAX_PARALLEL = 4
ADVANCING_STALE_S = 600
BYTES_PER_GB = 1e9
HOURS_PER_MONTH = 730


@dataclass
class Outcome:
    row_id: str
    result: str  # sent | retry | failed | release
    error: str | None = None
    clock: dict[str, Any] | None = None  # fresh clock state, when we had to re-read it


_pool = ThreadPoolExecutor(max_workers=MAX_PARALLEL, thread_name_prefix="outbox")


def _backoff(attempts: int) -> float:
    return min(MAX_BACKOFF_S, 2 ** max(1, attempts)) * random.uniform(0.75, 1.25)


def advancing_accounts() -> set[str]:
    """Accounts whose test clock is mid-advance; their rows wait."""
    out = set()
    for row in db.all_("SELECT key, value FROM kv WHERE key LIKE 'clock:%'"):
        state = json.loads(row["value"])
        # A flag older than ADVANCING_STALE_S is a leftover from a crash; don't hold usage forever.
        if state.get("status") == "advancing" and time.time() - float(state.get("updated_at", 0)) < ADVANCING_STALE_S:
            out.add(row["key"].split(":", 1)[1])
    return out


def _claim(account_id: str | None, limit: int) -> list[dict[str, Any]]:
    now = time.time()
    skip = advancing_accounts()
    sql = (
        "SELECT u.*, a.stripe_customer_id, a.test_clock_id FROM usage_events u JOIN accounts a ON a.id=u.account_id "
        "WHERE u.status='pending' AND u.next_attempt_at<=? AND a.stripe_customer_id IS NOT NULL"
    )
    params: list[Any] = [now]
    if account_id:
        sql += " AND u.account_id=?"
        params.append(account_id)
    sql += " ORDER BY u.occurred_at LIMIT ?"
    params.append(limit)
    with db.tx() as c:
        rows = [dict(r) for r in c.execute(sql, params).fetchall() if r["account_id"] not in skip]
        c.executemany("UPDATE usage_events SET next_attempt_at=? WHERE id=?", [(now + LEASE_S, r["id"]) for r in rows])
    return rows


def _timestamp(occurred_at: float, frozen_time: int | None) -> int:
    """Meter event time: account time, clamped to the test clock's frozen time (or to now)."""
    return min(int(occurred_at), int(frozen_time) if frozen_time is not None else int(time.time()))


def _frozen_time(row: dict[str, Any]) -> int | None:
    if not row["test_clock_id"]:
        return None
    state = clock_state(row["account_id"])
    if state and state.get("clock_id") == row["test_clock_id"]:
        return int(state["frozen_time"])
    return None  # unknown yet: clamp to now; a "too new" error triggers a refresh


def _send_one(row: dict[str, Any]) -> Outcome:
    """Runs on a pool thread: network only, no database access."""
    provider = get_provider()
    frozen = row["_frozen"]
    fresh_clock: dict[str, Any] | None = None
    for attempt in range(2):
        try:
            provider.send_meter_event(
                meter=row["meter"],
                customer_id=row["stripe_customer_id"],
                value=row["value"],
                identifier=row["id"],
                timestamp=_timestamp(row["occurred_at"], frozen),
            )
            return Outcome(row["id"], "sent", clock=fresh_clock)
        except DuplicateMeterEvent:
            return Outcome(row["id"], "sent", clock=fresh_clock)
        except MeterEventTooNew as e:
            # Our cached frozen time is stale (e.g. the clock moved in the Dashboard): re-read and retry once.
            if attempt == 0 and row["test_clock_id"]:
                try:
                    fresh_clock = dict(provider.get_clock(row["test_clock_id"]))
                    frozen = fresh_clock["frozen_time"]
                    continue
                except BillingError:
                    pass
            return Outcome(row["id"], "retry", e.message, clock=fresh_clock)
        except BillingError as e:
            return Outcome(row["id"], "retry" if e.retryable else "failed", e.message, clock=fresh_clock)
    return Outcome(row["id"], "retry", "timestamp still ahead of the test clock", clock=fresh_clock)


def _send_group(rows: list[dict[str, Any]]) -> list[Outcome]:
    """Send one (customer, meter) group in order. On a retryable error, hold the rest back too."""
    out: list[Outcome] = []
    for i, row in enumerate(rows):
        o = _send_one(row)
        out.append(o)
        if o.result == "retry":
            out.extend(Outcome(r["id"], "release") for r in rows[i + 1 :])
            break
    return out


def _write(outcomes: list[Outcome], attempts: dict[str, int]) -> None:
    now = time.time()
    with db.tx() as c:
        for o in outcomes:
            n = attempts[o.row_id]
            if o.result == "sent":
                c.execute(
                    "UPDATE usage_events SET status='sent', sent_at=?, stripe_error=NULL, attempts=? WHERE id=?",
                    (now, n + 1, o.row_id),
                )
            elif o.result == "failed":
                c.execute(
                    "UPDATE usage_events SET status='failed', stripe_error=?, attempts=? WHERE id=?",
                    (o.error, n + 1, o.row_id),
                )
            elif o.result == "retry":
                c.execute(
                    "UPDATE usage_events SET stripe_error=?, attempts=?, next_attempt_at=? WHERE id=?",
                    (o.error, n + 1, now + _backoff(n + 1), o.row_id),
                )
            else:  # release: never attempted, same delay as its group, no attempt counted
                c.execute("UPDATE usage_events SET next_attempt_at=? WHERE id=?", (now + _backoff(n + 1), o.row_id))


def flush_once(account_id: str | None = None, limit: int = 200) -> int:
    """Send due pending rows. Returns how many were confirmed sent."""
    if not settings.stripe_enabled:
        return 0
    rows = _claim(account_id, limit)
    if not rows:
        return 0
    groups: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        r["_frozen"] = _frozen_time(r)
        groups[(r["stripe_customer_id"], r["meter"])].append(r)
    outcomes = [o for group in _pool.map(_send_group, groups.values()) for o in group]
    _write(outcomes, {r["id"]: int(r["attempts"]) for r in rows})
    account_of = {r["id"]: r["account_id"] for r in rows}
    for o in outcomes:
        if o.clock:
            set_clock_state(account_of[o.row_id], o.clock["id"], o.clock["frozen_time"], o.clock["status"])
    failed = [o for o in outcomes if o.result == "failed"]
    if failed:
        log.warning("outbox: %d usage rows failed permanently, e.g. %s", len(failed), failed[0].error)
    return sum(1 for o in outcomes if o.result == "sent")


def pending_count(account_id: str | None = None) -> int:
    if account_id:
        return int(db.scalar("SELECT COUNT(*) FROM usage_events WHERE status='pending' AND account_id=?", (account_id,), 0))
    return int(db.scalar("SELECT COUNT(*) FROM usage_events WHERE status='pending'", (), 0))


def drain(account_id: str, timeout_s: float = 30) -> int:
    """Flush until this account has no pending rows (or time runs out). Returns rows still pending."""
    deadline = time.time() + timeout_s
    while True:
        flush_once(account_id)
        left = pending_count(account_id)
        if left == 0 or time.time() >= deadline:
            return left
        # Rows leased by the other process, or backing off: pull them forward and try again.
        with db.tx() as c:
            c.execute(
                "UPDATE usage_events SET next_attempt_at=MIN(next_attempt_at, ?) WHERE status='pending' AND account_id=?",
                (time.time() + 1, account_id),
            )
        time.sleep(1)


def requeue_failed(account_id: str | None = None) -> int:
    """Put permanently failed rows back in the queue (after fixing the cause, e.g. re-running setup)."""
    with db.tx() as c:
        sql = "UPDATE usage_events SET status='pending', next_attempt_at=0 WHERE status='failed'"
        cur = c.execute(sql + " AND account_id=?", (account_id,)) if account_id else c.execute(sql)
        return cur.rowcount


def storage_snapshot_once() -> int:
    """Write one storage_gb_months row per account with ready videos, once per snapshot interval.

    value = GB stored x hours covered / 730, so hourly snapshots summed over a
    month give true GB-months. The row id is a hash of (account, interval
    bucket), so two processes running this together still bill once.
    """
    interval = settings.storage_snapshot_interval_s
    written = 0
    rows = db.all_(
        # Only billable accounts (with a Stripe customer); the engine bench account isn't one.
        "SELECT v.account_id, SUM(v.size_bytes) AS bytes FROM videos v JOIN accounts a ON a.id=v.account_id"
        " WHERE v.status='ready' AND a.stripe_customer_id IS NOT NULL GROUP BY v.account_id HAVING bytes > 0"
    )
    for r in rows:
        account_id = r["account_id"]
        key = f"storage_snapshot:{account_id}"
        last = db.kv_get(key)
        if last and time.time() - float(last["at"]) < interval:
            continue
        gb = float(r["bytes"]) / BYTES_PER_GB
        value = gb * (interval / 3600) / HOURS_PER_MONTH
        bucket = int(account_now(account_id) // interval)
        with db.tx() as c:
            row = record_usage(
                c, account_id, "storage_gb_months", value,
                source_type="storage", source_id=f"{bucket}",
                note=f"{gb:.3f} GB for {interval / 3600:g} h",
                usage_id=f"use_stor_{stable_hash(account_id, bucket)}",
            )
            db.kv_set(key, {"at": time.time(), "usage_id": row["id"], "gb": gb})
        written += 1
    return written
