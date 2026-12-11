import { companies } from "./company-workspaces";
import { tourSteps } from "./tour";

const apex = companies[0];
const question = apex.prior[0];
const moment = apex.prompts[1];

const pitch = "MomentSearch indexes what people say and what the camera sees. Describe a scene to find its timestamp, or ask a question and play the clips that support the answer. A live camera can add an alert and its footage to the same library. Open Billing to follow a search, answer or camera minute through to the Stripe test invoice.";

const stripe = [
  { feature: "Meters", what: "Indexing, storage, searches, written answers, clip exports and live camera minutes each have a usage meter. The ledger records a billable action before sending its event to Stripe.", where: "The meter strip, answer receipts and Billing → Upcoming invoice." },
  { feature: "Billing credits", what: "Grants cover metered usage. The account balance shows how much credit is available for the next action.", where: "Billing → Credit grants and the balance in the meter strip." },
  { feature: "Checkout", what: "Add credit with a test Checkout session. An HTTP 402 response includes a link to a pack that covers the request.", where: "Billing → Add credit and the out-of-credit prompt." },
  { feature: "Invoicing", what: "The subscription’s metered prices produce a monthly usage invoice. You can inspect the preview and earlier invoices.", where: "Billing → Upcoming invoice and Billing → Invoices." },
  { feature: "Test clocks", what: "Each demo customer has a Stripe test clock for exercising a billing period.", where: "Billing → Test clock." },
  { feature: "Customer portal", what: "The hosted customer portal manages the account’s payment methods.", where: "Billing → Payment." },
];

type ReviewCheck = {
  do: string[];
  expect: string[];
  stripe: string[];
  api: { method: "GET" | "POST"; path: string; body?: Record<string, unknown>; note: string };
};

const checks: Record<string, ReviewCheck> = {
  home: {
    do: ["Open the shared Apex account. Look at the search box and the credit and usage strip.", "Choose Ask in the sidebar to run the tour question."],
    expect: ["The heading reads “Apex Components”. Its indexed recordings and remaining test credit are visible."],
    stripe: ["Meters", "Billing credits"],
    api: { method: "GET", path: "/v1/videos", note: "Read data for the account’s video IDs, titles, durations and indexing status." },
  },
  ask: {
    do: [`Open this step to run “${question}”`, "Select a numbered citation in the answer and play the clip."],
    expect: ["The matching clips appear first. The answer points to a warehouse order-picking scene with a handheld scanner.", "The citation opens the matching time range. The receipt shows the search and answer usage."],
    stripe: ["Meters"],
    api: { method: "POST", path: "/v1/ask", body: { question, mode: "answer" }, note: "Read the event stream through answer.done. Citation [n] refers to moment n in the retrieval event, starting at 1." },
  },
  moments: {
    do: [`Open this step in Clips only to run “${moment}”`, "Select a matching clip and watch the person’s hands."],
    expect: ["The first result is Desk camera at 0:03. The shot shows a seated worker holding a phone at the workstation. A hand close-up is available for comparison."],
    stripe: ["Meters"],
    api: { method: "POST", path: "/v1/retrieve", body: { question: moment, limit: 5 }, note: "Inspect the moments array for the source video, start_s and end_s. The response includes the search usage." },
  },
  library: {
    do: ["Choose an indexed recording in Library. In a recording with speech, select a timestamped transcript line."],
    expect: ["The player seeks to that line. Silent recordings show “No speech in this video” and remain visually searchable."],
    stripe: ["Meters"],
    api: { method: "GET", path: "/v1/videos/{video_id}/transcript", note: "Use a video id from GET /v1/videos. Each returned segment has a start and end time." },
  },
  live: {
    do: ["Choose Add sample feed. Watch the camera wall and open an alert to inspect the captured footage.", "Select the camera you added and choose Remove when finished."],
    expect: ["Detections appear over the recorded scene. The alert identifies the camera and the observed event."],
    stripe: ["Meters"],
    api: { method: "POST", path: "/v1/live/sample", note: "Keep the returned id. GET /v1/live/incidents?session={id} lists this camera’s alerts. POST /v1/live/sessions/{id}/stop stops it." },
  },
  billing: {
    do: ["Open Upcoming invoice and compare the search, answer and live-minute lines. Review Credit grants below."],
    expect: ["Usage is grouped by meter. The account shows the credit available to cover that usage."],
    stripe: stripe.map((item) => item.feature),
    api: { method: "GET", path: "/v1/usage", note: "Compare ledger_quantity, stripe_quantity and pending_events per meter. GET /v1/credits lists the grants and balance." },
  },
};

type Origins = { base: string; api: string };

export function reviewerGuide({ base, api }: Origins) {
  const sessionUrl = `${api}/v1/console/session`;
  const guidedTour = `${base}/demo/start`;
  const steps = tourSteps("product", apex).map(({ id, title, summary }, index) => {
    const check = checks[id];
    return {
      n: index + 1, id, title, summary, open: `${guidedTour}?step=${index + 1}`,
      do: check.do, expect: check.expect, stripe: check.stripe,
      api: { ...check.api, url: api + check.api.path, body: check.api.body ?? null },
    };
  });
  const workspaces = companies.map((c) => {
    const launch = `${guidedTour}?company=${c.slug}`;
    const search = c.analysisPrompts[0];
    return {
      ...c, launch, guided_tour: `${launch}&tour=1`, task_url: `${launch}&task=1`,
      seconds: 120, acceptance_weight: 0.2,
      ...(c.rankedCheck ? { ranked_scene_check: {
        ...c.rankedCheck, open: `${launch}&task=1&q=${encodeURIComponent(c.rankedCheck.question)}`,
      }} : {}),
      review: {
        question: search, open: `${launch}&task=1&q=${encodeURIComponent(search)}`, expect: c.check,
        session: { method: "POST", url: sessionUrl, body: { preset: c.preset } },
        api: { method: "POST", url: `${api}/v1/ask`, body: { question: search, mode: "answer" } },
      },
    };
  });
  const quickstart = {
    token: `API='${api}'
PRESET='${apex.preset}'
TOKEN=$(curl -fsS "$API/v1/console/session" \\
  -H 'Content-Type: application/json' -d "{\\"preset\\":\\"$PRESET\\"}" | \\
  python3 -c 'import json, sys; print(json.load(sys.stdin)["token"])')`,
    calls: `curl -fsS "$API/v1/videos" -H "Authorization: Bearer $TOKEN"

curl -fsS "$API/v1/retrieve" -H "Authorization: Bearer $TOKEN" \\
  -H 'Content-Type: application/json' -d '${JSON.stringify(checks.moments.api.body)}'

curl -fsSN "$API/v1/ask" -H "Authorization: Bearer $TOKEN" \\
  -H 'Content-Type: application/json' -d '${JSON.stringify(checks.ask.api.body)}'

curl -fsS "$API/v1/usage" -H "Authorization: Bearer $TOKEN"
curl -fsS "$API/v1/credits" -H "Authorization: Bearer $TOKEN"`,
    workspace: `curl -fsSN "$API/v1/ask" -H "Authorization: Bearer $TOKEN" \\
  -H 'Content-Type: application/json' \\
  -d '${JSON.stringify({ question: apex.analysisPrompts[0], mode: "answer" })}'`,
  };
  return {
    name: "MomentSearch", pitch, guided_tour: guidedTour,
    links: { guide: `${base}/demo`, markdown: `${base}/llms.txt`, json: `${base}/demo.json`, console: `${base}/`, start_tour: guidedTour, skip_tour: `${guidedTour}?tour=0`, recording: `${base}/demo/record`, api, openapi: `${api}/openapi.json` },
    account: { name: apex.name, how: "The guided demo opens this shared account with test credit. Each company link selects its own library." },
    auth: { method: "POST", url: sessionUrl, body: { preset: apex.preset }, returns: "{token, account_id}", use: "Authorization: Bearer <token>" },
    steps, workspaces, stripe, quickstart,
    review_evidence: "Send company questions to POST /v1/ask. Read the retrieval event’s analysis.groups and follow each item’s proof IDs into analysis.citations. Inspect the cited time range or page and its publisher. For a timing review, open each citation’s record.raw and record.ref. Compare the scheduled and actual instants with their UTC offsets, or inspect both record.video offsets in their shared continuous shot. The thumbnail path is relative to the API base and accepts the same bearer token. For video-only searches, inspect moments. To follow up, send parent_answer_id from the previous answer.done event and, when referring to a particular citation, its selected_evidence_id. Ask for saved work to reopen decisions. In the browser, save the result and reopen it after refreshing.",
    notes: [
      "Stripe runs in test mode. Each billable response carries its own usage. Totals on the shared account can include other reviewers’ activity, and Stripe may still be processing pending events.",
      "The original Reviewer library and billing presets are available in Settings. For an API session on the Reviewer library, use the preset reviewer.",
      "A camera started by POST /v1/live/sample returns an id. Use that id to read its alerts and stop the camera when finished.",
      "The Apex handover reflects the available camera evidence. Check the observation, its source and the proposed follow-up. The exact alert order can change with activity.",
    ],
  };
}
