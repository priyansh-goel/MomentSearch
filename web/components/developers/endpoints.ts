import type { MeterKey } from "@/lib/meters";
import { API_BASE } from "@/lib/api";

export type Param = { name: string; type: string; required?: boolean; desc: string };

export type Endpoint = {
  id: string;
  group: "Core" | "Library" | "Billing" | "Guides";
  title: string;
  method?: "POST" | "GET";
  path?: string;
  meters?: MeterKey[];
  intro: string[];
  params?: Param[];
  returns?: string;
  code?: { curl: string; python: string; node: string };
  response?: { title: string; lang: string; code: string };
  run?: "ask" | "retrieve" | "answer" | "clips" | "credits";
  table?: { head: string[]; rows: string[][] };
};

const AUTH = `-H "Authorization: Bearer $MOMENTSEARCH_KEY"`;
const BASE = `${API_BASE}/v1`;

/* Real requests against the API: curl, Python with requests, and Node 18+ fetch. No SDK needed. */

function curl(method: "GET" | "POST", path: string, body?: Record<string, unknown>, stream?: boolean) {
  const lines = [`curl ${stream ? "-N " : ""}${method === "GET" ? "" : "-X POST "}${BASE}${path} \\`, `  ${AUTH}${body ? " \\" : ""}`];
  if (body) {
    lines.push(`  -H "Idempotency-Key: $(uuidgen)" \\`);
    lines.push(`  -H "Content-Type: application/json" \\`);
    lines.push(`  -d '${JSON.stringify(body, null, 2).replace(/\n/g, "\n  ")}'`);
  }
  return lines.join("\n");
}

function pyValue(v: unknown): string {
  if (v === true) return "True";
  if (v === false) return "False";
  if (v === null) return "None";
  return JSON.stringify(v);
}

function pyDict(body: Record<string, unknown>) {
  return `{${Object.entries(body)
    .map(([k, v]) => `"${k}": ${pyValue(v)}`)
    .join(", ")}}`;
}

const PY_HEAD = `import os, uuid, requests\n\nAPI = "${BASE}"\nHEADERS = {"Authorization": f"Bearer {os.environ['MOMENTSEARCH_KEY']}"}`;

function python(method: "GET" | "POST", path: string, body?: Record<string, unknown>, stream?: boolean, show = 'res.json()["usage"]["cost_usd"]') {
  if (method === "GET") return `${PY_HEAD}\n\nres = requests.get(f"{API}${path}", headers=HEADERS)\nprint(res.json())`;
  const call = `requests.post(\n    f"{API}${path}",\n    headers={**HEADERS, "Idempotency-Key": str(uuid.uuid4())},\n    json=${pyDict(body ?? {})},${stream ? "\n    stream=True," : ""}\n)`;
  if (stream) {
    return `import json\n${PY_HEAD}\n\nres = ${call}\nevent = None\nfor line in res.iter_lines(decode_unicode=True):\n    if line.startswith("event: "):\n        event = line[7:]\n    elif line.startswith("data: "):\n        data = json.loads(line[6:])\n        if event == "answer.delta":\n            print(data["text"], end="", flush=True)\n        elif event == "answer.done":\n            print("\\ncost:", data["usage"]["cost_usd"])`;
  }
  return `${PY_HEAD}\n\nres = ${call}\nres.raise_for_status()\nprint(${show})`;
}

const NODE_HEAD = `const API = "${BASE}";\nconst headers = { Authorization: \`Bearer \${process.env.MOMENTSEARCH_KEY}\` };`;

function node(method: "GET" | "POST", path: string, body?: Record<string, unknown>, stream?: boolean, show = "(await res.json()).usage.cost_usd") {
  if (method === "GET") return `${NODE_HEAD}\n\nconst res = await fetch(\`\${API}${path}\`, { headers });\nconsole.log(await res.json());`;
  const js = JSON.stringify(body ?? {}, null, 2).replace(/"([a-z_]+)":/g, "$1:").replace(/\n/g, "\n  ");
  const call = `await fetch(\`\${API}${path}\`, {\n  method: "POST",\n  headers: { ...headers, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },\n  body: JSON.stringify(${js}),\n})`;
  if (stream) {
    return `${NODE_HEAD}\n\nconst res = ${call};\nconst decoder = new TextDecoder();\nlet buf = "";\nfor await (const chunk of res.body) {\n  buf += decoder.decode(chunk, { stream: true });\n  let i;\n  while ((i = buf.indexOf("\\n\\n")) >= 0) {\n    const block = buf.slice(0, i);\n    buf = buf.slice(i + 2);\n    const event = block.match(/^event: (.*)$/m)?.[1];\n    const data = JSON.parse(block.match(/^data: (.*)$/m)?.[1] ?? "{}");\n    if (event === "answer.delta") process.stdout.write(data.text);\n    if (event === "answer.done") console.log("\\ncost:", data.usage.cost_usd);\n  }\n}`;
  }
  return `${NODE_HEAD}\n\nconst res = ${call};\nconsole.log(${show});`;
}

const Q = "How good is the display on the Meta glasses?";
const CLIPS_Q = "someone holding a phone";

const ASK_STREAM = `event: retrieval
data: {"answer_id": "ans_01JF8Q…", "question": "${Q}", "moments": [{"n": 1, "video_id": "vid_8f2a…", "title": "Meta Ray-Ban Display review", "channel": "Marques Brownlee", "start_s": 312.0, "end_s": 328.0, "score": 0.86, "signals": {"visual": 0.71, "speech": 0.82, "keyword": 0.4}, "transcript": "…", "play_url": "/media/vid_8f2a….mp4#t=312,328"}, …], "took_ms": 840, "usage": {"meter": "retrievals", "quantity": 1, "cost_usd": "0.002", "ledger_id": "use_01JF8Q…", "credit_remaining_usd": "4.294"}}

event: answer.delta
data: {"text": "He likes how sharp the display is in daylight [1], "}

event: answer.delta
data: {"text": "but finds the field of view small [2]."}

event: answer.done
data: {"answer_id": "ans_01JF8Q…", "text": "…", "citations": [1, 2], "model": "mlx-community/Qwen3.5-9B-4bit", "first_token_ms": 1900, "total_ms": 6100, "usage": {"meter": "answers_generated", "quantity": 1, "cost_usd": "0.020", "ledger_id": "use_01JF8R…", "credit_remaining_usd": "4.274"}}`;

const USAGE_EXAMPLE = { meter: "retrievals", quantity: 1, cost_usd: "0.002", ledger_id: "use_01JF8Q4Z…", credit_remaining_usd: "4.294" };

export const ENDPOINTS: Endpoint[] = [
  {
    id: "ask",
    group: "Core",
    title: "Ask",
    method: "POST",
    path: "/v1/ask",
    meters: ["retrievals", "answers_generated"],
    intro: [
      "Finds the moments that match a question, then writes an answer that cites them. It's the one call behind the Ask page.",
      "The response streams as server-sent events: a retrieval event first, then answer.delta chunks as the answer is written, then answer.done with the receipt.",
      "An ask writes two usage rows, so the receipt and the invoice both show each step. A stopped or failed answer isn't billed. To stop one, call POST /v1/answers/{answer_id}/cancel.",
    ],
    params: [
      { name: "question", type: "string", required: true, desc: "Plain words, in any language. The answer comes back in the same language." },
      { name: "mode", type: "enum", desc: "answer (default) or clips. clips returns moments only and bills one retrieval." },
      { name: "limit", type: "integer", desc: "Moments to retrieve, 1 to 50. The answer reads the top 5. Default 5, or 10 in clips mode." },
      { name: "video", type: "string", desc: "Only search one video, like vid_…" },
      { name: "index", type: "string", desc: "The index to search. Defaults to your account's main index." },
    ],
    returns: "A text/event-stream with retrieval, answer.delta, and answer.done events (or done in clips mode). Each billable event carries a usage object. If credit is short, you get HTTP 402 before the stream opens.",
    code: {
      curl: curl("POST", "/ask", { question: Q }, true),
      python: python("POST", "/ask", { question: Q }, true),
      node: node("POST", "/ask", { question: Q }, true),
    },
    response: { title: "Response stream", lang: "sse", code: ASK_STREAM },
    run: "ask",
  },
  {
    id: "retrieve",
    group: "Core",
    title: "Retrieve",
    method: "POST",
    path: "/v1/retrieve",
    meters: ["retrievals"],
    intro: [
      "Turns a question into ranked moments, with no written answer. Use it when you want clips, or when you want to pick clips before calling answer.",
      "Three signals are fused with reciprocal rank fusion: what's on screen, what was said, and exact keyword matches. The response has an id you can pass to POST /v1/answer later.",
    ],
    params: [
      { name: "question", type: "string", required: true, desc: "What to look for, in plain words." },
      { name: "limit", type: "integer", desc: "How many moments to return, 1 to 50. Default 10." },
      { name: "video", type: "string", desc: "Only search one video." },
      { name: "index", type: "string", desc: "The index to search. Defaults to your main index." },
    ],
    returns: "The retrieval's id, the moments (best first, each with a number you can cite, timestamps, a score per signal, a transcript, and a play URL), and its usage object.",
    code: {
      curl: curl("POST", "/retrieve", { question: CLIPS_Q, limit: 5 }),
      python: python("POST", "/retrieve", { question: CLIPS_Q, limit: 5 }),
      node: node("POST", "/retrieve", { question: CLIPS_Q, limit: 5 }),
    },
    response: {
      title: "Response",
      lang: "json",
      code: JSON.stringify(
        {
          object: "retrieval",
          id: "ans_01JF8Q…",
          question: CLIPS_Q,
          moments: [
            {
              n: 1,
              video_id: "vid_6c3f…",
              title: "Galaxy Z Fold review",
              channel: "Marques Brownlee",
              start_s: 134,
              end_s: 146,
              score: 0.91,
              signals: { visual: 0.88, speech: 0.31, keyword: 0 },
              transcript: "…",
              thumbnail_url: "/thumbs/vid_6c3f…/134000.jpg",
              play_url: "/media/vid_6c3f….mp4#t=134,146",
            },
          ],
          took_ms: 610,
          usage: USAGE_EXAMPLE,
        },
        null,
        2,
      ),
    },
    run: "retrieve",
  },
  {
    id: "answer",
    group: "Core",
    title: "Answer",
    method: "POST",
    path: "/v1/answer",
    meters: ["answers_generated"],
    intro: [
      "Writes a cited answer from clips an earlier ask or retrieve already found. Pass its id, and the moment numbers you want to keep.",
      "The search isn't run or billed again, so this costs one answer. The model answers only from those clips, cites every claim as [n], and says so plainly when the clips don't hold the answer.",
    ],
    params: [
      { name: "answer_id", type: "string", required: true, desc: "The id from a retrieve response, or the answer_id from an ask." },
      { name: "keep", type: "integer[]", desc: "Moment numbers to answer from, like [1, 3, 4]. Default: the top 5." },
      { name: "question", type: "string", desc: "Ask something different about the same clips. Default: the original question." },
    ],
    returns: "A text/event-stream: retrieval (with usage null, since nothing was searched), answer.delta events, then answer.done with citations and the usage object.",
    code: {
      curl: curl("POST", "/answer", { answer_id: "ans_01JF8Q…", keep: [1, 3, 4] }, true),
      python: python("POST", "/answer", { answer_id: "ans_01JF8Q…", keep: [1, 3, 4] }, true),
      node: node("POST", "/answer", { answer_id: "ans_01JF8Q…", keep: [1, 3, 4] }, true),
    },
    response: {
      title: "Response stream",
      lang: "sse",
      code: `event: retrieval\ndata: {"answer_id": "ans_01JF8S…", "moments": […], "took_ms": 0, "usage": null}\n\nevent: answer.delta\ndata: {"text": "He likes how sharp the display is in daylight [1]. "}\n\nevent: answer.done\ndata: {"answer_id": "ans_01JF8S…", "citations": [1, 3], "usage": {"meter": "answers_generated", "quantity": 1, "cost_usd": "0.020", "ledger_id": "use_01JF8T…", "credit_remaining_usd": "4.254"}}`,
    },
    run: "answer",
  },
  {
    id: "sources",
    group: "Library",
    title: "Sources",
    method: "POST",
    path: "/v1/sources",
    meters: ["video_minutes_indexed"],
    intro: [
      "Adds a video by link or upload. Any link yt-dlp supports works, so YouTube videos, channels, and playlists are all fine, and so are most other video sites.",
      "You're billed when each video is ready, never before: one usage row with its length in minutes, rounded up to 0.1. A failed job costs nothing.",
      "If the estimate is more than your credit and no card is saved, the call returns HTTP 402 with a top-up link instead of starting. POST /v1/sources/preview takes the same body and shows the videos and the estimate without adding anything.",
    ],
    params: [
      { name: "url", type: "string", desc: "A video, channel, or playlist link. Send this or file." },
      { name: "file", type: "file", desc: "An MP4 upload, as multipart/form-data." },
      { name: "limit", type: "integer", desc: "For channels and playlists, how many recent videos to take. Max 50." },
      { name: "index", type: "string", desc: "Where the videos go. Defaults to your main index." },
      { name: "client", type: "string", desc: "Agencies only: add the videos to this client Creator's account, billed to them." },
    ],
    returns: "The queued videos with their job IDs and estimates, plus any that were already indexed (those are free).",
    code: {
      curl: curl("POST", "/sources", { url: "https://www.youtube.com/watch?v=ngPkbaZliaU" }),
      python: python("POST", "/sources", { url: "https://www.youtube.com/watch?v=ngPkbaZliaU" }, false, 'res.json()["estimate_usd"]'),
      node: node("POST", "/sources", { url: "https://www.youtube.com/watch?v=ngPkbaZliaU" }, false, "(await res.json()).estimate_usd"),
    },
    response: {
      title: "Response",
      lang: "json",
      code: JSON.stringify(
        {
          object: "source",
          queued: [{ video_id: "vid_4b1d…", job_id: "job_7c21…", title: "…", duration_s: 412, estimate_usd: "0.140" }],
          already_indexed: [],
          estimate_usd: "0.140",
          billed: "when each video is ready",
        },
        null,
        2,
      ),
    },
  },
  {
    id: "jobs",
    group: "Library",
    title: "Jobs",
    method: "GET",
    path: "/v1/jobs/{id}",
    intro: ["Shows where an indexing job is. Its state is queued, running, done, or failed. While it runs, stage says what it's doing (downloading, transcribing, embedding, or writing), and progress goes from 0 to 1 within that stage."],
    params: [{ name: "id", type: "string", required: true, desc: "A job_id from sources." }],
    returns: "The job, its stage and progress, and the video's status.",
    code: {
      curl: `curl ${BASE}/jobs/job_7c21… \\\n  ${AUTH}`,
      python: `${PY_HEAD}\n\njob = requests.get(f"{API}/jobs/job_7c21…", headers=HEADERS).json()\nprint(job["state"], job["stage"], job["progress"])`,
      node: `${NODE_HEAD}\n\nconst job = await (await fetch(\`\${API}/jobs/job_7c21…\`, { headers })).json();\nconsole.log(job.state, job.stage, job.progress);`,
    },
    response: {
      title: "Response",
      lang: "json",
      code: JSON.stringify(
        { id: "job_7c21…", object: "job", video: "vid_4b1d…", title: "…", state: "running", stage: "embedding", progress: 0.42, video_status: "indexing", attempts: 1, error: null },
        null,
        2,
      ),
    },
  },
  {
    id: "clips",
    group: "Library",
    title: "Clips",
    method: "POST",
    path: "/v1/clips",
    meters: ["clip_exports"],
    intro: [
      "Exports an MP4 of a moment with 1 second of padding on each side, re-encoded so it starts on the exact frame.",
      "The usage ID is a hash of the account, video, range, and day. Export the same range again the same day and it reuses that ID, so it's deduplicated and free.",
      "Download the file from the url in the response. Add ?download=1 to get it as an attachment.",
    ],
    params: [
      { name: "video", type: "string", required: true, desc: "The video ID." },
      { name: "start_s", type: "number", required: true, desc: "Start, in seconds." },
      { name: "end_s", type: "number", required: true, desc: "End, in seconds." },
      { name: "padding_s", type: "number", desc: "Extra seconds on each side, 0 to 10. Default 1." },
    ],
    returns: "The clip with a download URL, whether it was reused, and its usage object.",
    code: {
      curl: curl("POST", "/clips", { video: "vid_3f5e…", start_s: 226, end_s: 238 }),
      python: python("POST", "/clips", { video: "vid_3f5e…", start_s: 226, end_s: 238 }, false, 'res.json()["url"]'),
      node: node("POST", "/clips", { video: "vid_3f5e…", start_s: 226, end_s: 238 }, false, "(await res.json()).url"),
    },
    response: {
      title: "Response",
      lang: "json",
      code: JSON.stringify(
        {
          id: "clip_x8Qe2L…",
          object: "clip",
          video: "vid_3f5e…",
          start_s: 226,
          end_s: 238,
          url: "/clips/clip_x8Qe2L….mp4",
          size_bytes: 1843200,
          downloads: 1,
          ledger_id: "use_clip_9f1c22ab…",
          reused: false,
          usage: { meter: "clip_exports", quantity: 1, cost_usd: "0.010", ledger_id: "use_clip_9f1c22ab…", credit_remaining_usd: "4.244" },
        },
        null,
        2,
      ),
    },
    run: "clips",
  },
  {
    id: "credits",
    group: "Billing",
    title: "Credits",
    method: "GET",
    path: "/v1/credits",
    intro: [
      "Returns your live credit balance: every credit grant, minus this period's usage. It updates the moment a usage row is written, before the invoice exists.",
      "Credits are applied when the monthly invoice is finalized. Until then, this number is how the API decides whether to return HTTP 402.",
    ],
    returns: "The balance, the grants behind it, and whether a saved card lifts the spend cap.",
    code: {
      curl: `curl ${BASE}/credits \\\n  ${AUTH}`,
      python: python("GET", "/credits"),
      node: node("GET", "/credits"),
    },
    response: {
      title: "Response",
      lang: "json",
      code: JSON.stringify(
        {
          object: "credit_balance",
          credit_remaining_usd: "4.296",
          granted_usd: "5.000",
          applied_to_invoices_usd: "0.000",
          used_this_period_usd: "0.704",
          has_card: false,
          grants: [{ id: "credgr_test_…", category: "promotional", name: "Free credit", amount_usd: "5.000", checkout_session: null }],
        },
        null,
        2,
      ),
    },
    run: "credits",
  },
  {
    id: "topups",
    group: "Billing",
    title: "Top-ups",
    method: "POST",
    path: "/v1/topups",
    intro: [
      "Starts a Stripe Checkout session for a $10, $25, or $50 credit pack and returns its URL.",
      "When the payment completes, a paid credit grant for the same amount is added. The Checkout session ID is the idempotency key, so a retried webhook never grants twice.",
    ],
    params: [
      { name: "pack_usd", type: "integer", required: true, desc: "10, 25, or 50." },
      { name: "return_path", type: "string", desc: "The console page to come back to after paying, like /billing." },
    ],
    returns: "A checkout_url to redirect to.",
    code: {
      curl: curl("POST", "/topups", { pack_usd: 10, return_path: "/billing" }),
      python: python("POST", "/topups", { pack_usd: 10, return_path: "/billing" }, false, 'res.json()["checkout_url"]'),
      node: node("POST", "/topups", { pack_usd: 10, return_path: "/billing" }, false, "(await res.json()).checkout_url"),
    },
    response: {
      title: "Response",
      lang: "json",
      code: JSON.stringify({ object: "topup", pack_usd: 10, checkout_url: "https://checkout.stripe.com/c/pay/cs_test_…" }, null, 2),
    },
  },
  {
    id: "usage",
    group: "Billing",
    title: "Usage",
    method: "GET",
    path: "/v1/usage",
    intro: [
      "Returns this period's usage per meter from two sides: our ledger, and the totals Stripe has processed. When they match, everything sent has been counted. Stripe takes about a minute to total new meter events.",
      "It also includes the upcoming invoice preview, so you can show a customer what they'll owe before the month ends.",
    ],
    returns: "Per-meter totals from the ledger and from Stripe, events still on their way, and the invoice preview.",
    code: {
      curl: `curl ${BASE}/usage \\\n  ${AUTH}`,
      python: `${PY_HEAD}\n\nusage = requests.get(f"{API}/usage", headers=HEADERS).json()\nfor m in usage["meters"]:\n    print(m["meter"], m["ledger_quantity"], m["stripe_quantity"])`,
      node: `${NODE_HEAD}\n\nconst usage = await (await fetch(\`\${API}/usage\`, { headers })).json();\nconsole.table(usage.meters);`,
    },
    response: {
      title: "Response",
      lang: "json",
      code: JSON.stringify(
        {
          object: "usage",
          meters: [
            { meter: "video_minutes_indexed", ledger_quantity: 239.5, ledger_cost_usd: "4.790", stripe_quantity: 239.5, pending_events: 0 },
            { meter: "retrievals", ledger_quantity: 13, ledger_cost_usd: "0.026", stripe_quantity: 12, pending_events: 1 },
          ],
          invoice_preview: { "…": "Stripe's upcoming invoice, one line per meter" },
        },
        null,
        2,
      ),
    },
  },
  {
    id: "errors",
    group: "Guides",
    title: "Errors",
    intro: [
      "Errors use standard HTTP codes and a JSON body with a type and a message you can show to a person.",
      "HTTP 402 is the one to plan for. It means the action would cost more than your credit and no card is saved. Nothing ran and nothing was charged. Send the customer to topup_url, then try again. Send an X-Return-Path header to choose the console page Checkout returns to.",
    ],
    table: {
      head: ["Code", "Type", "What it means"],
      rows: [
        ["400", "invalid_request_error", "A parameter is missing or wrong. The message names it."],
        ["400", "idempotency_error", "This Idempotency-Key was already used on a different endpoint."],
        ["401", "authentication_error", "The key is missing, revoked, or rolled."],
        ["402", "insufficient_credit", "Not enough credit for this action and no saved card. Includes topup_url."],
        ["404", "not_found", "No index, video, job, answer, or clip with that ID."],
        ["500", "api_error", "Something broke on our side. Retrying with the same Idempotency-Key is safe."],
      ],
    },
    response: {
      title: "HTTP 402 Payment Required",
      lang: "json",
      code: JSON.stringify(
        {
          error: {
            type: "insufficient_credit",
            message: "This video needs $0.14 and $0.04 of credit is left.",
            need_usd: "0.140",
            credit_remaining_usd: "0.040",
            suggested_pack_usd: 10,
            topup_url: "https://checkout.stripe.com/c/pay/cs_test_…",
          },
        },
        null,
        2,
      ),
    },
  },
  {
    id: "idempotency",
    group: "Guides",
    title: "Idempotency",
    intro: [
      "Send an Idempotency-Key header with every POST. If a network error hides the result, retry with the same key. For retrieve, sources, clips, and indexes, the first response is replayed, so the action runs once and bills once.",
      "A replayed response carries an Idempotent-Replayed: true header. Using the same key on a different endpoint returns 400.",
      "The same rule runs all the way to the invoice. Each usage row's ID is sent to Stripe as the meter event identifier, so a retried meter event is ignored rather than billed twice.",
    ],
    code: {
      curl: `KEY=$(uuidgen)\n\ncurl -X POST ${BASE}/retrieve \\\n  ${AUTH} \\\n  -H "Idempotency-Key: $KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"question": "close-up of a keyboard"}'\n\n# Same key again: same response, no second charge`,
      python: `${PY_HEAD}\n\nkey = str(uuid.uuid4())\nbody = {"question": "close-up of a keyboard"}\nh = {**HEADERS, "Idempotency-Key": key}\n\nres = requests.post(f"{API}/retrieve", headers=h, json=body).json()\nagain = requests.post(f"{API}/retrieve", headers=h, json=body).json()\nassert again["usage"]["ledger_id"] == res["usage"]["ledger_id"]`,
      node: `${NODE_HEAD}\n\nconst key = crypto.randomUUID();\nconst send = () =>\n  fetch(\`\${API}/retrieve\`, {\n    method: "POST",\n    headers: { ...headers, "Content-Type": "application/json", "Idempotency-Key": key },\n    body: JSON.stringify({ question: "close-up of a keyboard" }),\n  }).then((r) => r.json());\n\nconst res = await send();\nconst again = await send(); // same ledger_id, billed once`,
    },
  },
  {
    id: "usage-object",
    group: "Guides",
    title: "Usage object",
    intro: [
      "Every billable response includes a usage object, so you never have to guess what a call cost.",
      "The usage row is written first, then reported to Stripe as a meter event in the background. Stripe totals it within about a minute. GET /v1/usage shows both sides.",
    ],
    table: {
      head: ["Field", "Type", "What it is"],
      rows: [
        ["meter", "string", "One of video_minutes_indexed, storage_gb_months, retrievals, answers_generated, clip_exports."],
        ["quantity", "number", "Units billed: minutes, GB-months, or a count."],
        ["cost_usd", "string", "quantity × the unit price read from Stripe, to 3 decimals. Stripe rounds each invoice line to whole cents."],
        ["ledger_id", "string", "The usage row's ID. Also the Stripe meter event identifier."],
        ["credit_remaining_usd", "string", "Your live balance after this call."],
      ],
    },
    response: {
      title: "Example",
      lang: "json",
      code: JSON.stringify({ usage: USAGE_EXAMPLE }, null, 2),
    },
  },
];
