"""SQLite: accounts, jobs, answers, credits, and the usage ledger.

The API process and the worker process share this file. WAL mode lets them
read while the other writes; BEGIN IMMEDIATE serializes writers so an action
and its usage row always commit together.

Conventions
- Money is micro-dollars (1e-6 USD). Most columns are INTEGER; storage usage
  is fractional, so `usage_events.cost_micro` is REAL.
- Times are unix seconds (REAL). `occurred_at` on usage rows is *account
  time*: real time plus the account's test-clock offset, so a customer whose
  Stripe test clock was advanced a month keeps landing usage in the right
  billing period.
"""

from __future__ import annotations

import json
import sqlite3
import threading
import time
from contextlib import contextmanager
from typing import Any, Iterator

from .config import settings

SCHEMA_VERSION = 1

SCHEMA = """
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,                       -- acct_...
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'creator',      -- creator | agency | business
  parent_account_id TEXT REFERENCES accounts(id),
  stripe_customer_id TEXT UNIQUE,
  stripe_subscription_id TEXT,
  test_clock_id TEXT,
  clock_offset_s REAL NOT NULL DEFAULT 0,    -- account time = real time + offset
  has_card INTEGER NOT NULL DEFAULT 0,
  card_brand TEXT,
  card_last4 TEXT,
  period_start REAL,                         -- current billing period, account time
  period_end REAL,
  collection_method TEXT NOT NULL DEFAULT 'send_invoice',
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,                       -- key_...
  account_id TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL,
  hashed_key TEXT NOT NULL UNIQUE,           -- sha256 hex of the full key
  prefix TEXT NOT NULL,                      -- ms_test_
  last4 TEXT NOT NULL,
  created_at REAL NOT NULL,
  last_used_at REAL,
  revoked_at REAL
);

CREATE TABLE IF NOT EXISTS indexes (
  id TEXT PRIMARY KEY,                       -- idx_...
  account_id TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL,
  created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY,                       -- vid_...
  account_id TEXT NOT NULL REFERENCES accounts(id),
  index_id TEXT NOT NULL REFERENCES indexes(id),
  source_url TEXT NOT NULL DEFAULT '',
  source_kind TEXT NOT NULL DEFAULT 'link',  -- link | upload
  external_id TEXT,                          -- e.g. YouTube video id
  title TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT '',
  duration_s REAL NOT NULL DEFAULT 0,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  media_path TEXT,
  thumb_path TEXT,
  status TEXT NOT NULL DEFAULT 'queued',     -- queued | downloading | indexing | ready | failed
  progress REAL NOT NULL DEFAULT 0,          -- 0..1 within the current status
  error TEXT,
  segments INTEGER NOT NULL DEFAULT 0,
  language TEXT,
  estimate_micro INTEGER NOT NULL DEFAULT 0,
  usage_event_id TEXT,
  created_at REAL NOT NULL,
  ready_at REAL
);
CREATE INDEX IF NOT EXISTS videos_account ON videos(account_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS videos_dedupe ON videos(index_id, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,                       -- job_...
  video_id TEXT NOT NULL REFERENCES videos(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  state TEXT NOT NULL DEFAULT 'queued',      -- queued | running | done | failed
  stage TEXT NOT NULL DEFAULT 'queued',      -- queued | downloading | transcribing | embedding | writing | done
  progress REAL NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  locked_by TEXT,
  locked_at REAL,
  created_at REAL NOT NULL,
  updated_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_state ON jobs(state, created_at);

CREATE TABLE IF NOT EXISTS usage_events (
  id TEXT PRIMARY KEY,                       -- use_<ulid>, or use_clip_<hash>; also the Stripe identifier
  account_id TEXT NOT NULL REFERENCES accounts(id),
  meter TEXT NOT NULL,                       -- video_minutes_indexed | storage_gb_months | retrievals | answers_generated | clip_exports | live_minutes
  value REAL NOT NULL,
  unit_price_micro REAL NOT NULL,            -- price at write time, read from Stripe
  cost_micro REAL NOT NULL,
  occurred_at REAL NOT NULL,                 -- account time
  source_type TEXT NOT NULL DEFAULT '',      -- video | answer | clip | storage
  source_id TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',    -- pending | sent | failed
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at REAL NOT NULL DEFAULT 0,
  stripe_error TEXT,
  sent_at REAL,
  created_at REAL NOT NULL                   -- real time
);
CREATE INDEX IF NOT EXISTS usage_account_time ON usage_events(account_id, occurred_at);
CREATE INDEX IF NOT EXISTS usage_outbox ON usage_events(status, next_attempt_at);

CREATE TABLE IF NOT EXISTS credit_grants (
  id TEXT PRIMARY KEY,                       -- cg_...
  account_id TEXT NOT NULL REFERENCES accounts(id),
  stripe_credit_grant_id TEXT UNIQUE,
  amount_micro INTEGER NOT NULL,
  category TEXT NOT NULL,                    -- promotional | paid
  name TEXT NOT NULL DEFAULT '',
  checkout_session_id TEXT UNIQUE,           -- idempotency for top-ups
  created_at REAL NOT NULL                   -- account time
);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,                       -- Stripe invoice id
  account_id TEXT NOT NULL REFERENCES accounts(id),
  number TEXT,
  status TEXT NOT NULL,                      -- draft | open | paid | void | uncollectible
  period_start REAL,
  period_end REAL,
  subtotal_micro INTEGER NOT NULL DEFAULT 0,
  credits_applied_micro INTEGER NOT NULL DEFAULT 0,
  amount_due_micro INTEGER NOT NULL DEFAULT 0,
  total_micro INTEGER NOT NULL DEFAULT 0,
  hosted_url TEXT,
  pdf_url TEXT,
  lines_json TEXT NOT NULL DEFAULT '[]',
  created_at REAL NOT NULL,
  finalized_at REAL,
  paid_at REAL,
  updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS answers (
  id TEXT PRIMARY KEY,                       -- ans_...
  account_id TEXT NOT NULL REFERENCES accounts(id),
  index_id TEXT,
  question TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'answer',       -- answer | clips
  video_filter TEXT,
  moments_json TEXT NOT NULL DEFAULT '[]',   -- the retrieved moments, as returned
  kept_json TEXT NOT NULL DEFAULT '[]',      -- moment numbers the answer used
  answer_text TEXT NOT NULL DEFAULT '',
  cited_json TEXT NOT NULL DEFAULT '[]',
  model TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'done',       -- done | cancelled | failed | clips
  retrieval_usage_id TEXT,
  answer_usage_id TEXT,
  retrieval_ms INTEGER,
  first_token_ms INTEGER,
  total_ms INTEGER,
  credit_after_micro INTEGER,
  created_at REAL NOT NULL                   -- account time
);
CREATE INDEX IF NOT EXISTS answers_account ON answers(account_id, created_at);

CREATE TABLE IF NOT EXISTS clips (
  id TEXT PRIMARY KEY,                       -- clip_...
  account_id TEXT NOT NULL REFERENCES accounts(id),
  video_id TEXT NOT NULL REFERENCES videos(id),
  start_s REAL NOT NULL,
  end_s REAL NOT NULL,
  path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  usage_event_id TEXT NOT NULL,
  downloads INTEGER NOT NULL DEFAULT 1,
  created_at REAL NOT NULL                   -- account time
);

CREATE TABLE IF NOT EXISTS price_cache (
  meter TEXT PRIMARY KEY,
  stripe_price_id TEXT NOT NULL,
  unit_amount_decimal TEXT NOT NULL,         -- cents, as Stripe returns it
  unit_price_micro REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  fetched_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS stripe_events (
  id TEXT PRIMARY KEY,                       -- evt_...
  type TEXT NOT NULL,
  account_id TEXT,
  summary TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  stripe_created REAL NOT NULL,
  received_at REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'poll',       -- webhook | poll
  handled INTEGER NOT NULL DEFAULT 0,
  error TEXT
);
CREATE INDEX IF NOT EXISTS stripe_events_account ON stripe_events(account_id, stripe_created);

CREATE TABLE IF NOT EXISTS reconcile (
  account_id TEXT NOT NULL,
  meter TEXT NOT NULL,
  ledger_value REAL NOT NULL,
  stripe_value REAL,
  pending INTEGER NOT NULL DEFAULT 0,
  checked_at REAL NOT NULL,
  error TEXT,
  PRIMARY KEY (account_id, meter)
);

CREATE TABLE IF NOT EXISTS api_logs (
  id TEXT PRIMARY KEY,                       -- req_...
  account_id TEXT,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  cost_micro REAL NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  request_json TEXT,
  response_json TEXT,
  created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS api_logs_account ON api_logs(account_id, created_at);

CREATE TABLE IF NOT EXISTS idempotency (
  account_id TEXT NOT NULL,
  key TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at REAL NOT NULL,
  PRIMARY KEY (account_id, key)
);

-- Live camera monitoring. Billed per watched minute on the live_minutes meter.
CREATE TABLE IF NOT EXISTS live_sessions (
  id TEXT PRIMARY KEY,                       -- live_<ulid>
  account_id TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL DEFAULT '',             -- the camera, e.g. "Line 2"
  source TEXT NOT NULL DEFAULT 'browser',    -- browser | phone
  status TEXT NOT NULL DEFAULT 'live',       -- live | stopped | cut_off
  stop_reason TEXT,
  rules_json TEXT NOT NULL DEFAULT '{}',
  started_at REAL NOT NULL,
  ended_at REAL,
  active_s REAL NOT NULL DEFAULT 0,          -- seconds frames were actually arriving
  billed_s REAL NOT NULL DEFAULT 0,          -- seconds already written as usage rows
  frames INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS live_sessions_account ON live_sessions(account_id, started_at);

CREATE TABLE IF NOT EXISTS live_incidents (
  id TEXT PRIMARY KEY,                       -- inc_<ulid>
  session_id TEXT NOT NULL REFERENCES live_sessions(id),
  account_id TEXT NOT NULL,
  rule TEXT NOT NULL,                        -- phone | zone | crowd | unattended | drink | bag | blade | custom
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'medium',   -- high | medium | info
  started_at REAL NOT NULL,
  ended_at REAL,
  peak_conf REAL NOT NULL DEFAULT 0,
  snapshot TEXT,                             -- file name under data/live/<session>/
  video_id TEXT                              -- the alert clip, a Library video (vid_...)
);
CREATE INDEX IF NOT EXISTS live_incidents_session ON live_incidents(session_id, started_at);
"""

_local = threading.local()


def connect() -> sqlite3.Connection:
    """A new connection with the settings every caller needs."""
    settings.ensure_dirs()
    conn = sqlite3.connect(settings.db_path, timeout=30, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=30000")
    return conn


def conn() -> sqlite3.Connection:
    """One connection per thread, reused."""
    c = getattr(_local, "conn", None)
    if c is None:
        c = connect()
        _local.conn = c
    return c


def init() -> None:
    c = conn()
    c.executescript(SCHEMA)
    # Columns added after a table first shipped (CREATE TABLE IF NOT EXISTS won't add them).
    for table, col, decl in (("live_incidents", "video_id", "TEXT"),):
        if col not in {r[1] for r in c.execute(f"PRAGMA table_info({table})")}:
            c.execute(f"ALTER TABLE {table} ADD COLUMN {col} {decl}")
    row = c.execute("SELECT value FROM kv WHERE key='schema_version'").fetchone()
    if row is None:
        kv_set("schema_version", SCHEMA_VERSION)


@contextmanager
def tx() -> Iterator[sqlite3.Connection]:
    """A write transaction. BEGIN IMMEDIATE takes the write lock up front, so
    two processes never interleave half-finished writes."""
    c = conn()
    if c.in_transaction:  # nested: join the outer transaction
        yield c
        return
    c.execute("BEGIN IMMEDIATE")
    try:
        yield c
    except BaseException:
        c.execute("ROLLBACK")
        raise
    else:
        c.execute("COMMIT")


def one(sql: str, params: tuple | dict = ()) -> sqlite3.Row | None:
    return conn().execute(sql, params).fetchone()


def all_(sql: str, params: tuple | dict = ()) -> list[sqlite3.Row]:
    return conn().execute(sql, params).fetchall()


def scalar(sql: str, params: tuple | dict = (), default: Any = None) -> Any:
    row = conn().execute(sql, params).fetchone()
    if row is None or row[0] is None:
        return default
    return row[0]


def row_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(row) if row is not None else None


def kv_get(key: str, default: Any = None) -> Any:
    row = one("SELECT value FROM kv WHERE key=?", (key,))
    return json.loads(row["value"]) if row else default


def kv_set(key: str, value: Any) -> None:
    conn().execute(
        "INSERT INTO kv(key, value, updated_at) VALUES(?,?,?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
        (key, json.dumps(value), time.time()),
    )
