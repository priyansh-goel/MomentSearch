# MomentSearch hackathon PRD

Last updated: Dec 10, 2026 (Live added)

## TL;DR

MomentSearch is a self-hosted video intelligence database for anyone with more video than time to watch it: Creators and media agencies with years of uploads, and businesses with cameras on a shop floor, warehouse, or factory line. Paste a link or drop a file, then ask a question, or point a camera at the floor and get alerts. MomentSearch retrieves the exact moments and writes an answer that cites them. Every action is metered live into Stripe and lands on a real usage invoice.

- **Pitch line:** Ctrl+F for video, billed like electricity.
- **Hero demo:** a Creator asks "what camera did I start with, and why did I switch?" The matching clips appear in about a second, then a written answer streams in with citations that jump to the exact second.
- **Second demo, same infrastructure:** Live, told as a factory floor. Up to 5 phones become cameras by scanning one QR code (the audience adds theirs). YOLO watches every frame for phone use and other rules, alerts fire in about a second, and every watched minute is billed through the same Stripe meters, credit, and 402 spend cap.
- **Stripe is the star:** 6 meters, $5 of free credit that burns down live, top-ups through Checkout, a receipt on every answer, a usage ledger that reconciles against Stripe on screen, and a test clock that fast-forwards to a finalized invoice.
- **Runs on one 24 GB MacBook:** Qdrant, EmbeddingGemma 2, Whisper, and a local video-language model. No third-party AI APIs.

## Build status (Dec 10)

All of P0 is built and runs on the Mac, and 4 of the 6 P1 items too. Live camera monitoring was added on Dec 10 as a second demo on the same stack (see the next section). Indexing, asking, and every Stripe step have been tested end to end against our Stripe sandbox. What's left is mostly the human part: rehearsals, a recording, slides, and two quick calls on Stripe and consent.

**Verified end to end**

- Creating an account (staged with `stage_demo.py`; there's no signup page) makes the Customer, a subscription with every metered price, and the $5 credit grant in about 4 seconds.
- A YouTube link is downloaded, indexed, and billed once when it's ready.
- Ask shows clips first, then a streamed answer with citations that play the clip at the exact second. "Clips only" and clip export work, and a repeat export the same day is free.
- When credit runs out, the API returns 402. A $10 top-up in Checkout with the 4242 test card becomes a paid credit grant, and the new balance shows in the app and on Stripe.
- The Billing page shows ledger vs Stripe "In sync", the invoice preview, invoices, and the event log. The Customer Portal opens and returns, and a card can be saved through Checkout.
- Fast-forward advances the test clock and finalizes an invoice with credits applied. It takes 35 seconds to 3 minutes.
- Offline beat: switch the network off, keep asking, switch it back on, and every usage event reaches Stripe exactly once.
- Agency beat: one question searches all 3 clients' footage in one ranking, labels each clip by client, and bills the agency. Each client gets its own invoice.
- Live: a camera stream raises alerts with snapshots, each watched minute becomes a `live_minutes` usage row and a Stripe meter event, and Stripe's upcoming invoice shows the Live line. Running out of credit mid-stream cuts the camera off with the 402 top-up card.
- Automated checks: 47 unit tests and a 15-step end-to-end smoke test (`server/scripts/e2e_smoke.py`) pass.

**Measured on the Mac (24 GB)**

| What | Target | Measured |
| --- | --- | --- |
| Indexing speed | At least 10x real time | 10-14x, download included. A 15.7-minute video takes 65 seconds |
| Retrieval | p95 under 1 second | p95 28 ms on the bench index |
| Answer, first words | Within 3 seconds | 2-3 seconds. About 4 seconds right after a video finishes indexing |
| Answer, complete | Within 20 seconds | 4-6 seconds, writing about 50 tokens a second |
| Memory | About 12 GB | About 12.6 GB: API 7.9 GB, worker 4 GB idle (11 GB peak while indexing), Qdrant 0.7 GB |
| Live detection | Smooth enough to demo | 8 frames a second, 21-36 ms per frame end to end. Alerts open within about a second |

**P1 status**

| Item | Status |
| --- | --- |
| Agency workspaces | Done |
| Pick your clips | Done. Untick clips and re-answer from the ones you kept |
| Question history | Done, with each answer's receipt |
| Usage alert at 200 minutes | Not built. The webhook handles `billing.alert.triggered`, but no alert is created with the account |
| Offline beat | Done |
| Cross-language | Partly. Whisper detects Hindi and Hinglish, and search handles Hindi words, but it isn't tested on real Hindi footage |

P2 items aren't started.

**What changed from the plan**

- Answers send 4 frames per clip at 448 px, not 8. They also use only clips that score at least 80% of the top clip, up to 5. That gave cleaner citations and faster first words.
- Qwen3.5 runs inside the API process through mlx-vlm, not as a separate mlx-vlm server.
- If an answer sentence has no citation, it gets the clip it plainly came from. Sentences that match no clip stay uncited.
- A video another account already indexed is reused with the same vectors, so there's no reprocessing, and it's still billed to the new account. That's what makes staging and the agency setup fast.
- Agency search runs as one query across every client, because scores from separate searches can't be compared.
- The API keeps the answer model warm in memory with a 190 ms read every 15 seconds. Without it, macOS swapped the model out while the worker indexed, and the next answer took about 12 seconds to start.
- Paid credit arrives three ways: the webhook, an events poller, and the Checkout success page. The Checkout Session ID dedupes them, so top-ups work without a public webhook URL.
- The console pages are Home, Ask, Library, Clips, Live, Billing (overview, usage ledger, invoices, events), Clients for agencies, and Settings with the demo presets.
- The Developers section (API keys, API docs, request logs) and the top bar Docs link are gone from the console. The `/v1` API still takes bearer keys.
- Signup is gone. Accounts are staged with `stage_demo.py` and picked from the account switcher or Settings. `POST /v1/accounts` and `POST /v1/console/signup` were removed.

**Staged for the demo** (`server/scripts/stage_demo.py`)

| Preset | Account | State |
| --- | --- | --- |
| demo | Review Studio | 22 videos (237 minutes) from MKBHD, carwow, and Short Circuit. $0.042 of credit left, and 8 past answers in its history |
| backup | Review Studio (backup) | Same library, with the test clock already advanced to a paid invoice |
| agency | Northstar Media | 3 client Creators (MKBHD, carwow, Short Circuit), each its own Stripe customer. Clean history |
| fresh | New Creator | Empty, with the $5 free credit |
| business | Apex Components | The Live demo account: no videos, $5 of credit, billed by the watched minute. Opens on /live |

Every rehearsal question on the demo account spends $0.022 of its credit. Run `uv run python scripts/stage_demo.py demo --new` from `server/` the morning of the final to get a clean copy at $0.04.

**Left before the final**

- [ ] Rename the Stripe sandbox business from "New Business" to "MomentSearch" in the Dashboard: Settings → Business → Public details. Stripe's API can't rename your own account.
- [ ] Settle the consent question for the staged footage (see Open questions).
- [ ] Pick the final 3 demo questions.
- [ ] Record the full demo as a fallback video.
- [ ] Rehearse the script 5 times with a timer.
- [ ] Make the architecture and pricing slides.
- [ ] Re-stage the demo account with `demo --new` the morning of the final.
- [ ] Start the stack with `server/scripts/run.sh demo` (production console: no dev badge, every page ready on the first click, public link up), then run `uv run python scripts/preflight.py` from `server/` until it says all clear. It's read-only and spends nothing.
- [ ] Rehearse the Live beat at the venue with real phones: check `run.sh status` shows the link, scan the code with your phone, then have 4 more phones join from the full-screen code, on mobile data. Check the wall stays at about 8 fps per camera. Know where "Add sample feed" is in case the room is slow to scan.
- [ ] Bring a hotspot for the Mac, and keep the watch list empty on Apex.
- [ ] Turn the public link off after judging: `server/scripts/run.sh stop` (or `run.sh stop link` to keep the stack up).

## Live camera monitoring (added Dec 10)

The same stack, pointed at a live camera instead of a video library. It's for any business with a room to watch: an exam hall, a shop counter, an office, a warehouse, a factory line.

**How it works**

- Up to 5 cameras ("feeds") per account: the presenter plus a few audience phones. The Live page shows one add-a-camera QR code, and "Add a camera" puts it full screen for a room to scan, with a bar that fills as phones join. Any phone that scans it becomes a feed (Camera 1 to 5) and is told which one ("You're Camera 3, look for it on the big screen"). A feed stays until someone removes it: if the phone goes back or locks, the feed waits (unbilled), and scanning again picks the same feed back up. A 6th phone is told all 5 are in use. The Mac's own camera isn't used.
- "Add sample feed" adds a camera that plays a short recorded clip on a loop, one camera per click, for when fewer people scan than hoped. On the wall it looks and behaves like any phone: same rules, alerts, clips, and per-minute billing, and it plays until removed. Each click picks a clip the wall isn't already showing: a man at a desk picking up his phone (Phone use, every few seconds), a workshop coffee (Drink in view), a hand texting (Phone use), a backpack (Bag in view). The clips are free Pexels stock footage (`server/momentsearch/assets/sample_cameras`, credits in its CREDITS.md); drop another .mp4 in that folder to add one.
- The wall shows the selected camera large with the others around it (two beside it, a row of three under it). Every catch is heard and seen: each new alert plays its own chime (alerts that land together play 0.18 s apart, through a limiter so a pile-up gets loud without distorting) and flashes the edge of the whole screen. Flashes stay at least 400 ms apart, under the 3-a-second line where flashing can trigger seizures, and don't show with reduced motion. "Sound off" mutes the chimes; the flashes stay.
- Each camera streams JPEG frames over a WebSocket. A new camera copies Camera 1's rules, apart from its restricted area.
- Every alert is saved with its snapshot, camera, and how long it lasted. The Live page lists the cameras and keeps an alert log (filter by camera, download as CSV).
- **One product: every alert is recorded.** A clip runs from 4 s before the alert until 1.5 s after it clears (20 s at most; overlapping alerts on one camera share a clip). It lands in the Library as a video from that camera ("Phone use at 10:05:33 PM", Camera 1), is indexed like an upload (under a second for a 10 s clip), and Ask can find it: "when did someone use a phone?" No new meter: the clip bills indexing minutes when it's ready (0.2 min for a 10 s clip) and storage while it's kept. From an alert you can play the clip, open it in the Library, or "Find moments like this" across every camera in Ask.
- The API runs YOLO26s on the Mac's GPU on the newest frame, about 8 a second, and checks the alert rules. Custom watch words ("hard hat", "safety vest") use YOLOE, an open-vocabulary YOLO, on every other frame.
- A rule must match on 2 of the last 4 frames to open an alert, and must be clear for 2 seconds to close it. Each alert saves a snapshot with the boxes drawn on it.
- The console shows the picture with boxes, a banner and chime for each new alert, the alert timeline with snapshots, and the meter.

**Alert rules** (each camera has its own copy; all can be switched on and off live)

| Rule | Fires when |
| --- | --- |
| Phone use | A phone is in view (40% confidence or more). Says when it's in someone's hand |
| Person in restricted area | A person overlaps an area you drag on the picture by 30% or more (off by default) |
| Too many people | More people than the limit, 3 by default |
| Left unattended | Nobody in view for a while (off by default, 10 seconds) |
| Drink in view | Bottles, cups, or glasses |
| Bag in view | Backpacks, handbags, or suitcases |
| Blade in view | Knives or scissors, 60% confidence or more |
| Watch list | Anything you type, up to 6 words (off by default) |

**Billing**

- New meter `live_minutes` at $0.01 per watched minute, with its own Stripe product and price. Subscriptions made before it existed get the price added the first time the account starts a camera.
- Minutes count only while frames arrive. Each full minute writes one usage row (`use_live_<session>_<n>`) and so one Stripe meter event. Stopping rounds the last part-minute up to 0.1, the same rule as indexing.
- Before each new minute the credit is checked. With no card and no credit for the next minute, the camera is cut off and the console shows the 402 top-up card. Starting a camera needs the first minute covered.
- A restart of the API bills what was watched and closes the session.

**Capacity** (measured Dec 10 on this Mac, an M5 Pro, with real phone footage firing alerts and saving clips): 5 cameras held 8 frames a second each, locally and through the public link, with 17 ms detection and about 50% API CPU. One detection runs at a time for all cameras, so the ceiling is about 7 cameras at full speed; past that each camera gets fewer frames (choppier boxes, alerts a beat later), nothing breaks. The real limit on stage is the network: each phone uploads about 2 to 4 Mbps, so 5 phones send 10 to 20 Mbps into the Mac. Ask the audience to use mobile data, and put the Mac on its own hotspot. Watch words run a model about 6 times slower and every new camera copies them, so keep the watch list empty when the audience joins.

**Public link.** `server/scripts/run.sh start` (and `demo`) always shares the console through Tailscale Funnel at `https://priyanshs-macbook-pro.tail28e146.ts.net`, with the API under `/api` on the same origin. Phones need https to open the camera, so this is also what makes the phone QR code work from anywhere. The link is public while it's on, and internet scanners find it within minutes. A full `run.sh stop` takes it down with the stack; `run.sh stop link` turns off just the link.

**Demo beat: the factory floor (about 60 seconds, after the Stripe beat or as its own pitch).** Load the business preset (Apex Components, a parts maker). The Live page opens on a big QR code: scan it with your phone, which becomes Camera 1, the line camera. Click "Add a camera" to put the code full screen and ask the audience to scan it: their phones fill the wall as Cameras 2 to 5, and each phone says which camera it is. Hold up a phone in front of the line camera: the box goes red, the banner reads "Phone use, 1 phone in view, in someone's hand", and the chime plays. Out in the room, any audience phone that sees a phone flashes red on its own screen. A bottle or a bag sets off "Drink in view" or "Bag in view". Then point at the meter: watched time, minutes billed, and usage rows sent to Stripe, the same meters and credit as the video product. Open an alert: its clip plays, it's already in the Library, and "Find moments like this" searches every camera in Ask. Remove a camera, and show the Live line on the Billing page's upcoming invoice.

**Fallback.** If few people scan, click "Add sample feed" once per empty slot: four sample cameras fire about 10 alerts in 40 seconds between them, enough for the noise wall. `server/scripts/live_feed.py --preset business --video <file>` still streams any video file into a session from the command line.

## Hackathon context

MomentSearch is a personal entry in the Usage-Based track at the [Stripe x The Product Folks "Make it count"](https://luma.com/wbf978ej) final in Delhi NCR on Dec 12.

- **Judging criteria:** originality, depth of Stripe usage, working demo, and real-world use.
- **Usage-Based track scope:** Billing, Metronome, credits and top-ups.
- **Prizes:** $6,000, $3,200, and $1,550.

**Constraints**

- Compute is a single Apple Silicon Mac with 18-24 GB RAM. There's no cloud GPU.
- Billing runs on Stripe Meters in our Stripe sandbox.
- The pitch format isn't known yet, so we design for a live pitch and keep a recorded fallback.

**Decisions**

- One index. There's no skim/deep split.
- Three local models: EmbeddingGemma 2 for retrieval, Whisper for transcripts, and Qwen3.5 (a video-language model) for answers.
- The answer model runs only when someone asks, never during indexing. That keeps indexing fast and the index single.
- Flat per-unit prices with no tiers, plus $5 of free credit.
- Ingest takes the easiest route: yt-dlp for every link, plus MP4 upload.

## Problem and why this doesn't exist yet

Video is the biggest pile of data most Creators, media agencies, and camera-heavy businesses own, and it's almost impossible to search. Editors still scrub timelines by hand to find a 10-second moment for a Short, a sponsor reel, or a client campaign.

- **Agencies feel it most.** They hold footage from many Creators and get briefs like "every time any of our Creators unboxed a phone."
- **Hosted video AI is a black box.** It's closed, cloud-only, and hard to predict what one question will cost.
- **Open models only just caught up.** [EmbeddingGemma 2](https://huggingface.co/google/embeddinggemma-2) puts text, images, video, and audio in one vector space with 740M parameters, under Apache-2.0. Small video-language models like [Qwen3.5](https://huggingface.co/Qwen/Qwen3.5-9B) can now watch clips and answer questions. Both run on a laptop.
- **The missing piece is the business layer.** Nobody offers a managed, pay-per-use video database where every action has a visible price. Metering several usage types without double billing or lost usage is hard plumbing, and Stripe Meters make it doable.

So the "why doesn't this exist" answer is timing. The models got small enough to run on a laptop, and the billing plumbing got easy enough to sell it honestly by the minute.

## Users and the hero demo story

Two kinds of customer pay: Creators, and the media agencies that manage them. They use the same API. Agencies just hold more footage across more clients.

| User | Job to be done | What they pay for |
| --- | --- | --- |
| Creator or their editor | Find the exact moment for a Short, a sponsor reel, or a callback, and get quick answers about their own back catalog | Indexing, storage, retrievals, answers, and clips on their own channel |
| Media agency | Search every client Creator's footage for a brand brief, get a summary with proof, and pull clips fast | All clients' usage, with a per-client breakdown. In P1, a separate invoice per client |

**The hero story.** A Creator, with their consent, connects a channel of 20-40 videos (5-10 hours). They ask questions in one box. The matching clips show up first, then a written answer that cites them, and every citation plays its clip at the exact second. If P1 agency workspaces ship, a short agency beat follows: one question across 3 Creators, then 3 separate Stripe invoices.

## Scope

P0 is the full product the demo runs on. P1 adds depth once P0 is solid, and P2 is for spare hours.

**P0: the product**

1. Creating an account makes a Stripe Customer, a subscription with every metered price, and a $5 promotional credit grant.
2. Ingest takes any link yt-dlp supports or an MP4 upload, through one code path. That covers YouTube videos, channels, and playlists, plus most other video sites.
3. Indexing cuts video into 8-second segments, embeds each one with EmbeddingGemma 2, transcribes with Whisper, and writes to Qdrant.
4. **Retrieve:** a plain-words question returns ranked moments with timestamp, thumbnail, and transcript snippet.
5. **Answer:** Qwen3.5 watches the top moments and writes an answer that cites each one, streamed word by word.
6. **Ask page:** one box that shows both steps live. Clips appear first, then the answer streams under them, with a receipt for each.
7. Clip export gives an MP4 of a moment.
8. A usage ledger feeds Stripe meter events idempotently.
9. A live credit balance shows the $5 burning down as you work.
10. Top-ups work through Checkout: a payment becomes a paid credit grant.
11. A spend cap: when credit runs out and no card is saved, billable calls return HTTP 402 with a top-up link.
12. A Billing page shows ledger vs Stripe per meter, the upcoming-invoice preview, credit balance, and the meter event log.
13. Every API response shows its own cost, using prices read from Stripe.
14. A test clock fast-forwards to a finalized invoice, with credits applied, and a hosted invoice link.
15. The Customer Portal handles invoices and payment methods.
16. A Stripe-style REST API with bearer API keys.

**P1: depth**

1. Agency workspaces: one Stripe Customer per client Creator, a separate invoice per client, and a rollup view for the agency.
2. Pick your clips: untick retrieved clips and re-answer from only the ones you kept.
3. Question history in a sidebar, with each past answer's receipt.
4. A usage alert at 200 indexed minutes (80% of the free credit) via Stripe billing alerts, shown as a banner.
5. Offline beat: pull the network, keep asking, reconnect, and the ledger catches up with zero double billing.
6. Cross-language check: ask in English, find and answer from a moment spoken in Hindi.

**P2: spare hours**

- A live webcam source that indexes the pitch itself ("when did the judge laugh?").
- Pay-per-question for AI agents through Stripe's Machine Payments Protocol.

**Out of scope**

- Captioning every segment at index time. The answer model runs only on the clips a question retrieves.
- Multi-turn chat. Each question stands on its own.
- Indexing tiers and tiered pricing.
- Metronome, Stripe Connect payouts, SSO, and production-grade auth.
- Live RTSP camera feeds and mobile apps.

## 3-minute demo script

The demo makes one point twice: you can ask anything about hours of video and get a cited answer in seconds, and every step is billed honestly through Stripe. The library is indexed ahead of time (22 videos, about 4 hours, from MKBHD, carwow, and Short Circuit), and the account is staged so only $0.04 of the $5 credit is left.

1. **0:00-0:15, hook.** "Creators and agencies sit on hundreds of hours of footage with no way to search it." Show the channel.
2. **0:15-0:30, the account.** The meter strip shows the $5 free credit from Stripe, almost all used by yesterday's indexing.
3. **0:30-1:05, top-up.** Paste one new video: MKBHD's Framework 13 Pro review (`youtube.com/watch?v=_xjxwl1zLMc`, 12.8 minutes, the "Try" link in the Add video dialog). It needs $0.26 and only $0.04 is left, so the API answers "402: top up to continue." Top up $10 in Checkout with the 4242 test card. Checkout asks for a name and a full billing address (street, city, PIN, state), so have one ready. Stripe adds a paid credit grant, indexing starts, and the meter ticks like a taxi meter.
4. **1:05-1:50, ask.** Type one of the staged questions, for example "What changed with the Samsung Z Fold 8 hinge?" Clips appear in about a second. The answer streams under them with citations. Click a citation and the clip plays at the exact second. The receipt reads: retrieval $0.002 plus answer $0.02. Then switch to "Clips only," search "a supercar on the road," and export one clip.
5. **1:50-2:40, Stripe.** The Billing page shows "In sync" and the invoice preview, then the same customer appears in the Dashboard. Click "Fast-forward to month end." The test clock advances, and a finalized invoice appears with 5 usage lines and the credits applied.
6. **2:40-3:00, close.** "All of this runs on this laptop. Only Stripe needs the internet." Creators today, agencies next.

**Fallbacks:** a recorded run of the full script (not made yet), pre-indexed data (done), past answers in the demo account's history (done), and a backup customer whose test clock is already advanced (done).

## Product requirements

The engine does five things: ingest, index, retrieve, answer, and clip. Each finished action writes exactly one usage row, and credits decide whether the next action may start.

**Ingest**

- One code path: yt-dlp for every link, so YouTube videos, channels, and playlists work, and so do most other video sites. MP4 upload covers everything else.
- Channels and playlists take the latest N videos (default 10, max 50). Downloads are 720p MP4.
- We only index footage the Creator owns or has cleared, because bulk downloading otherwise breaks platform terms.
- Job states: queued, downloading, indexing, ready, failed. Each video shows a progress percentage.

**Index**

- Cut each video into fixed 8-second segments.
- Embed each segment as video plus audio with EmbeddingGemma 2, giving one 768-dimensional `moment` vector. Start with 8 frames per segment and tune on the demo footage.
- Transcribe with Whisper, keeping word timestamps. Embed each segment's transcript, plus 4 seconds of context on each side, as text with the same model, giving a `speech` vector.
- Also index the transcript as BM25 text, so exact words and names always match.
- Save the middle frame as the thumbnail.
- **Bill only on success.** One usage row per video when it reaches ready, with value = minutes, rounded up to 0.1.
- Target speed is at least 10x real time on the Mac. Measured: 10-14x, download included.
- A video another account already indexed is reused (same vectors, no reprocessing) and still billed to the new account.

**Retrieve**

- Input: index, question, optional video filter, and limit (default 10).
- Embed the question once, then fuse 3 signals with reciprocal rank fusion: `moment`, `speech`, and BM25.
- Merge neighboring hits from the same video into one moment when the gap is 4 seconds or less. Allow at most 3 moments per video.
- Output per moment: a number for citing, video, start and end seconds, score, thumbnail, transcript snippet, and a play URL with a time fragment.
- p95 latency under 1 second with 10 hours indexed. Measured: p95 28 ms on the bench index.
- An agency searches all its clients in one query, so their clips rank together. Each moment is labeled with its client.
- Each retrieval writes 1 usage row.

**Answer**

- Input: the question plus up to 5 moments, either the ones the user kept or the retrieved clips that score at least 80% of the top clip.
- For each moment, send 4 frames at 448 px plus its transcript to Qwen3.5, along with the question. We started at 8 frames and cut to 4 after testing.
- The prompt rules: answer only from these clips, cite every claim as [n], and say plainly when the clips don't contain the answer. Don't move a fact from one product's clip onto another product, and keep the speaker's hedges ("claimed," "rumored").
- If a sentence comes back without a citation, it gets the clip it plainly came from. Sentences that match no clip stay uncited.
- Answer in the language of the question. Stream it word by word.
- Targets on the Mac: first words within 3 seconds, full answer within 20 seconds. Measured: first words in 2-3 seconds, full answer in 4-6 seconds.
- One usage row when the answer finishes. A failed or cancelled answer isn't billed.

**Ask page**

- One input box with a mode switch: "Answer" (the default) or "Clips only."
- **Step 1, retrieve:** clip cards appear within about a second, numbered [1] to [5].
- **Step 2, answer:** the answer streams under the cards. Each [n] is a chip that plays its clip at the exact second and highlights its card.
- **Receipt:** under each answer, the retrieval cost, the answer cost, both ledger IDs, and credit left.
- If credit runs out, the box shows the 402 message with a "Top up" button instead of an error.

**Clip**

- Export an MP4 of a moment with 1 second of padding, re-encoded so it starts on the exact frame.
- Each new export writes 1 usage row. The row ID is a hash of account, video, start, end, and day. A repeat download the same day reuses it, so Stripe dedupes it and it's free.

**Credits and spend cap**

- Every new account gets a $5 promotional credit, about 250 minutes of indexing.
- The live balance is all credit grants minus this period's ledger cost. Stripe applies credits only when the invoice finalizes, so the live number is ours. We cross-check it against Stripe's credit balance summary.
- Before a billable action, estimate its cost. For indexing that's duration times price, and for an ask it's one retrieval plus one answer. If the estimate is more than the balance and no card is saved, return HTTP 402 with a top-up link.
- Top-up packs are $10, $25, or $50 through Checkout.
- Saving a card lifts the cap. Usage beyond the credit is then invoiced normally.

**Console**

- Pages: Home, Ask, Library, Clips, Billing (overview, usage ledger, invoices, events), Clients for agencies, and Settings with the demo presets.
- A meter strip runs across the top of every page. It shows live counts for all 5 meters, month-to-date dollars, and credit left.

**Non-functional**

- Everything runs on one Mac and works offline, except Stripe calls.
- Auth is API keys plus a demo account switcher. No real login.

## Stripe billing design

Five Stripe Meters sit on one subscription, and Stripe credit grants pay for usage first. Our own usage ledger feeds the meters through an idempotent outbox, so every unit is billed exactly once and we can prove it on screen.

```mermaid
flowchart LR
  subgraph Mac["On the Mac"]
    A["Ask, retrieve, or answer<br/>API returns results and their cost"] --> B["Usage row<br/>saved in the same commit as the work"]
    B --> C["Outbox flusher<br/>every 2 s, retries on failure"]
    B --> P["Billing page<br/>ledger vs Stripe, shows In sync"]
    W["Webhook handler<br/>invoice events into the event log"] --> P
  end
  subgraph Stripe
    E["Meter event<br/>deduped by row ID, so retries are safe"] --> M["Meter<br/>sums usage per billing period"]
    M --> I["Invoice<br/>preview every 10 s, final at month end"]
  end
  C --> E
  M -->|event summaries| P
  I -->|webhooks| W
```

The usage row is the source of truth. Stripe dedupes on its ID, so a retry never bills twice, and the Billing page checks both sides every 30 seconds.

**Meters**

| Meter event name | Aggregation | Unit | Emitted when |
| --- | --- | --- | --- |
| `video_minutes_indexed` | sum | Minute of video | A video reaches ready |
| `storage_gb_months` | sum | GB-month | Every hour: current GB divided by 730 |
| `retrievals` | sum (value 1) | Retrieval | Each retrieval, including the one inside an ask |
| `answers_generated` | sum (value 1) | Answer | Each finished answer |
| `clip_exports` | sum (value 1) | Clip | Each new MP4 export |

Storage uses hourly snapshots summed, not the `last` formula, because `last` bills the final value of the period rather than true GB-months. Meters can't be edited after creation (only the name), so the setup script gets them right once.

**One-time setup** (`scripts/stripe_setup.py`, safe to re-run)

- 6 meters via `POST /v1/billing/meters`, mapped to the customer by Stripe customer ID, value read from `payload.value`. The sixth, `live_minutes`, came with Live.
- 6 products, each with one metered USD monthly price: `recurring.usage_type=metered`, `recurring.meter`, and `unit_amount_decimal` for sub-cent prices. One product per meter keeps invoice lines readable.
- A "Credit top-up" product with 3 one-time prices: $10, $25, and $50.

**Per account when it's created**

- A Customer and a Subscription with every metered price item.
- A $5 promotional credit via `POST /v1/billing/credit_grants`, with `category=promotional` and `applicability_config.scope.price_type=metered`.
- `collection_method=send_invoice` until a card is saved, so invoices get a hosted payment page. Saving a card through Checkout setup mode or the Portal switches it to `charge_automatically`.
- The demo customer is created on a test clock.

**Sending usage**

- The action and its usage row commit in the same SQLite transaction. The row ID is a UUID, or a hash for clips.
- An ask writes two rows, one retrieval and one answer, so the receipt and the invoice both show each step.
- A flusher runs every 2 seconds and calls `POST /v1/billing/meter_events` with `identifier` set to the row ID. Stripe dedupes on it, so retries never double-bill.
- One call at a time per customer and meter, because that's Stripe's concurrency limit. Failures retry with backoff.
- We use v1 meter events. The v2 high-throughput stream is live-mode only, and v1 easily covers our volume.

**Credits and top-ups**

- **Top-up:** `POST /v1/checkout/sessions` with `mode=payment` and the pack's price. When `checkout.session.completed` arrives, create a `credit_grants` with `category=paid` for the same amount. The Checkout Session ID is the idempotency key, so a retried webhook never grants twice.
- **Live balance:** grants minus this period's ledger cost, cross-checked with `GET /v1/billing/credit_balance_summary`.
- **Spend cap:** Stripe applies credits only when the invoice finalizes and has no hard cap, so the app enforces the cap itself and returns HTTP 402.

**Showing it**

- **Reconciliation:** every 30 seconds, call `GET /v1/billing/meters/{id}/event_summaries` and compare with ledger totals. The UI shows "In sync" or "Stripe catching up (n pending)." Stripe processes events asynchronously, so the UI leads with our ledger and uses Stripe as confirmation.
- **Live invoice:** `POST /v1/invoices/create_preview` on Billing page load, then every 10 seconds.
- **Prices come from Stripe:** read the Price objects at startup and cache them for 5 minutes. Change a price in the Dashboard and the in-app cost changes too.
- **Test clock:** "Fast-forward" calls `POST /v1/test_helpers/test_clocks/{id}/advance` to just past period end. Then `invoice.created` and `invoice.finalized` fire, and we show the hosted invoice URL with credits applied. For test-clock customers, meter events and credit grants are stamped with the clock's frozen time. Verify this in M1.
- **Portal:** `POST /v1/billing_portal/sessions` for invoices and payment methods.

**Webhooks:** `checkout.session.completed`, `invoice.created`, `invoice.finalized`, `invoice.paid`, `invoice.payment_failed`, and in P1 `billing.alert.triggered`. Meter errors arrive as thin events (`v1.billing.meter.error_report_triggered`, `v1.billing.meter.no_meter_found`) and go into the event log.

**Corrections:** `POST /v1/billing/meter_event_adjustments` cancels an event within 24 hours, for example a failed export we already billed.

**Why Meters, not Metronome:** the track names Metronome, and Stripe now recommends it for new usage-based builds. Meters are GA, work in our sandbox today, and cover everything this product needs. All billing calls sit behind one `BillingProvider` interface, so moving to Metronome later is a swap. Keep this answer ready for judges.

## Pricing

Prices are flat per unit with no tiers, and every account starts with $5 of free credit. Our models run on hardware we own, so our extra cost per action is mostly electricity. We'll measure the real number in M1 for the margin slide.

| Item | Price |
| --- | --- |
| Indexing, per video minute | $0.02 |
| Retrieval, per 1,000 | $2 |
| Answer, each | $0.02 |
| Storage, per GB-month | $0.05 |
| Clip export, each | $0.01 |
| Live camera, per watched minute | $0.01 |
| Free credit | $5, about 250 minutes of indexing or 8 hours of live camera |
| Top-up packs | $10, $25, or $50 through Checkout |

One ask costs $0.022: a retrieval plus an answer. "Clips only" costs $0.002. A Creator with 100 hours of video pays about $120 once to index it, then about $2.50 a month to store it, assuming roughly 50 GB at 720p.

Prices live in Stripe, not in our code. Change one in the Dashboard and the app picks it up within 5 minutes.

## Architecture and tech stack

Everything runs on one 24 GB Mac: a Next.js console, a Python API and worker, Qdrant for the video, SQLite for the money, and three local models. Only Stripe calls and video downloads leave the machine.

```mermaid
flowchart TB
  subgraph Mac["MacBook, 24 GB"]
    UI["Console (Next.js)<br/>Library, Ask, Clips, Live, Billing<br/>live meter strip and credit balance"]
    API["API (FastAPI)<br/>ask, retrieve, answer, clips, credits<br/>402 when credit runs out"]
    WK["Worker<br/>download, segment, embed, index<br/>flushes the ledger to Stripe"]
    SQL[("SQLite<br/>ledger, jobs, accounts, credits, answers")]
    QD[("Qdrant<br/>every segment, 3 retrieval signals")]
    MOD["Local models<br/>EmbeddingGemma 2, Whisper turbo,<br/>Qwen3.5 for answers"]
    UI --> API
    API --> SQL
    API --> QD
    API --> MOD
    WK --> SQL
    WK --> QD
    WK --> MOD
  end
  STR["Stripe<br/>meters, credits, invoices, webhooks"]
  VID["Video sites<br/>YouTube and more, via yt-dlp"]
  API <-->|Checkout, previews, webhooks| STR
  WK -->|meter events| STR
  WK --> VID
```

The API answers requests and runs retrieval and answers. The worker does the slow indexing work. Both share Qdrant, SQLite, and the local models, and only Stripe calls and video downloads leave the machine.

| Layer | Pick | Why |
| --- | --- | --- |
| Console | Next.js, Tailwind, shadcn/ui | Fastest UI to build with AI coding tools |
| API and worker | Python FastAPI, plus a worker process polling a jobs table. Answers stream over server-sent events | The ML libraries are Python |
| Vector database | [Qdrant 1.20](https://github.com/qdrant/qdrant/releases) in Docker | Holds every segment. Named vectors, server-side BM25, and RRF fusion in one query |
| App database | SQLite in WAL mode | Accounts, jobs, answers, and the usage ledger. An action and its usage row must save together, which needs transactions |
| Ingest | yt-dlp for every link, ffmpeg for cutting | One code path for YouTube and most other video sites |
| Embeddings | [EmbeddingGemma 2](https://huggingface.co/google/embeddinggemma-2) via Hugging Face Transformers on the Mac's GPU (PyTorch MPS) | Text, image, video, and audio in one 768-dimensional space. 740M parameters, Apache-2.0, INT8/INT4 if needed |
| Speech-to-text | whisper-large-v3-turbo via mlx-whisper | Hindi and English with word timestamps, MIT license |
| Answers | [Qwen3.5-9B](https://huggingface.co/Qwen/Qwen3.5-9B) at 4-bit via mlx-vlm, inside the API process. Qwen3.5-4B on an 18 GB Mac | Takes video clips directly, Apache-2.0, strong video scores for its size |
| Billing | Stripe Billing Meters and credit grants via stripe-python | GA and works in our sandbox |

**Memory budget:** we estimated about 12 GB. Measured, it's about 12.6 GB: the API uses 7.9 GB (5.5 GB of it is Qwen3.5-9B), the worker 4 GB idle and up to 11 GB while indexing, and Qdrant 0.7 GB. That fits on 24 GB. The API keeps the answer model warm so macOS doesn't swap it out while the worker indexes. On an 18 GB Mac, use Qwen3.5-4B.

**Fallback models:** if EmbeddingGemma 2 is too slow or weak on the demo footage, switch to [Qwen3-VL-Embedding-2B](https://github.com/QwenLM/Qwen3-VL-Embedding). The Qdrant schema stays the same, because named vectors don't care which model filled them. If Qwen3.5-9B answers too slowly, drop to Qwen3.5-4B or 4 frames per clip. We decide both in M1.

**Reference build:** [NVIDIA's video search blueprint](https://github.com/NVIDIA-AI-Blueprints/video-search-and-summarization) is the closest open design to ours, so it's worth skimming for the chunking and answer logic.

## API spec

The API copies Stripe's own style: REST and JSON, bearer API keys (`ms_test_...`), and an `Idempotency-Key` header on every POST. Every billable response carries a `usage` object. When credit runs out and no card is saved, billable calls return HTTP 402 with a `topup_url`.

Ask, retrieve, and answer are the core. `ask` is the one-call version the Ask page uses. `retrieve` and `answer` are the two steps on their own, for developers who want control in between.

| Method and path | What it does | Meter it writes |
| --- | --- | --- |
| `POST /v1/ask` | Retrieve, then answer, in one call. Streams server-sent events: the moments first, then the answer | `retrievals` and `answers_generated` |
| `POST /v1/retrieve` | Question in, ranked moments out | `retrievals` |
| `POST /v1/answer` | Question plus moment IDs in, cited answer out. Streams | `answers_generated` |
| `POST /v1/indexes` | Create an index | None |
| `POST /v1/sources` | Add a link (anything yt-dlp supports) or an upload. Returns a job | `video_minutes_indexed`, when ready |
| `GET /v1/jobs/{id}` | Job state and progress | None |
| `POST /v1/clips` | Export an MP4 of a moment | `clip_exports` |
| `GET /v1/credits` | Live credit balance and grant history | None |
| `POST /v1/topups` | Create a Checkout Session for a $10, $25, or $50 pack | None |
| `POST /v1/portal` | Create a Customer Portal session | None |
| `GET /v1/usage` | Ledger totals, Stripe summaries, and invoice preview | None |
| `POST /v1/demo/fast-forward` | Demo only: advance the test clock. `GET` reports progress | None |
| `POST /v1/live/sessions` | Start a live camera. Returns the phone link and QR code. 402 if the first minute isn't covered, 409 if 3 are live | `live_minutes`, each watched minute |
| `GET /v1/live/join`, `POST /v1/live/join` | The account's add-a-camera link; a phone adds itself (or picks its feed back up) with it | `live_minutes`, each watched minute |
| `GET /v1/live/incidents` | The alert log across cameras, with snapshots and each alert's clip (a Library video) | Free |
| `PATCH /v1/live/sessions/{id}` | Change a camera's alert rules while it runs | None |
| `POST /v1/live/sessions/{id}/stop` | Stop and bill the last part-minute | `live_minutes` |
| `WS /v1/live/sessions/{id}/view` and `/publish` | Frames, boxes, alerts, and the meter out; camera frames in | None |

Also built: `POST /v1/sources/preview` (check a link and its cost without charging), `GET /v1/videos` and its transcript and retry routes, `GET /v1/clips`, `GET /v1/answers` (history), `POST /v1/answers/{id}/cancel`, `POST /v1/cards/setup` (save a card through Checkout), `GET /v1/invoices`, API key roll and revoke, and `POST /v1/webhooks/stripe`.

Example `POST /v1/ask` stream:

```text
event: retrieval
data: {"moments": [{"n": 1, "video_id": "vid_8f2a", "title": "My first camera setup", "start_s": 312.0, "end_s": 328.0, "score": 0.83, "thumbnail_url": "/thumbs/vid_8f2a/312.jpg", "transcript": "...this was the first camera I ever bought...", "play_url": "/media/vid_8f2a.mp4#t=312,328"}], "usage": {"meter": "retrievals", "cost_usd": "0.002", "ledger_id": "use_01J..."}}

event: answer.delta
data: {"text": "You started with the camera you show in your first setup video [1], "}

event: answer.delta
data: {"text": "and switched when you needed better low-light footage [2]."}

event: answer.done
data: {"citations": [1, 2], "usage": {"meter": "answers_generated", "cost_usd": "0.02", "ledger_id": "use_01K...", "credit_remaining_usd": "4.296"}}
```

Example 402 response when credit runs out:

```json
{
  "error": {
    "type": "insufficient_credit",
    "message": "This video needs $0.06 and $0.04 of credit is left.",
    "topup_url": "https://checkout.stripe.com/c/pay/cs_test_..."
  }
}
```

## Data model

Qdrant holds the video: one `segments` collection shared by all accounts through a tenant key. SQLite holds the money and the bookkeeping: accounts, jobs, credits, answers, and the usage ledger.

**Qdrant collection `segments`**

- **Point:** one 8-second segment, with a UUID as its ID.
- **Named vectors:** `moment` is the 768-dimensional EmbeddingGemma 2 vector of the segment's video plus audio. `speech` is the 768-dimensional vector of its transcript. `bm25` is sparse keyword scoring over the transcript.
- **Payload:** account_id (keyword index with `is_tenant`), index_id, video_id, start_s and end_s (float range index), transcript (full-text index), and thumb_path.
- One collection with a tenant key is Qdrant's recommended setup for many small tenants. Big tenants can move to their own shards later with no schema change.

**SQLite tables**

| Table | Key columns | Purpose |
| --- | --- | --- |
| `accounts` | id, name, stripe_customer_id, stripe_subscription_id, test_clock_id, has_card | One row per paying account |
| `api_keys` | id, account_id, hashed_key, created_at | Bearer keys, stored hashed |
| `indexes` | id, account_id, name | Groups videos for retrieval |
| `videos` | id, index_id, source_url, title, duration_s, size_bytes, status, error | One row per ingested video |
| `jobs` | id, video_id, state, progress, attempts | Worker queue |
| `answers` | id, account_id, question, answer_text, cited_segment_ids, model, retrieval_usage_id, answer_usage_id | Each answer with its receipt, for history and the cached demo fallback |
| `usage_events` | id (also the Stripe `identifier`), account_id, meter, value, cost_usd, occurred_at, status (pending, sent, failed), stripe_error, sent_at | The ledger and outbox |
| `credit_grants` | id, account_id, stripe_credit_grant_id, amount_usd, category (promotional, paid), checkout_session_id | Mirror of Stripe grants, for the live balance |
| `clips` | id, video_id, start_s, end_s, path, usage_event_id | Exported MP4s |
| `price_cache` | meter, stripe_price_id, unit_amount_decimal, fetched_at | Prices read from Stripe |
| `live_sessions` | id, account_id, name, source (browser, phone), status, rules_json, active_s, billed_s | One row per live camera session |
| `live_incidents` | id, session_id, rule, title, detail, severity, started_at, ended_at, peak_conf, snapshot, video_id | Each alert with its snapshot and its clip (`videos.source_kind='live'`) |

Also built: `invoices` (mirror of Stripe invoices), `stripe_events` (the event log, from webhooks and the poller), `reconcile` (ledger vs Stripe checks), `idempotency` (stored responses for `Idempotency-Key`), and `kv` (demo presets and flags). Agency clients are accounts with a `parent_account_id`.

## Build order

The build runs in 5 milestones, and each ends at a gate you can test. Nothing in a milestone starts until the previous gate passes, so a broken foundation never hides under new features.

```mermaid
flowchart TB
  M1["M1: Prove it<br/>3 models on Mac, test clock, demo footage"] --> G1{{"Gate 1: models fast enough, invoice shows usage"}}
  G1 --> M2["M2: Engine<br/>ingest, retrieve, answer, Ask page"] --> G2{{"Gate 2: link in, cited answer out"}}
  G2 --> M3["M3: Billing<br/>meters, credits, 402 cap, top-ups"] --> G3{{"Gate 3: all usage in Stripe, 402 and top-up work"}}
  G3 --> M4["M4: Console<br/>Billing page, receipts, Portal"] --> G4{{"Gate 4: script runs end to end"}}
  G4 --> M5["M5: Demo<br/>staged account, P1, recording, 5 rehearsals"] --> F(["Final, Dec 12: two clean runs plus a recording"])
```

Each gate is a test, not a date. M1 comes first because it proves the riskiest parts: model speed on the Mac, and test clocks working with meters and credits.

**M1: prove the risky parts**

- [x] EmbeddingGemma 2 runs on the Mac and embeds an 8-second segment. Measure segments per second.
- [x] Whisper turbo transcribes a 10-minute Hindi or English video. Measure speed. English measured; Hindi wasn't tested on real footage.
- [x] Qwen3.5 answers a question from 5 clips via mlx-vlm. Measure time to first words and to a full answer.
- [x] 5 test questions retrieve the right moments in 1 hour of demo footage. The right video ranked first on the bench questions.
- [x] Stripe sandbox: a meter, a price, a meter event, and a credit grant all show up in `create_preview`.
- [x] Test clock: put a customer on a clock, send events stamped with clock time, advance it, and get a finalized invoice with usage minus credit.
- [ ] Get the Creator's consent and download the demo channel. Downloaded MKBHD, carwow, and Short Circuit; consent is still open.

**M2: the engine**

- [x] Repo scaffold: Next.js, FastAPI, SQLite, and Qdrant via docker-compose.
- [x] Ingest worker: download, segment, embed, transcribe, and write to Qdrant.
- [x] Retrieve endpoint with 3-signal fusion and moment merging.
- [x] Answer endpoint: clips into Qwen3.5, streamed answer with [n] citations.
- [x] Ask endpoint and Ask page: clip cards first, then the streamed answer, with citation chips that play the clip.
- [x] Clip export.

**M3: billing core**

- [x] Stripe setup script: 5 meters, prices, and the top-up product.
- [x] Account creation: Customer, subscription, and $5 credit grant.
- [x] Usage ledger, outbox flusher, and all 5 meters live.
- [x] Live credit balance, the 402 spend cap, and Checkout top-ups. Verified with a real test-card payment.
- [x] Webhook handler for Checkout, invoices, and meter errors, plus an events poller so nothing depends on a public URL.

**M4: console**

- [x] Billing page: ledger vs Stripe, invoice preview, credits, and event log.
- [x] Meter strip across the top of every page.
- [x] Receipt under every answer, with prices read from Stripe.
- [x] Fast-forward button, hosted invoice link, and Customer Portal.

**M5: demo hardening, then P1**

- [x] Pre-index the channel and stage the demo account at $0.04 of credit.
- [ ] Test 5 demo questions and keep the best 3. Several are tested and suggested in the app, and past answers sit in the history as a fallback. Picking the final 3 is still open.
- [x] P1 items in ranked order. 4 of 6 done; see Build status.
- [ ] Record the full demo as a fallback video.
- [ ] Rehearse the script 5 times with a timer.
- [x] README and architecture notes (`server/README.md`, `server/ARCHITECTURE.md`).
- [ ] Architecture slide and pricing slide.

## Risks and mitigations

The risks most likely to sink the demo are slow models on the Mac and surprises from test clocks combined with meters and credits. M1 exists to retire them.

| Risk | What we do |
| --- | --- |
| EmbeddingGemma 2 is slow or weak on the Mac | Try INT8 and fewer frames per segment. If it's still not good enough, switch to Qwen3-VL-Embedding-2B. Decide in M1 |
| Answers are slow on the Mac | Stream them, so words appear in seconds. Cap at 5 clips and 8 frames each. Drop to Qwen3.5-4B or 4 frames if needed |
| An answer states something the clips don't show | Answer only from retrieved clips, cite every claim, and say plainly when the clips don't contain the answer. Citations let anyone check in one click |
| Indexing is too slow for a live demo | Pre-index the channel ahead of time. Live ingest is one video under 3 minutes |
| Test clocks, meter events, and credit grants don't line up | Test in M1. Fallback 1: a threshold invoice via `billing_thresholds.amount_gte`. Fallback 2: a backup customer whose clock is already advanced |
| Stripe applies credits only at invoice time | The live balance comes from our ledger and is cross-checked against Stripe's credit balance summary |
| Stripe shows usage late on stage | The UI leads with our ledger. The Stripe column says "catching up" until it matches |
| yt-dlp gets blocked, or venue Wi-Fi fails | Download everything in advance and keep MP4 upload as a backup |
| Platform terms of service | Index only footage the Creator owns or has cleared |
| A question misses on stage | Test 5 questions and keep the best 3. BM25 on the transcript always catches exact words. Cached answers are the last fallback |
| Judges ask "why not Metronome?" | Give the prepared answer and show the `BillingProvider` interface |
| Billing alerts don't fire on test clocks | Demo alerts on a customer without a clock, or skip them. They're P1 anyway |
| macOS swaps the answer model out while a video indexes | Found in testing: the next answer took about 12 seconds to start. The API now keeps the model warm, so it starts in about 4 seconds even right after indexing |
| Rehearsals spend the demo account's staged $0.04 | Re-stage with `stage_demo.py demo --new` the morning of the final. It takes about a minute |
| Checkout asks for a full billing address on stage | Have a test name and address ready. The sandbox account is in India, so Checkout wants street, city, PIN, and state |

## Judging scorecard

Depth of Stripe usage is the criterion most teams will underplay, so that's where we go furthest. Each criterion has something judges can see, not just hear.

| Criterion | What earns it | Proof judges see |
| --- | --- | --- |
| Originality | Ask hours of video a question on a laptop, see the clips it used, and see what the answer cost | The Ask page: clips, then a cited answer, then its receipt |
| Depth of Stripe usage | 5 meters, credit grants, Checkout top-ups, an idempotent ledger with reconciliation, invoice preview, prices read from Stripe, webhooks, Portal, and a test clock invoice | The 402 and top-up moment, "In sync" on the Billing page, then the finalized invoice with credits applied |
| Working demo | Live ask, retrieve, and answer, live metering, and only Stripe needs the network | Citations that play clips at the exact second |
| Real-world use | Creators and media agencies already pay editors to find moments by hand, and factories and shops pay people to watch camera feeds | The 100-hour Creator bill, and per-client invoices for agencies in P1 |

## Open questions

- [ ] The demo and the agency beat are staged with MKBHD, carwow, and Short Circuit footage, all in English. Do we have their OK to show it on stage, or should we swap in footage we own or have cleared?
- [x] Should the $5 free credit expire? Decided: no expiry. The Billing page says so.
- [ ] What's the pitch format and length, once the rules are out?
- [ ] Which 3 questions do we ask on stage?

## Sources

- Stripe: [usage-based billing](https://docs.stripe.com/billing/subscriptions/usage-based), [recording usage](https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage-api), [configuring meters](https://docs.stripe.com/billing/subscriptions/usage-based/meters/configure), [billing credits](https://docs.stripe.com/billing/subscriptions/usage-based/billing-credits), [alerts](https://docs.stripe.com/billing/subscriptions/usage-based/alerts), [thresholds](https://docs.stripe.com/billing/subscriptions/usage-based/thresholds), [Meters vs Metronome](https://docs.stripe.com/billing/subscriptions/usage-based/compare-metronome), [machine payments](https://docs.stripe.com/payments/machine)
- Hackathon: [Make it count on Luma](https://luma.com/wbf978ej)
- EmbeddingGemma 2: [model card](https://ai.google.dev/gemma/docs/embeddinggemma/model_card_2), [developer guide](https://developers.googleblog.com/embeddinggemma-2-the-developer-guide/), [Hugging Face](https://huggingface.co/google/embeddinggemma-2), [paper](https://arxiv.org/abs/2610.37364)
- Answer model: [Qwen3.5-9B](https://huggingface.co/Qwen/Qwen3.5-9B)
- Fallback embedding model: [Qwen3-VL-Embedding](https://github.com/QwenLM/Qwen3-VL-Embedding)
- Qdrant: [releases](https://github.com/qdrant/qdrant/releases), [multitenancy](https://qdrant.tech/documentation/manage-data/multitenancy/)
- Reference: [NVIDIA video search and summarization blueprint](https://github.com/NVIDIA-AI-Blueprints/video-search-and-summarization)
