# MomentSearch demo storyboard

Review the [revised ending from 0:51](out/MomentSearch-revised-ending.mp4) or the [full two-minute cut](out/MomentSearch-archive-to-edit.mp4). Its [on-screen script](out/MomentSearch-archive-to-edit.transcript.txt) and [English subtitles](out/MomentSearch-archive-to-edit.en.srt) follow this edit.

## Two-minute film • locked opening

Use frames 0–275 inclusive from [the approved master](out/MomentSearch-multimodal-library.mp4), with its original timing, animation, music and [subtitle cues 1–3](out/MomentSearch-multimodal-library.en.srt). The next scene begins at frame 276 (0:09.200 at 30 fps).

| Time | Approved picture and copy |
| --- | --- |
| 0:00.000–0:02.700 | Moving thumbnail wall. “The moment you need is in there somewhere.” |
| 0:02.700–0:05.800 | MomentSearch wordmark and Ctrl+F keys. “Search live feeds and your existing multimodal library.” |
| 0:05.800–0:09.200 | Original five-source graph. “From source to cited answer.” |

## Locked workplace-camera script

| Time | Approved on-screen copy |
| --- | --- |
| 0:09.200–0:20 | Connect your workplace cameras and turn on phone-use alerts. When a camera spots someone holding a phone during work hours, MomentSearch notifies your team and saves the clip. |
| 0:20–0:34 | Has this happened before? Open the alert and select **Find moments like this** to search footage your team already has. |
| 0:34–0:51 | “Someone holding a phone.” Five matching moments. Open one and the original recording plays at the exact second. |

The picture and captions through the first archive result are locked. Use frames 0–1529 inclusive of [the approved camera-to-library cut](out/MomentSearch-live-alerts-and-library.mp4). Frame 1530 starts the revised ending at 0:51.000.

## Earlier three-minute product demo storyboard

For the Stripe × The Product Folks "Make it count" submission. Judged on originality, depth of Stripe usage, working demo, and real-world use.

Rules for the cut:

- Real product footage carries the video, about 2:20 of the 2:59. Title cards are short bookends.
- No voiceover. Every beat has one big caption (44 px or more), and Stripe features get named on-screen chips.
- Each scene zooms into what matters (meter strip, answer, receipt, 402, invoice). Nobody should squint.
- The story climbs: search, then the money moment (402 and Checkout), then billing, then Live as the peak, then the recap.

| Time | Scene | On screen | Caption beats | Stripe chips |
| --- | --- | --- | --- | --- |
| 0:00–0:08 | Hook | Wall of the library's real thumbnails, a scrubber hunting through 4 hours | "You've made hundreds of hours of video." / "Finding it means scrubbing. For hours." | |
| 0:08–0:14 | Title | Wordmark, Ctrl + F keys | "Ctrl+F for video, billed like electricity." | usage-based billing |
| 0:14–0:23 | Home | Review Studio: 22 videos, the meter strip, "$0.06 of $5, running low" | "22 YouTube videos, 4 hours, searchable" / "Every action is a Stripe meter event" | Meters, Billing credits |
| 0:23–0:47 | Ask | Type the question, 5 moments in 0.09 s, the answer streams with citations, click [2] and the clip plays at the exact second, open the receipt | "Ask in plain words" / "Moments first, in a tenth of a second" / "Every claim cites a moment" / "Click a citation, land on the exact second" / "Two meter events, reported to Stripe" | Meters |
| 0:47–1:01 | Clips only | "a foldable phone being opened" finds phones by what's on screen | "Search what's on screen, not just what's said" / "$0.002, billed on its own meter" | Meters |
| 1:01–1:33 | 402 and Checkout | Add a 12.8-minute video, see the price before indexing, the 402 card and its API JSON, real Stripe Checkout with 4242, credit lands, indexing starts by itself | "Add a video and see the price first" / "Out of credit? HTTP 402, not a surprise bill" / "The API says why, with a Checkout link" / "Real Stripe Checkout, test card 4242" / "Paid. Stripe sends a webhook… and $10 of credit lands in seconds" / "The saved video starts indexing on its own" | Checkout, Billing credits |
| 1:33–1:53 | Billing | Upcoming invoice per meter, credit grants, customer portal, test clock fast-forward, "December is invoiced", the paid invoice with one line per meter | "Credit pays first. Stripe invoices the rest." / "A Stripe test clock closes the month on demand" / "Invoice paid in full by credit grants" / "One invoice line per Stripe meter" | Invoicing, Billing credits, Test clocks |
| 1:53–2:31 | Live | Apex Components: sample cameras join, boxes at 8 fps, alerts flash and chime, an alert opens as a saved clip, the live-minutes meter ticks, cameras removed | "Same engine, live cameras" / "Phone use, drinks, bags: alerts in about a second" / "Every alert is saved as a searchable clip" / "Billed per watched minute" | Meters |
| 2:30–2:45 | Under the hood | Ledger → outbox → meter events → invoice; 402 → Checkout → credit grants; model stack | "Ledger first, outbox second: nothing lost, nothing billed twice" / "Runs on one MacBook. No third-party AI APIs." | |
| 2:45–2:59 | Finale | Six Stripe features, then the end card | "Six Stripe features. One product." / "Every moment, found. Every action, counted." | all six |

## How it's made

- `capture/scenes.mjs` drives headless Chrome through the running console (sharp 2x frames, a drawn cursor) and logs element boxes, so zooms and callouts land on the real UI.
- `capture/stage_video.py` stages two fresh accounts for the take without touching the stage presets.
- `src/` is the Remotion edit: `edl.ts` holds the cut, captions, zooms, and sound cues.
- Motion: every cut inside a scene is a short cross-dissolve, sped-up stretches ease in and out of speed, the camera keeps a slow push-in after each zoom lands, and scene changes zoom through instead of a flat fade.
- `audio/make_audio.py` synthesizes the music bed and sound effects, so there are no licensing questions.

Render: `npm run render` writes `out/MomentSearch-demo.mp4`. After a new capture, run `capture/durations.sh` so the dissolves know each clip's length, and regenerate the music to the new total (`../server/.venv/bin/python -I audio/make_audio.py <total> <title start> <end card>`).
