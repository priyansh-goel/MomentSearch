import { reviewerGuide } from "@/lib/demo-guide";
import { demoOrigins } from "@/lib/demo-origin";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const guide = reviewerGuide(demoOrigins(request.headers));
  const { links, auth } = guide;
  const steps = guide.steps.map((step) => [
    `### ${step.n}. ${step.title}`,
    `[Open step ${step.n}](${step.open})`,
    step.summary,
    "**Do**",
    step.do.map((line) => `- ${line}`).join("\n"),
    "**You should see**",
    step.expect.map((line) => `- ${line}`).join("\n"),
    [`HTTP: \`${step.api.method} ${step.api.url}\``, step.api.body && `Request body: \`${JSON.stringify(step.api.body)}\``, step.api.note].filter(Boolean).join("\n\n"),
    `Stripe: ${step.stripe.join(", ")}.`,
  ].join("\n\n"));

  const workspaces = guide.workspaces.map((c) => [
    `### ${c.name} — ${c.task}`,
    `${c.role}. ${c.intro}`,
    `[Home](${c.launch}) · [Guided tour](${c.guided_tour}) · [Run the review question](${c.review.open})`,
    `1. Ask “${c.review.question}”\n2. ${c.review.expect}\n3. Reopen the saved result after refreshing. Check the source and the saved review details.`,
    ...(c.ranked_scene_check ? [`[Run the ranked dance search](${c.ranked_scene_check.open}). ${c.ranked_scene_check.expect} To narrow the answer, ask “Which of those are Tamil?” with its parent_answer_id.`] : []),
    `Other scene searches\n\n${c.prompts.map((p) => `- ${p}`).join("\n")}`,
    `To replay a prior answer, open Home, choose Open Ask, then select the question in History and play a numbered citation. The two prepared answers are:\n\n${c.prior.map((p) => `- ${p}`).join("\n")}`,
    `Over HTTP, request a fresh token from \`${auth.method} ${auth.url}\` with \`${JSON.stringify(c.review.session.body)}\`. Send that token to \`${c.review.api.method} ${c.review.api.url}\` with this JSON body:\n\n\`\`\`json\n${JSON.stringify(c.review.api.body)}\n\`\`\``,
  ].join("\n\n"));

  const markdown = [
    "# MomentSearch",
    `> ${guide.pitch}`,
    `[Guide for people](${links.guide}) · [JSON guide](${links.json}) · [OpenAPI schema](${links.openapi}) · [Presenter scripts](${links.recording})`,
    "## How to review",
    `1. In a browser, [start the guided demo](${links.start_tour}). It opens ${guide.account.name} with test credit. Follow the highlighted controls, or use an individual step link below to select the correct account and start at that step. To explore independently, [open the app without the tour](${links.skip_tour}).\n2. For a company walkthrough, open its review question below. Ask the question in the same composer. Open a citation, save the decision and ask to see your saved work. Allow two minutes per company.\n3. Over HTTP, get a token for the company preset, then send it in the Authorization header. Each product step lists an API call. Each company has a question, a request body and a check against its evidence.`,
    "## Guided demo",
    ...steps,
    "## Company walkthroughs",
    guide.review_evidence,
    ...workspaces,
    "## Stripe features used",
    guide.stripe.map((s) => `- **${s.feature}**. ${s.what} Find it in ${s.where}`).join("\n"),
    "## Use the API",
    `Run the commands in order in a shell with curl and Python 3. The token request returns \`${auth.returns}\`. Use \`${auth.use}\` on subsequent calls. Change PRESET and request another token to switch companies.`,
    `\`\`\`sh\n${guide.quickstart.token}\n\`\`\``,
    "List recordings, find a scene, stream an answer, and inspect usage and credit.",
    `\`\`\`sh\n${guide.quickstart.calls}\n\`\`\``,
    "With the Apex token, request a security and safety handover.",
    `\`\`\`sh\n${guide.quickstart.workspace}\n\`\`\``,
    `For account state, read \`GET ${links.api}/v1/console/state\`. For a camera you started, use its id in \`GET ${links.api}/v1/live/incidents?session={id}\` and \`POST ${links.api}/v1/live/sessions/{id}/stop\`. For a media path such as /thumbs/… or /v1/workspace/pages/…, append the path to \`${links.api}\` and send the same bearer token.`,
    "## Notes",
    guide.notes.map((note) => `- ${note}`).join("\n"),
  ].join("\n\n") + "\n";

  return new Response(markdown, {
    headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}
