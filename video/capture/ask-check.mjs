import assert from "node:assert/strict";

/** Submit through the native composer and inspect the same event stream the browser rendered. */
export async function askQuestion(page, question) {
  await page.waitForURL(url => url.pathname === "/ask");
  const priorId = new URL(page.url()).searchParams.get("history");
  const composer = page.locator('[data-ask-console] [data-tour="workspace-query"]');
  const input = composer.getByRole("textbox", { name: "Question", exact: true });
  await input.fill(question);
  const [r] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith("/v1/ask") &&
        r.request().method() === "POST" &&
        r.request().postDataJSON()?.question === question,
      { timeout: 120000 },
    ),
    composer.getByRole("button", {name: "Ask", exact: true}).click(),
  ]);
  assert.equal(r.status(), 200);
  let body;
  try {
    body = await r.text();
  } catch (error) {
    if (!/evicted from inspector cache|No resource with given identifier/.test(String(error))) throw error;
    // Chrome can release streamed responses while navigating to the saved answer.
    // Inspect the exact history entry opened by this submission in that case.
    await page.waitForURL(u => u.pathname === "/ask" && u.searchParams.has("history") && u.searchParams.get("history") !== priorId);
    const answer = await page.evaluate(async () => {
      const id = new URL(location.href).searchParams.get("history");
      const {token} = JSON.parse(sessionStorage.getItem("momentsearch:session"));
      const response = await fetch("/api/v1/console/answers/" + encodeURIComponent(id), {headers:{Authorization:"Bearer " + token}});
      if (!response.ok) throw new Error("Could not read saved answer " + response.status);
      return response.json();
    });
    assert.equal(answer.question,question);
    assert.equal(answer.status,"done");
    return {analysis: answer.analysis, moments: answer.moments, done:{answer_id:answer.id}};
  }
  const events = new Map(
    body
      .trim()
      .split(/\r?\n\r?\n/)
      .filter((b) => b.startsWith("event: "))
      .map((b) => {
        const [event, data] = b.split(/\r?\n/);
        return [event.slice(7), JSON.parse(data.slice(6))];
      }),
  );
  assert.ok(
    events.has("answer.done"),
    JSON.stringify(events.get("answer.error") || events.get("error")),
  );
  const done = events.get("answer.done");
  await page.waitForURL(
    (u) =>
      u.pathname === "/ask" && u.searchParams.get("history") === done.answer_id,
  );
  return { ...events.get("retrieval"), done };
}
