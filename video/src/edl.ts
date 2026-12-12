import type { ScreenScene, Sfx } from "./types";

/** Key clicks spread over a typing window (scene seconds). */
const typing = (from: number, to: number, step = 0.085): Sfx[] => {
  const out: Sfx[] = [];
  for (let t = from; t < to; t += step) out.push({ at: +t.toFixed(3), kind: "type" });
  return out;
};

const home: ScreenScene = {
  id: "home",
  chapter: "The library",
  segs: [{ clip: "home", from: 0.3, to: 9.9 }],
  cams: [
    { at: 0.9, box: [232, 40, 640, 90], dur: 1.0 },
    { at: 3.3, box: [800, 40, 640, 90], dur: 1.1 },
    { at: 5.6, dur: 1.0 },
  ],
  caps: [
    { at: 0, until: 2.9, text: "A Creator's library: *22 videos, almost 4 hours*", sub: "Real YouTube uploads, indexed on one Mac" },
    { at: 3.0, until: 9.6, text: "Every action is a *Stripe meter event*", sub: "Credit left, six meters, and spend this month, live" },
  ],
  notes: [{ at: 1.5, until: 3.1, box: [250, 62, 170, 50], label: "Free credit, from a Stripe credit grant", pos: "below", color: "#635BFF" }],
  chips: [{ at: 3.0, until: 9.6, items: ["Meters", "Billing credits"] }],
  sfx: [{ at: 1.5, kind: "pop" }, { at: 9.25, kind: "click" }],
};

// ask.mp4: typing 0.6-5.55 at 1.7x, then real time. s = 2.912 + (src - 5.55)
const ask: ScreenScene = {
  id: "ask",
  chapter: "Ask",
  segs: [
    { clip: "ask", from: 0.6, to: 5.55, rate: 1.7 },
    { clip: "ask", from: 5.55, to: 27.3 },
  ],
  cams: [
    { at: 0, box: [264, 215, 850, 125], dur: 0.8 },
    { at: 3.15, box: [264, 380, 848, 330], dur: 0.8 },
    { at: 5.5, box: [250, 395, 870, 300], dur: 1.0 },
    { at: 7.4, box: [255, 395, 450, 170], dur: 0.9 },
    { at: 9.7, box: [250, 395, 870, 300], dur: 0.8 },
    { at: 12.0, box: [725, 398, 387, 262], dur: 0.9 },
    { at: 17.4, box: [250, 380, 870, 430], dur: 0.8 },
    { at: 18.9, box: [264, 620, 433, 200], dur: 0.9 },
  ],
  caps: [
    { at: 0, until: 3.0, text: "Ask your library *in plain words*" },
    { at: 3.1, until: 5.5, text: "*5 moments in 0.09 seconds*", sub: "Matched on what's on screen, what's said, and exact words" },
    { at: 5.6, until: 9.8, text: "A local AI model *watches the clips* and answers", sub: "Qwen3.5 runs on the same Mac. No third-party AI APIs." },
    { at: 9.9, until: 12.0, text: "Every claim *cites a moment*", sub: "Click a citation…" },
    { at: 12.1, until: 17.4, text: "…and land on *the exact second*", sub: "12:17 into a 12-minute drag race" },
    { at: 17.5, until: 24.7, text: "One question, *two Stripe meter events*", sub: "A search ($0.002) and an answer ($0.020), both reported to Stripe" },
  ],
  notes: [{ at: 9.9, until: 10.7, box: [304, 461, 25, 25] }],
  chips: [{ at: 17.5, until: 24.7, items: ["Meters"] }],
  sfx: [{ at: 0.56, kind: "click" }, ...typing(0.8, 2.85, 0.06), { at: 3.04, kind: "click" }, { at: 3.23, kind: "pop" }, { at: 10.31, kind: "click" }, { at: 18.26, kind: "click" }],
};

// clips.mp4: s = 3.389 + (src - 4.9) after the typing
const clips: ScreenScene = {
  id: "clips",
  chapter: "Clips only",
  segs: [
    { clip: "clips", from: 0.4, to: 2.4 },
    { clip: "clips", from: 2.4, to: 4.9, rate: 1.8 },
    { clip: "clips", from: 4.9, to: 16.2 },
  ],
  cams: [
    { at: 0, box: [264, 215, 850, 125], dur: 0.8 },
    { at: 4.15, box: [264, 380, 848, 330], dur: 0.8 },
    { at: 6.3, box: [250, 100, 880, 600], dur: 0.9 },
    { at: 9.2, box: [264, 398, 471, 268], dur: 0.9 },
    { at: 12.6, box: [763, 395, 350, 175], dur: 0.9 },
  ],
  caps: [
    { at: 0, until: 4.1, text: "Or search by *what's on screen*", sub: "Clips only: find the moment, skip the written answer" },
    { at: 4.2, until: 9.1, text: "“A foldable phone being opened”", sub: "Five matches across the library, found by what the camera sees" },
    { at: 9.2, until: 12.5, text: "Click one and it *plays from that moment*" },
    { at: 12.6, until: 14.7, text: "Clips only costs *$0.002*", sub: "A tenth of an answer, on its own meter" },
  ],
  chips: [{ at: 12.6, until: 14.7, items: ["Meters"] }],
  sfx: [{ at: 1.2, kind: "click" }, ...typing(2.0, 3.3, 0.07), { at: 3.38, kind: "click" }, { at: 4.27, kind: "pop" }, { at: 7.59, kind: "click" }],
};

// live.mp4 cut list (see STORYBOARD.md). Scene times noted per segment.
const live: ScreenScene = {
  id: "live",
  chapter: "Live cameras",
  segs: [
    { clip: "live", from: 0.3, to: 3.6 }, // 0 - 3.3: QR card, add the first sample camera
    { clip: "live", from: 3.6, to: 12.6, rate: 1.6 }, // 3.3 - 8.925: cameras 2 and 3 join
    { clip: "live", from: 12.6, to: 21.6 }, // 8.925 - 17.925: the wall, boxes, alerts
    { clip: "live", from: 21.6, to: 29.6, rate: 1.6 }, // 17.925 - 22.925: more alerts, credit ticks
    { clip: "live", from: 46.0, to: 51.2 }, // 22.925 - 28.125: alert log and rules
    { clip: "live", from: 51.2, to: 56.2 }, // 28.125 - 33.125: an alert opens as its clip
    { clip: "live", from: 62.0, to: 70.0, rate: 1.6 }, // 33.125 - 38.125: remove cameras, billed by the minute
  ],
  cams: [
    { at: 3.5, box: [264, 245, 761, 427], dur: 1.0 },
    { at: 8.9, box: [264, 170, 1150, 520], dur: 1.0 },
    { at: 11.3, box: [1034, 245, 373, 208], dur: 0.9 },
    { at: 14.0, box: [1034, 467, 373, 208], dur: 0.8 },
    { at: 16.6, box: [264, 170, 1150, 520], dur: 0.9 },
    { at: 23.4, box: [264, 171, 772, 467], dur: 0.9 },
    { at: 28.2, dur: 0.6 },
    { at: 33.8, box: [960, 45, 480, 390], dur: 1.0 },
  ],
  caps: [
    { at: 0, until: 3.4, text: "Same engine, *live cameras*", sub: "Any phone becomes a camera by scanning a QR code" },
    { at: 3.5, until: 8.8, text: "A parts maker puts *three cameras* on its floor", sub: "Every frame checked about 8 times a second, on the same Mac" },
    { at: 8.9, until: 14.0, text: "It sees *phones, drinks, and bags*", sub: "Boxes around everything it recognizes" },
    { at: 14.1, until: 22.8, text: "Rule broken? *An alert in about a second*", sub: "A chime, a flash, and a row in the alert log" },
    { at: 22.9, until: 28.0, text: "Every alert is *saved as a clip*", sub: "It lands in the Library, searchable from Ask" },
    { at: 28.1, until: 33.0, text: "Open one and *the moment plays back*" },
    { at: 33.1, until: 38.1, text: "Billed *per watched minute*", sub: "One Stripe meter event a minute, on the live minutes meter" },
  ],
  notes: [{ at: 34.8, until: 37.9, box: [1135, 58, 140, 56], label: "Live minutes, metered", pos: "below", color: "#C49000" }],
  chips: [{ at: 33.1, until: 38.1, items: ["Meters", "Billing credits"] }],
  sfx: [
    { at: 1.7, kind: "click" },
    { at: 2.7, kind: "chime" },
    { at: 5.11, kind: "click" },
    { at: 5.43, kind: "chime" },
    { at: 7.74, kind: "click" },
    { at: 17.3, kind: "chime" },
    { at: 18.8, kind: "chime" },
    { at: 28.33, kind: "click" },
    { at: 34.06, kind: "click" },
    { at: 35.1, kind: "click" },
    { at: 36.2, kind: "click" },
  ],
};

// Top-up: the 402, real Stripe Checkout, and the credit grant, across three clips.
// topup_a: s = 3.433 + (src - 8.6) in A2, s = 6.833 + (src - 13.3) in A3.
const topup: ScreenScene = {
  id: "topup",
  chapter: "Running out of credit",
  segs: [
    { clip: "topup_a", from: 0.4, to: 8.6, rate: 2.4 }, // 0 - 3.43: open Add video, paste a link, check it
    { clip: "topup_a", from: 8.6, to: 12.0 }, // 3.43 - 6.83: the price, then Start indexing
    { clip: "topup_a", from: 13.3, to: 21.7 }, // 6.83 - 15.23: 402, the API response, Top up $10
    { clip: "topup_b", from: 0.2, to: 2.0 }, // 15.23 - 17.03: Stripe Checkout
    { clip: "topup_b", from: 2.0, to: 23.4, rate: 3.2 }, // 17.03 - 23.73: card 4242, address, Pay
    { clip: "topup_b", from: 23.4, to: 25.25 }, // 23.73 - 25.6: paid
    { clip: "topup_c", from: 0.1, to: 3.6 }, // 25.6 - 29.1: back in the console, credit landed
    { clip: "topup_c", from: 3.6, to: 12.6, rate: 3 }, // 29.1 - 32.1: the saved video downloads on its own
  ],
  cams: [
    { at: 0.7, box: [400, 97, 640, 330], dur: 0.8 },
    { at: 3.3, box: [405, 290, 630, 235], dur: 0.8 },
    { at: 4.4, box: [415, 425, 615, 95], dur: 0.8 },
    { at: 6.9, box: [420, 425, 600, 190], dur: 0.8 },
    { at: 10.6, box: [430, 600, 580, 210], dur: 0.8 },
    { at: 13.7, box: [424, 470, 592, 150], dur: 0.8 },
    { at: 15.1, dur: 0.6 },
    { at: 15.9, box: [240, 40, 960, 420], dur: 0.8 },
    { at: 16.9, box: [800, 290, 380, 170], dur: 0.7 },
    { at: 18.6, box: [700, 100, 600, 600], dur: 0.8 },
    { at: 21.0, box: [780, 560, 420, 200], dur: 0.7 },
    { at: 22.4, dur: 0.7 },
    { at: 23.6, box: [790, 500, 400, 190], dur: 0.7 },
    { at: 25.4, box: [20, 700, 390, 95], dur: 0.9 },
    { at: 27.4, box: [250, 58, 420, 70], dur: 0.8 },
    { at: 29.2, box: [340, 325, 780, 65], dur: 0.9 },
  ],
  caps: [
    { at: 0, until: 3.3, text: "Add a video and *see the price first*", sub: "Paste a link. MomentSearch reads its length before anything runs." },
    { at: 3.4, until: 6.8, text: "12.8 min × $0.02 = *$0.256*", sub: "Billed only when indexing finishes" },
    { at: 6.9, until: 10.7, text: "Out of credit? *HTTP 402, not a surprise bill*", sub: "Nothing was charged. The video waits for you." },
    { at: 10.8, until: 15.1, text: "The API says why, *with a Checkout link*", sub: "Apps and AI agents can top up on their own" },
    { at: 15.2, until: 21.5, text: "Real *Stripe Checkout*, test card 4242", sub: "Hosted by Stripe, in a sandbox" },
    { at: 21.6, until: 25.5, text: "Paid. Stripe sends *a webhook*…", sub: "checkout.session.completed" },
    { at: 25.6, until: 29.0, text: "…and *$10 of credit* lands in seconds", sub: "A Stripe credit grant, used before anything is invoiced" },
    { at: 29.1, until: 32.1, text: "The saved video *starts indexing on its own*", sub: "No retry, no lost work" },
  ],
  notes: [
    { at: 4.9, until: 6.7, box: [424, 430, 360, 22], label: "Priced before you commit", pos: "below", color: "#5546FF" },
    { at: 11.6, until: 13.6, box: [450, 786, 550, 20], dim: true, color: "#635BFF" },
    { at: 27.9, until: 29.0, box: [258, 62, 150, 45], label: "+$10 Stripe credit grant", pos: "below", color: "#635BFF" },
  ],
  chips: [
    { at: 15.2, until: 25.5, items: ["Checkout"] },
    { at: 25.6, until: 32.1, items: ["Billing credits"] },
  ],
  sfx: [
    { at: 0.58, kind: "click" },
    ...typing(0.99, 1.88, 0.05),
    { at: 2.08, kind: "click" },
    { at: 6.56, kind: "click" },
    { at: 7.3, kind: "pop" },
    { at: 10.8, kind: "click" },
    { at: 14.96, kind: "click" },
    ...typing(17.1, 18.3, 0.05),
    { at: 21.68, kind: "click" },
    { at: 24.0, kind: "success" },
    { at: 25.75, kind: "pop" },
  ],
};

// Billing: credit pays first, then a Stripe test clock closes the month.
// L2 is 2.2x: s = 4.2 + (src - 5) / 2.2. L5 is 1.5x: s = 12.867 + (src - 31) / 1.5.
const billing: ScreenScene = {
  id: "billing",
  chapter: "Month end",
  segs: [
    { clip: "billing", from: 0.8, to: 5.0 }, // 0 - 4.2: overview, upcoming invoice, credit grants
    { clip: "billing", from: 5.0, to: 11.0, rate: 2.2 }, // 4.2 - 6.93: scroll to the test clock, click it
    { clip: "billing", from: 11.0, to: 13.4 }, // 6.93 - 9.33: the confirm step
    { clip: "billing", from: 13.4, to: 31.0, rate: 5 }, // 9.33 - 12.87: Stripe advances the clock
    { clip: "billing", from: 31.0, to: 37.4, rate: 1.5 }, // 12.87 - 17.13: invoiced, paid by credit
    { clip: "billing", from: 37.4, to: 42.2, rate: 1.4 }, // 17.13 - 20.56: the invoice itself
  ],
  cams: [
    { at: 0.4, box: [264, 300, 1144, 110], dur: 0.9 },
    { at: 1.9, box: [264, 455, 796, 355], dur: 0.9 },
    { at: 3.2, box: [1100, 630, 320, 180], dur: 0.8 },
    { at: 4.1, dur: 0.7 },
    { at: 5.4, box: [1100, 440, 320, 165], dur: 0.8 },
    { at: 7.0, box: [420, 97, 600, 290], dur: 0.8 },
    { at: 9.4, box: [420, 97, 600, 541], dur: 0.8 },
    { at: 14.0, box: [444, 493, 552, 145], dur: 0.9 },
    { at: 17.0, dur: 0.6 },
    { at: 17.7, box: [264, 140, 600, 120], dur: 0.8 },
    { at: 19.0, box: [264, 315, 790, 330], dur: 0.9 },
  ],
  caps: [
    { at: 0, until: 4.1, text: "Credit pays first. *Stripe invoices the rest.*", sub: "Six meters on one upcoming invoice, and every grant listed" },
    { at: 4.2, until: 9.3, text: "A *Stripe test clock* closes the month on demand", sub: "$5.22 of usage, $5.22 of credit, $0.00 due" },
    { at: 9.4, until: 12.8, text: "Stripe moves the clock *and finalizes the invoice*", sub: "Real Stripe API calls, sped up" },
    { at: 12.9, until: 17.0, text: "Invoice *paid in full by credit grants*", sub: "Nothing left to charge" },
    { at: 17.1, until: 20.56, text: "One invoice line *per Stripe meter*", sub: "Indexing, storage, retrievals, answers, clips, and live" },
  ],
  notes: [{ at: 0.6, until: 1.9, box: [1160, 168, 152, 34], label: "Stripe customer portal", pos: "below", color: "#635BFF" }],
  chips: [
    { at: 0, until: 4.1, items: ["Invoicing", "Billing credits"] },
    { at: 4.2, until: 12.8, items: ["Test clocks"] },
    { at: 12.9, until: 20.56, items: ["Invoicing", "Meters"] },
  ],
  sfx: [
    { at: 6.87, kind: "click" },
    { at: 8.7, kind: "click" },
    { at: 12.95, kind: "success" },
    { at: 14.2, kind: "pop" },
    { at: 16.71, kind: "click" },
  ],
};

/** Screen scenes by id. Video.tsx decides the order. */
export const SCREENS: Record<string, ScreenScene> = { home, ask, clips, topup, billing, live };
