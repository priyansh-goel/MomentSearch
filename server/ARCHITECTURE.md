# MomentSearch server: architecture and module contracts

Read `../PRD.md` first. This file pins the module boundaries so the engine, billing, and API layers can be built in parallel and still fit.

## Processes

| Process | Command | Owns |
| --- | --- | --- |
| Qdrant | `docker compose up -d` (repo root) | `segments` collection on `127.0.0.1:6333` |
| API | `uv run uvicorn momentsearch.api.app:app --port 8000` | HTTP API, SSE ask/answer, webhooks, Stripe event poller, price cache, reconcile loop, live camera sessions (WebSockets, YOLO, per-minute billing) |
| Worker | `uv run python -m momentsearch.worker` | Indexing jobs, outbox flusher (meter events), hourly storage snapshots |

Both processes share `data/momentsearch.sqlite` (WAL) and Qdrant. Models load lazily, once per process, behind a lock.
Live sessions live in the API process's memory, so restarting the API ends them; on startup `live.recover_on_startup()` bills what they watched and marks them ended.

## Ground rules

- Money is integer micro-dollars (`*_micro`). API responses render dollars as strings with `meters.usd()`.
- Usage `occurred_at` is **account time** = `time.time() + accounts.clock_offset_s`. Use `billing.ledger.account_now(account_id)`.
- An action and its usage row commit in the **same** `db.tx()`.
- Nothing billable happens if `billing.ledger.require_affordable()` raises `InsufficientCredit` (HTTP 402).
- Never print, log, or commit Stripe keys. They live in the repo-root `.env` (gitignored).
- Paths come from `config.settings` (`media_dir`, `thumbs_dir`, `frames_dir`, `clips_dir`, `work_dir`).

## Shared modules (done)

- `config.py`: `settings`
- `db.py`: `init()`, `conn()`, `tx()`, `one()`, `all_()`, `scalar()`, `kv_get()`, `kv_set()`. Schema lives here.
- `ids.py`: `new_id(prefix)`, `ulid()`, `stable_hash(...)`, `new_api_key()`, `hash_key()`
- `origin.py`: works out the public base URL (Tailscale Funnel) from request origins, for phone links and QR codes
- `meters.py`: `METERS`, `METER`, `METER_KEYS`, `TOPUP_LOOKUP_KEYS`, `SIGNUP_CREDIT_MICRO` (the $5 free credit every new account gets), `usd()`, `minutes_billed()`, `cents_decimal_to_micro()`

## Engine (`momentsearch/engine/`)

```python
# media.py
@dataclass
class LinkItem: external_id: str; url: str; title: str; channel: str; duration_s: float; thumbnail_url: str | None
def probe_link(url: str, limit: int = 10) -> list[LinkItem]          # yt-dlp metadata only; video, channel, or playlist; cached 10 min
def download(url: str, dest: Path, on_progress: Callable[[float], None]) -> dict  # {path,title,channel,duration_s,size_bytes,external_id}
def probe_file(path: Path) -> dict                                    # {duration_s,size_bytes,width,height}
def export_clip(src: Path, start_s: float, end_s: float, dest: Path) -> int   # re-encoded MP4, frame-accurate; returns bytes

# embed.py  (EmbeddingGemma 2, 768-d, bf16 on MPS, L2-normalized)
def embed_queries(texts: list[str]) -> np.ndarray          # "task: search result | query: {q}"
def embed_documents(texts: list[str], titles: list[str]) -> np.ndarray  # "title: {t} | text: {x}"
def embed_segments(items: list[SegmentMedia]) -> np.ndarray   # frames + 16 kHz mono audio of one segment -> one vector

# transcribe.py  (mlx-whisper large-v3-turbo)
def transcribe(wav: Path) -> dict   # {language, words: [{start,end,text}], text}

# vectors.py  (Qdrant)
def ensure_collection() -> None     # named dense vectors `moment`,`speech` (768, cosine) + sparse `bm25` (IDF modifier); payload indexes
def upsert_segments(points: list[dict]) -> None
def delete_video(video_id: str) -> None
def bm25_sparse(text: str) -> SparseVector   # client-side tokenizer + hashing, IDF applied by Qdrant

# retrieve.py
def retrieve(account_id: str, index_id: str | None, question: str, limit: int = 10, video_id: str | None = None,
             scopes: list[tuple[str, str]] | None = None) -> dict
# -> {"moments": [Moment...], "took_ms": int, "language": str|None}
# Moment = {"n","video_id","title","channel","start_s","end_s","score","signals":{"visual","speech","keyword"},
#           "thumbnail_url","transcript","play_url","segment_ids":[...],"account_id"}
# Fusion: RRF over the 3 signals; merge same-video hits with gap <= 4 s; max 3 moments per video.
# `scopes` ORs several (account, index) pairs into one query, so an agency's search ranks every client's
# footage together. Scores are normalized per search, so merging separate searches would not compare.

# answer.py
def stream_answer(question: str, moments: list[dict], cancel: threading.Event) -> Iterator[dict]
# yields {"type":"delta","text":...} ... then {"type":"done","text":full,"citations":[n...],"model":str,"first_token_ms":int,"total_ms":int}
# backend "mlx" = Qwen3.5-9B via mlx-vlm with frames; "extractive" = transcript-based fallback. Never raises mid-stream: yields {"type":"error"}.
# Keep-warm: mx.set_wired_limit doesn't hold idle buffers on this macOS (they unwire ~25 s after last GPU use), so
# the indexer's 4-11 GB pushed the idle weights to swap and the next prefill paged them back (~12 s to first words).
# A thread reads every weight every 15 s (~190 ms GPU) unless an answer is running; first words now ~3-4 s, even
# right after a video finishes indexing. MLX's buffer cache is cleared after each answer for the same reason.
# The caller passes only clips scoring >= MS_ANSWER_MIN_RELATIVE_SCORE (0.8) x the best one, unless the person picked
# clips; the retrieval event lists them as "used". After generation, backfill_citations() gives an uncited sentence
# the clip it plainly came from (word overlap >= 0.4 and a clear winner); sentences that match nothing stay uncited.

# indexer.py
def index_video(video_id: str, on_stage: Callable[[str, float], None]) -> dict
# Runs download (if needed) -> audio -> transcript -> frames -> embeddings -> Qdrant upsert -> thumbnails.
# Updates nothing billable. Returns {"segments","duration_s","language","size_bytes","thumb_path"}.
# Answers go first: while an answer is generating, the API touches data/run/answering (gpu.answering()). The indexer
# checks it between GPU passes (each 30 s Whisper window, each embedding batch) and waits, up to 45 s, after
# handing its cached GPU memory back. Indexing and asking at the same moment still slows the answer; the demo
# doesn't do both at once.
```

```python
# detect.py  (Ultralytics YOLO26s COCO, MPS; YOLOE-26s-seg for open-vocabulary watch words)
def load() -> None                    # loads weights from settings.weights_dir, once, behind a lock
def decode(jpeg: bytes) -> np.ndarray | None
def detect(img, *, conf=0.25, prompts: tuple[str, ...] = ()) -> dict
# -> {"dets": [{"label","conf","box":[x1,y1,x2,y2] (0-1)}...], "ms": float}; prompts run YOLOE every other frame
def warmup() -> None                  # called from the API lifespan so the first live frame isn't slow
```

URLs served by the API: `/media/{video_id}.mp4`, `/thumbs/{video_id}/{start_ms}.jpg`, `/clips/{clip_id}.mp4`.

## Billing (`momentsearch/billing/`)

```python
# provider.py: BillingProvider protocol (Stripe today; Metronome later is a swap)
# stripe_provider.py: the Stripe implementation (stripe-python, StripeClient)

# setup: scripts/stripe_setup.py -> data/stripe_objects.json  {meters:{key:{id,price_id,product_id}}, topups:{10:{price_id}}, portal_configuration}

# prices.py
def unit_price_micro(meter: str) -> float     # from price_cache, refreshed from Stripe every 5 min; falls back to defaults
def refresh_prices() -> None

# ledger.py
class InsufficientCredit(Exception): need_micro, left_micro, message
def account_now(account_id) -> float
def record_usage(c, account_id, meter, value, *, source_type, source_id, note="", usage_id=None) -> dict
    # inside the caller's tx; returns the row as dict
def period_totals(account_id) -> dict[str, {"value": float, "cost_micro": float}]
def balance(account_id) -> dict  # {grants_micro, applied_micro, period_cost_micro, balance_micro, has_card}
def require_affordable(account_id, cost_micro) -> None   # raises InsufficientCredit unless has_card or balance >= cost

# accounts.py
def create_account(name, email, kind="creator", *, demo=False, use_test_clock=True) -> dict
    # Stripe Customer (+ test clock), subscription with 5 metered items, $5 promotional grant, first API key

# outbox.py
def flush_once() -> int     # send pending usage rows as meter events (identifier = row id), backoff on failure
def storage_snapshot_once() -> int

# (live_minutes) one usage row per full watched minute (`use_live_{sid}_{k}`), the rest rounded up to 0.1 min at stop
# (`use_live_{sid}_end`). require_affordable() runs before each minute; a short balance cuts the camera off with the 402 body.

# checkout.py
def create_topup_session(account_id, pack_usd, return_path) -> str        # Stripe Checkout URL
def create_card_setup_session(account_id, return_path) -> str
def fulfill_checkout_session(session_id) -> dict      # idempotent on checkout_session_id

# portal.py
def create_portal_session(account_id, return_path) -> str

# events.py
def handle_event(event: dict, source: str) -> None   # dedupe on event id; checkout, invoices, meter errors
def poll_events_once() -> int
def verify_webhook(payload: bytes, sig_header: str) -> dict

# reconcile.py
def reconcile_once(account_id) -> list[dict]          # ledger vs Stripe event summaries per meter
def invoice_preview(account_id) -> dict               # cached 10 s
def sync_invoices(account_id) -> None

# testclock.py
def fast_forward(account_id) -> dict   # advance clock past period end, wait for invoice.finalized, sync, shift clock_offset_s
```

## API (`momentsearch/api/`)

Bearer API keys (`ms_test_...`). The console gets a signed token (`msc_...`) for the selected account via `POST /v1/console/session`; no keys are minted for it.
Every billable response carries `usage`. `402` bodies follow the PRD and include a real Checkout `topup_url`. POSTs honor `Idempotency-Key`.

| File | Owns |
| --- | --- |
| `actions.py` (package root) | Billable actions without HTTP: `add_link`, `add_upload`, `retrieve`, `ask_events` (the SSE event sequence), `export_clip`, `retry_video`, `delete_video` |
| `api/deps.py` | Auth (API keys + console tokens), idempotency |
| `api/routes.py` | Public `/v1` endpoints, SSE plumbing (client disconnect cancels the answer, unbilled) |
| `api/console.py` | Account switcher, `GET /v1/console/state` (one snapshot in the console's shape, built from SQLite + caches, never calls Stripe) |
| `api/app.py` | App, CORS, error handlers, webhooks, `/media` `/thumbs` `/clips` files, background loops (events poll 3 s, previews 10 s, reconcile 15 s, invoices 30 s, prices 5 min) |
| `api/live.py` | `/v1/live`: rules, start/list/get/patch/stop sessions (409 past 5), the add-a-camera link (`/join`, HMAC per account; a phone rejoins its own feed with its id and key), `POST /sample` (a feed that plays a recorded clip), the alert log (`/incidents`), QR codes, `WS /v1/live/sessions/{id}/view?key=` (frames with boxes, meter, alerts) and `WS .../publish?k=` (camera JPEGs in, latest wins). Also `/cam/join` and `/cam/{id}` (the phone camera page, `cam.html`) and `/live/{sid}/{name}.jpg` snapshots |
| `live_clips.py` (package root) | Alert clips: ring buffer pre-roll (4 s), recorded until 1.5 s after the last alert clears (max 20 s), encoded to H.264 with ffmpeg, inserted as a Library video (`source_kind='live'`, channel = camera) with an index job, so the worker indexes and bills it like an upload |
| `live.py` (package root) | Live sessions, at most 5 per account, kept until removed (no idle stop; billing pauses with no frames): rules (phone use, restricted area, crowd, unattended, drink, bag, blade, watch list), `evaluate()` (2 of last 4 frames opens an alert, 2 s clear closes it), incidents with snapshots, the meter loop and per-minute billing, restart recovery |
| `live_samples.py` (package root) | Sample feeds: plays a clip from `assets/sample_cameras` (640 px, 8 fps, decoded once and kept as JPEGs) into a session at the live frame rate until it's removed; each new one picks the clip the account is playing least |
| `worker.py` | Job loop (one at a time, atomic claim, retries x3, bill on ready), next-video download prefetch, abandoned-job sweep, outbox thread (2 s), storage thread |
| `reuse.py` | If the same YouTube video is already indexed in another account, copy its vectors and thumbnails instead of re-embedding. Still billed as indexed minutes |

**Agencies.** An agency account (`kind='agency'`) owns client Creator accounts (`parent_account_id`), each its own Stripe customer, subscription, credit, test clock, and invoice. Footage an agency adds for a client (`client` on `POST /v1/sources`) is billed to that client. A question asked by the agency searches its own index plus every client's in one fused ranking and is billed to the agency. Fast-forward advances every client's clock in parallel.

## Ask agent (`agent.py`, `search_plan.py`)

A company workspace question goes through one planning step, then one tool. Nothing matches the question's wording against keyword lists: the local model proposes a typed plan, and code keeps only the parts the input and the account's data support.

1. `agent.catalog()` builds what the account can do from its data: the tools it has evidence for (scenes need visual evidence, `timing` needs operation records, `brief` needs camera alerts, `thesis`/`compare` need pitch facts), the views, the facet values (context, edition, publisher, kind, subjects) and the profile's `decisions`.
2. `search_plan.interpret()` sends the input, the catalog, a facet guide and the previous answer (its tool and each numbered result with its facet values) to the model and gets back one plan: tool, query, count, follow-up scope, filters, subjects, title.
3. `search_plan.validate()` grounds it. The tool must be in the catalog and justified by a cue copied from the input, so noise ("yyhh") gets a clarifying question instead of a workflow. A follow-up needs its referring words in the input. Every filter needs its own cue from the input, one phrase restricts one facet, and values must be real facet values. Subjects must be named in the input. Counts are 1–50.
4. `agent.respond()` scopes the rows (previous results, selected citation, before/after) and runs the tool: `find`/`find_many` (`scene_search.py`), `screen` (`corpus.py`), `thesis`, `brief` (`handover.py`), `timing` (`timing.py`), `calculate` (`evidence_metrics.py`), `compare` (`pitch_facts.py`), `browse`, `save`. Each tool runs its own model sub-plan with the same rules: cues grounded in the question, quotes verified as verbatim substrings of the evidence, unsupported requests answered with a clarification that says why.

5. If a tool reports the request is outside what it can express (`unsupported`: compare asked for a median, a timing question about things the log never records), the agent plans once more without that tool, telling the model why. The second answer replaces the first only if it finds evidence; the plain clip answer is taken only when every term the log lacked is mentioned in the indexed evidence. So "Show the carts before the transfer" reaches the footage, while "How late was 6E 999?" keeps "The log has no record of 6E 999."

The planner and the tools receive the person's own question, not only the planner's rewrite, so every grounding check runs against what was typed. Filters must be named by more than half of the words that set a value apart from the facet's other values, so a generic word ("room", "guest") cannot narrow the data. Titles are sentence case; names found in the question or the account's data keep their capitals.

Company differences are data only, in `web/lib/company-workspaces.json`: role, task, `decisions` (the console offers a picker when there are several), `pitches`, `documents`, `flow` and `example` (the guided tour and first prompt), `muteClips`, `referenceLabel`, `noteLabel`, and the reviewer `check`. No code branches on a company name. Model replies that stop early are repaired by `engine/answer._decode_object`: complete values are kept, an unfinished string is dropped, open brackets are closed. Long lists (filters, items, subjects) come last in the planner's template, so a runaway list can only lose itself. Anything unreadable falls back to retrieval with quoted evidence.

Ask stream (`POST /v1/ask`, `POST /v1/answer`): `retrieval` → `answer.delta`* → `answer.done` | `answer.cancelled` | `answer.error` (clips mode ends with `done`). Credit is checked before the stream opens, so a short balance is a real HTTP 402.

## Running it

```bash
server/scripts/run.sh start      # qdrant + api + worker + console (logs in data/logs)
server/scripts/run.sh demo       # same, with a production build of the console
server/scripts/run.sh status
uv run python scripts/stripe_setup.py         # once: meters, prices, portal config
uv run python scripts/stage_demo.py demo      # demo account: ~250 min indexed, ~$0.04 left
uv run python scripts/preflight.py           # read-only check before going on stage
```
