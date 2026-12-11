# MomentSearch server

Video search you run on your own Mac, billed per use through Stripe. FastAPI + a worker process, SQLite for the money, Qdrant for the video, three local models.

## First run

```bash
cd server
uv sync                                    # Python 3.12 deps
cp ../.env.example ../.env                 # then add your Stripe *test* keys (never commit .env)
docker compose -f ../docker-compose.yml up -d qdrant
uv run python scripts/stripe_setup.py      # 6 meters, 6 metered prices, top-up prices, portal config (safe to re-run)
scripts/run.sh start                       # API :8000, worker, console :3100 (dev server), public Tailscale link
scripts/run.sh demo                        # same, with a production build of the console: use this on stage
```

Models download from Hugging Face on first use: `google/embeddinggemma-2`, `mlx-community/whisper-large-v3-turbo`, `mlx-community/Qwen3.5-9B-4bit`. Live uses Ultralytics weights in `data/models/yolo` (`yolo26s.pt`, plus `yoloe-26s-seg.pt` and `mobileclip2_b.ts` for watch words), downloaded on first use.

## Demo staging

```bash
uv run python scripts/stage_demo.py demo     # ~250 min of MKBHD, carwow, Short Circuit indexed; ~$0.04 credit left
uv run python scripts/stage_demo.py demo --new     # clean copy at $0.04 when rehearsals have spent it (old one hidden)
uv run python scripts/stage_demo.py agency   # agency + 3 client Creators, one Stripe customer and invoice each (--new: clean one)
uv run python scripts/stage_demo.py backup   # same library as demo, test clock advanced to a paid invoice
uv run python scripts/stage_demo.py fresh    # an empty account with the $5 free credit (--new replaces it)
uv run python scripts/stage_demo.py business # Apex Components, the Live camera demo account, $5 credit (--new replaces it)
uv run python scripts/stage_workspaces.py    # five public company workspaces (--company titan or --status)
uv run python scripts/stage_demo.py reviewer # Review Studio (guest), Settings preset with the review library and a $20 reviewer grant (--new replaces it)
uv run python scripts/stage_demo.py status
uv run python scripts/preflight.py          # read-only stage check: services, warm pages, public link, every preset, disk
uv run python scripts/stage_demo.py hide <account_id>...   # keep test accounts out of the switcher (show undoes it)
uv run python scripts/e2e_smoke.py --account <id>   # walks the whole product against the running stack
```

Run the smoke test on a scratch account, not a staged preset: it spends real credit. The stack uses about 12.6 GB (API 7.9 GB, worker 4 GB idle, Qdrant 0.7 GB). The API keeps the answer model warm in RAM, so answers start in ~2-4 s even when other apps push the Mac into swap. Only index footage the Creator owns or has cleared.

There's no signup: accounts come from `stage_demo.py` and are picked in the console's account switcher.

## Live camera and the public link

```bash
scripts/run.sh start             # also shares https://<mac>.<tailnet>.ts.net: console at /, API at /api (Funnel, public)
LINK=serve scripts/run.sh start  # same, tailnet only (LINK=off skips the link)
scripts/run.sh restart link      # bring the link back (e.g. after Tailscale reconnects)
scripts/run.sh stop link         # just the link; a full `run.sh stop` takes it down too
uv run python scripts/live_feed.py --preset business --video ../data/media/<file>.mp4 --seconds 90 --stop
```

The Live page has one add-a-camera QR code (`/cam/join`); up to 5 phones can scan it (the presenter plus the audience), and each stays a feed until it's removed. 5 cameras run at a full 8 fps on an M5 Pro; see Capacity in `../PRD.md`. Phones need https to open the camera, so the QR code works only while the Tailscale link is up (`run.sh status` shows it). "Add sample feed" on the Live page adds a camera that plays a recorded clip from `momentsearch/assets/sample_cameras` (one per click, until removed), for when few phones join. `live_feed.py` streams any video file into a session from the command line. The public link is open to anyone who has it, so stop the stack (or `run.sh stop link`) after the demo.

## Tuning flags

All optional; the defaults are what the demo runs on.

| Env var | Default | What it does |
|---|---|---|
| `MS_ANSWER_MIN_RELATIVE_SCORE` | `0.8` | Answer only from clips scoring at least this share of the best match |
| `MS_ANSWER_FRAMES` | `4` | Frames per clip sent to the answer model |
| `MS_ANSWER_BACKEND` | `mlx` | `extractive` skips Qwen and quotes transcripts |
| `MS_REUSE_INDEX` | `1` | `0` re-indexes a video even when the same one is indexed elsewhere |
| `MS_WARM` | `1` | `0` skips loading the models when the API starts |
| `MS_API_LOOPS` | `1` | `0` turns off the API's Stripe price, event, preview, and reconcile loops |
| `MS_STORAGE_SNAPSHOT_S` | `3600` | How often storage is metered (GB x hours / 730) |
| `MS_RECONCILE_S` | `30` | How often usage is checked against Stripe |
| `MS_DETECT_MODEL` | `yolo26s.pt` | Live detector weights in `data/models/yolo` |
| `MS_LIVE_FPS` | `8` | Frames a second the live detector processes per camera |
| `MS_LIVE_PHONE_CONF` | `0.4` | Minimum confidence for the Phone use rule |
| `MS_PUBLIC_URL` | (from Tailscale) | Override the public link the phone QR code points to |

## Layout

See `ARCHITECTURE.md` for module contracts. In short: `engine/` (ingest, embed, transcribe, retrieve, answer), `billing/` (Stripe meters, credits, Checkout, Portal, test clocks, reconciliation), `actions.py` (billable actions), `api/` (HTTP), `worker.py` (jobs, meter-event outbox, storage snapshots), `live.py` (live camera sessions: rules, alerts, per-minute billing), `origin.py` (localhost vs the Tailscale link).
