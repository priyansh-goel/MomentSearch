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
| Reviewer (`reviewer`) | Review Studio (guest), accessible in Settings with its review library and test credit |

## Company workspaces

Open `/demo` to choose Apex Components, OTTplay, IndiGo, Titan Capital or MakeMyTrip.
“Take the guided tour” opens the six-step product walkthrough in Apex. Each company row also has a guided tour for its daily decision, available again from **Guided demo** in the sidebar. Direct links use `/demo/start?company=<slug>&tour=1`. Add `&step=2` to start at a particular step or `&record=1` for presenter notes.
Every launch opens the original account Home. The company-specific review tool opens from the sidebar or a presenter link with `&task=1`. Each company has three visual searches, prior reviews and saved work.
`/demo/record` contains the five two-minute scripts. `/demo.json` and `/llms.txt` expose the same entry points.
Billing test accounts and the reviewer library remain available in Settings.

From `server`, run `uv run python scripts/stage_workspaces.py`. Add `--company titan` to stage one account
or `--status` to inspect the counts. Use `--verify` to check full recording coverage and the two cited answers on each account Home. Published preview frames and source credits ship with the catalog.
The command indexes each deck page, builds the episode preview index and reuses existing accounts and decisions.
The default run downloads catalogued YouTube editions with resumable transfers and backoff. Use `--cached-only` to rehearse from staged sources without downloading.
Pass `--media-dir /path/to/licensed-recordings` to index full, matching MP4 editions named for their publisher video IDs.
The source inspector identifies local clips and publisher-hosted videos. Source review saves edit points.
Exportable sample footage supports MP4 download.

Run `REQUIRE_LOCAL_PLAYBACK=1 node video/capture/verify-workspaces.mjs` from the repository root with the API, worker and web server running. The browser checks all five original Homes, 15 prepared searches, the three full episodes, saved decisions, PDF intake and account switching.

IndiGo’s delay review uses Airport Authority Hong Kong movement records. Each result includes the publisher’s service date, scheduled time, recorded status and original row. The Bengaluru interval opens two markers in the same continuous recording. Import another CSV or JSON file in Ask or Library → Operations logs. Reuse the log name and event identity when correcting a timestamp. A saved review retains the records used to make it.

Run `uv run python scripts/audit_fresh_inputs.py` from `server` to exercise all five workflows with new uploads, paraphrases and amended evidence. It creates temporary accounts and a separate vector collection and uses the installed models. Pass `--company indigo` to run one workflow.

## Screens

| Route | What it shows |
| --- | --- |
| `/` | Home: quick ask, credit left, library, recent questions, activity |
| `/ask` | Ask: clips first, then a streamed answer with citation chips that play the clip, plus a receipt. Also clips-only mode, pick-your-clips re-answer, history, and the 402 top-up path |
| `/library`, `/library/[id]` | Add a video by link or upload; camera alert clips from Live land here too (Camera clips tab), live indexing jobs, video detail with player, transcript, and clip export |
| `/live` | Live cameras: up to 5 phones join by scanning one QR code (full screen for a room to scan) and stay as feeds until removed ("Add sample feed" adds one that plays a recorded clip, for when few people scan). A wall with the selected camera large and the rest around it, a camera list (status, watched, billed, alerts, remove), boxes drawn live, rules (phone use, restricted area you draw, crowd, unattended, drink, bag, blade, watch words), alerts with a chime, an alert log where each alert plays its clip (filter by camera, CSV; open the clip in the Library or find moments like it in Ask), and the per-minute meter. Earlier cameras below |
| `/clips` | Exported clips |
| `/billing` + `/ledger`, `/invoices`, `/events` | Credit left, used this period, and next invoice up top; the upcoming invoice with each meter's Stripe sync; spend by day (stacked by meter) or credit over the period; payment and spend cap, credit grants, test clock fast-forward, and the Stripe object IDs. Each section carries a tag naming the Stripe feature behind it |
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

Home and Ask accept cross-library questions such as “List brands targeting DTC.” Titan can screen the pitch library separately from historical public-company filings. Shift handover groups camera alerts from an eight-hour review window and lets the supervisor save the complete brief. To check these workflows in the browser, run `node video/capture/verify-corpus.mjs` from the repository root.
