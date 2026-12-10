# MomentSearch console

The web console for MomentSearch (`../PRD.md`). It talks to the FastAPI server in `../server` for everything: accounts, indexing, search and answers, live cameras, and Stripe billing.

## Run it

```bash
server/scripts/run.sh start        # qdrant + api + worker (from the repo root)
cd web
npm install
npm run dev -- -p 3100
```

Open http://localhost:3100. It's laid out for laptop screens, 1280 to 1512 px wide.

On stage, start everything with `server/scripts/run.sh demo` instead. It builds the console and serves the production build on :3100, so there's no dev badge or error overlay and no page compiles on its first click. `WEB=prod server/scripts/run.sh restart web` rebuilds it after a change, and plain `restart web` goes back to the dev server.

The API defaults to `http://localhost:8000` (`NEXT_PUBLIC_API_URL` overrides it). On the public Tailscale link (any `https` or `*.ts.net` origin) the console calls `${origin}/api` instead, so one link serves both. See "Live camera and the public link" in `../server/README.md`.

There's no signup. Accounts come from `server/scripts/stage_demo.py`, and you switch between them from the account menu at the top of the sidebar or with **Settings → Demo controls**.

## Demo presets

Stage them with `uv run python scripts/stage_demo.py <preset>` (in `server/`), then load them from **Settings → Demo controls**.

| Preset | What you get |
| --- | --- |
| Demo start (`demo`) | A library already indexed and about $0.04 of credit left, so the next video hits the spend cap |
| Month closed (`backup`) | The same library with last month already invoiced and paid by credit |
| New Creator (`fresh`) | An empty account with the $5 free credit |
| Agency (`agency`) | Northstar Media, managing three Creators, each with their own invoice |
| Live camera (`business`) | Apex Components, watching a live camera for phone use and other rules, billed by the minute from $5 of credit. Opens on `/live` |

## Screens

| Route | What it shows |
| --- | --- |
| `/` | Home: quick ask, credit left, library, recent questions, activity |
| `/ask` | Ask: clips first, then a streamed answer with citation chips that play the clip, plus a receipt. Also clips-only mode, pick-your-clips re-answer, history, and the 402 top-up path |
| `/library`, `/library/[id]` | Add a video by link or upload; camera alert clips from Live land here too (Camera clips tab), live indexing jobs, video detail with player, transcript, and clip export |
| `/live` | Live cameras: up to 5 phones join by scanning one QR code (full screen for a room to scan) and stay as feeds until removed. A wall with the selected camera large and the rest around it, a camera list (status, watched, billed, alerts, remove), boxes drawn live, rules (phone use, restricted area you draw, crowd, unattended, drink, bag, blade, watch words), alerts with a chime, an alert log where each alert plays its clip (filter by camera, CSV; open the clip in the Library or find moments like it in Ask), and the per-minute meter. Earlier cameras below |
| `/clips` | Exported clips |
| `/billing` + `/ledger`, `/invoices`, `/events` | Credit left, used this period, and next invoice up top; the upcoming invoice with each meter's Stripe sync; spend by day (stacked by meter) or credit over the period; payment and spend cap, credit grants, test clock fast-forward, and the Stripe object IDs. Each section carries a tag naming the Stripe feature behind it |
| `/developers`, `/docs`, `/logs` | API keys, API reference, request logs |
| `/settings` | Account, index, spend cap, and demo controls (presets) |
| `/clients` | Agency rollup across its Creators |
| `/checkout`, `/portal`, `/invoice/[id]` | Hand-off pages kept for old links; top-ups, the billing portal, and invoices open on Stripe |

Press ⌘K anywhere for the command menu. Type a question there to ask your videos.

## Code map

- `lib/api.ts`: `apiFetch`, `wsUrl`, and the API base (local vs public link)
- `lib/store.tsx`: console state from `GET /v1/console/state`, polling, and every action
- `lib/meters.ts`: the six meters, their labels, units, and colors
- `components/live/*`: the live camera page pieces (`use-live.ts` viewer WebSocket and chime, `feed.tsx` feed tiles and the add-a-camera QR, `stage.tsx` canvas, `panels.tsx` rules, meter, and alerts)
- `components/ui/*`: design primitives, including `Player` and `Odometer`
- `components/shell/*`: sidebar, top bar, meter strip, command menu
- `DESIGN.md`: tokens, type, layout, and the rules the screens follow
