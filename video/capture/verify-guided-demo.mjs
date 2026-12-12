import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const origin = process.env.DEMO_URL || "http://localhost:3100";
const companies = JSON.parse(await readFile(new URL("../../web/lib/company-workspaces.json", import.meta.url)));
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
page.setDefaultTimeout(20000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));
const panel = page.getByTestId("tour-panel");
const next = () => page.getByTestId("tour-next").click();
const at = (step, spot) => page.locator(`[data-testid="tour-panel"][data-step="${step}"][data-spot="${spot}"]`).waitFor();
const target = name => page.locator(`[data-tour="${name}"]`).first();

async function coldLaunch(company) {
  const context = await browser.newContext();
  try {
    const tab = await context.newPage();
    const sessions = [];
    tab.on("request", r => {
      if (r.method() === "POST" && r.url().endsWith("/v1/console/session")) sessions.push(r.postDataJSON());
    });
    const heading = tab.getByRole("heading", { name: company.name, exact: true });
    const mint = tab.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/v1/console/session") && r.request().postDataJSON()?.preset === company.preset);
    await tab.goto(origin + "/demo/start?tour=0&company=" + company.slug);
    const issued = await mint;
    assert.equal(issued.status(), 200);
    const accounts = await context.request.get(issued.url().replace(/\/session$/, "/accounts"));
    const { presets } = await accounts.json();
    await heading.waitFor();
    if (company === companies[0]) {
      // Two company links opened side by side must keep their own accounts on reload.
      const otherTab = await context.newPage();
      const other = companies[1];
      await otherTab.goto(origin + "/demo/start?tour=0&company=" + other.slug);
      await otherTab.getByRole("heading", { name: other.name, exact: true }).waitFor();
    }
    await tab.reload();
    await heading.waitFor();
    const persisted = await tab.evaluate(() => JSON.parse(sessionStorage.getItem("momentsearch:session"))?.account_id);
    assert.ok(persisted);
    assert.equal(persisted, presets[company.preset]);
    assert.deepEqual(sessions, [{ preset: company.preset }]);
    console.log(company.name + " direct link opened the selected account from a clean browser and survived refresh.");
  } finally {
    await context.close();
  }
}

async function reviewerGuide() {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 360, height: 800 } });
  try {
    const guide = await context.newPage();
    const response = await guide.goto(origin + "/demo");
    assert.equal(response.status(), 200);
    await guide.getByRole("heading", { name: "Reviewing with an AI agent?" }).waitFor();

    const alternate = type => guide.locator(`link[rel=alternate][type="${type}"]`).getAttribute("href");
    const markdownUrl = await alternate("text/markdown");
    const jsonUrl = await alternate("application/json");
    assert.equal(markdownUrl, origin + "/llms.txt");
    assert.equal(jsonUrl, origin + "/demo.json");
    const mdResponse = await context.request.get(markdownUrl);
    const jsonResponse = await context.request.get(jsonUrl);
    assert.match(mdResponse.headers()["content-type"], /text\/markdown/);
    assert.match(jsonResponse.headers()["content-type"], /application\/json/);
    const md = await mdResponse.text();
    const manifest = await jsonResponse.json();
    const schema = await (await context.request.get(manifest.links.openapi)).json();
    assert.equal(manifest.steps.length, 6);
    for (const step of manifest.steps) {
      assert.equal(await guide.getByTestId("open-step-" + step.n).getAttribute("href"), step.open);
      assert.equal(step.open, origin + "/demo/start?step=" + step.n);
      assert.ok(md.includes(step.open) && md.includes(step.expect[0]));
      assert.ok(schema.paths[step.api.path]?.[step.api.method.toLowerCase()]);
    }
    assert.equal(manifest.workspaces.length, companies.length);
    for (const c of companies) {
      const work = manifest.workspaces.find(w => w.slug === c.slug);
      assert.equal(await guide.getByTestId("launch-" + c.slug).getAttribute("href"), work.launch);
      assert.equal(await guide.getByTestId("tour-" + c.slug).getAttribute("href"), work.guided_tour);
      assert.equal(work.review.session.body.preset, c.preset);
      assert.equal(new URL(work.review.open).searchParams.get("q"), work.review.api.body.question);
      assert.ok(md.includes(work.review.open) && md.includes(work.review.expect));
    }
    assert.equal(await guide.locator("#stripe tbody tr").count(), manifest.stripe.length);
    assert.equal(await guide.locator("#api pre").first().textContent(), manifest.quickstart.token);
    assert.equal(await guide.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    console.log("Server-rendered reviewer guide, six step links, five company checks, Markdown, JSON and API schema passed.");
  } finally {
    await context.close();
  }
}

async function cameraStops() {
  const started = page.waitForResponse(r => r.url().endsWith("/v1/live/sample") && r.request().method() === "POST");
  await target("live-add-sample").click();
  const response = await started;
  assert.equal(response.status(), 200);
  const feed = await response.json();
  const stopUrl = response.url().replace(/sample$/, "sessions/" + feed.id + "/stop");
  let stopped = false;
  try {
    await at(5, 2);
    await target("live-wall").waitFor();
    await next();
    await target("live-alerts").waitFor();
    await next();
    await at(5, 4);
    const meter = target("live-meter");
    // Only stop the feed created by this check.
    assert.equal(await meter.getByRole("heading").first().textContent(), feed.name);
    const stopping = page.waitForResponse(r => r.url() === stopUrl && r.request().method() === "POST");
    await meter.getByRole("button", { name: "Remove" }).click();
    assert.equal((await stopping).status(), 200);
    stopped = true;
    await at(5, "done");
    await next();
  } finally {
    if (!stopped) {
      await page.evaluate(async url => {
        const session = JSON.parse(sessionStorage.getItem("momentsearch:session"));
        await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + session.token } });
      }, stopUrl);
    }
  }
}

async function productTour() {
  await page.goto(origin + "/demo");
  await page.getByRole("link", { name: "Start the guided demo" }).click();
  await at(1, 1);
  await page.getByRole("heading", { name: "Apex Components", exact: true }).waitFor();
  await page.getByTestId("tour-checklist").click();
  assert.equal(await page.getByTestId("tour-steps").getByRole("button").count(), 6);
  await page.getByTestId("tour-checklist").click();
  await next();
  await target("nav-ask").click();
  await at(2, 1);
  await target("ask-moments").waitFor({ timeout: 90000 });
  await next();
  await target("ask-answer").waitFor({ timeout: 120000 });
  await page.reload();
  await at(2, 2);
  await target("ask-answer").waitFor({ timeout: 120000 });
  await next();
  await at(3, 1);
  await target("ask-mode").waitFor();
  await next();
  const firstClip = target("ask-moments").getByRole("button", { name: "Play moment 1", exact: true });
  await firstClip.waitFor();
  const card = await firstClip.locator("..").textContent();
  assert.match(card, /Desk camera/);
  assert.match(card, /holding a mobile phone at the workstation/i);
  await firstClip.click();
  await page.waitForFunction(() => Array.from(document.querySelectorAll("video")).some(
    v => v.readyState >= 2 && v.currentTime >= 2.8 && v.currentTime < 12,
  ));
  await at(3, "done");
  await next();
  await at(4, 1);
  await target("library-list").locator("tbody tr").first().click();
  await at(4, 2);
  await target("video-transcript").waitFor();
  await next();
  await at(5, 1);
  await target("live-add-sample").waitFor();
  if (process.env.VERIFY_CAMERA === "1") {
    await cameraStops();
  } else {
    await page.getByTestId("tour-checklist").click();
    await page.getByTestId("tour-steps").getByRole("button", { name: /Check your usage/ }).click();
  }
  await target("billing-invoice").waitFor();
  await next();
  await target("billing-credits").waitFor();
  await next();
  await page.getByTestId("tour-finished").waitFor();
  await page.getByTestId("tour-explore").click();
  assert.equal(await panel.count(), 0);
  console.log("Six-step product tour, matching clips, transcript, camera controls and usage passed.");
}

async function companyTour(c) {
  await page.goto(origin + "/demo");
  await page.getByTestId("tour-" + c.slug).click();
  await at(1, 1);
  await page.getByRole("heading", { name: c.name, exact: true }).waitFor();
  await next();
  const saved = await page.evaluate(async () => {
    const session = JSON.parse(sessionStorage.getItem("momentsearch:session"));
    const api = location.hostname === "localhost" ? "http://localhost:8000" : location.origin + "/api";
    const r = await fetch(api + "/v1/workspace", {headers:{Authorization:"Bearer " + session.token}});
    return (await r.json()).saved;
  });
  await target("nav-ask").click();
  await at(2, 1);
  await next();
  await target("workspace-prompt").click();
  await at(2, "done");
  await next();
  await at(3, 1);
  await target("workspace-first-result").click();
  await at(3, 2);
  await page.reload();
  await at(3, 2);
  await target(c.slug === "indigo" ? "workspace-record" : "workspace-play").click();
  await at(3, 3);
  if (c.slug !== "indigo") {
  const movie = page.getByTestId("evidence-inspector").locator("video");
  await movie.waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="evidence-inspector"] video')?.readyState >= 2);
  } else { await page.getByTestId("evidence-inspector").locator("pre").waitFor(); }
  const brief = c.slug === "apex" || c.slug === "indigo";
  await target(brief ? "workspace-save-brief" : "workspace-save").waitFor();
  if (brief) {
    const save = page.waitForResponse(r => /\/briefs\/[^/]+\/save$/.test(r.url()) && r.request().method() === "POST");
    await target("workspace-save-brief").click();
    assert.equal((await save).status(), 200);
    await at(3, "done");
  } else if (process.env.VERIFY_SAVE === "1") {
    const inspector = page.getByTestId("evidence-inspector");
    const source = await inspector.getAttribute("data-source");
    const start = Number(await inspector.getAttribute("data-at"));
    const original = saved.find(s => s.evidence.source_key === source && s.evidence.start_s === start &&
      s.decision === c.decision && s.title === s.evidence.entity && (!s.thesis || s.thesis === c.prompts[0]));
    assert.ok(original, "The replay needs the staged decision for the first result");
    // Re-save the existing note and range so repeated checks preserve the demo.
    await inspector.getByLabel("In (seconds)", { exact: true }).fill(String(original.start_s));
    await inspector.getByLabel("Out (seconds)", { exact: true }).fill(String(original.end_s));
    await inspector.getByLabel(c.slug === "titan" ? "Partner note" : "Review note").fill(original.rationale);
    if (c.slug === "titan") {
      await page.route("**/v1/workspace/outputs", route => route.fulfill({
        status: 503, contentType: "application/json", body: JSON.stringify({ error: { message: "Retry this save." } }),
      }), { times: 1 });
      await target("workspace-save").click();
      await inspector.getByRole("alert").waitFor();
      await at(3, 3);
    }
    const write = page.waitForResponse(r => r.url().endsWith("/v1/workspace/outputs") && r.request().method() === "POST");
    await target("workspace-save").click();
    const response = await write;
    assert.equal(response.status(), 200);
    assert.equal((await response.json()).id, original.id);
    await at(3, "done");
  }
  await next();
  await at(4, 1);
  await target(brief ? "workspace-saved-brief" : "workspace-saved-result").click();
  await at(4, "done");
  await next();
  await page.getByTestId("tour-finished").waitFor();
  await page.getByTestId("tour-explore").click();
  await page.getByTestId("sidebar-guided-demo").click();
  await at(1, 1);
  await page.getByTestId("tour-skip").click();
  assert.equal(await panel.count(), 0);
  console.log(c.name + " guided search, citation playback, saved evidence, refresh, restart and skip passed.");
}

async function deepLinks() {
  await page.goto(origin + "/demo/start?company=titan&record=1&step=3");
  await at(3, 1);
  await panel.getByRole("heading", { name: "Say" }).waitFor();
  await page.keyboard.press("Alt+h");
  await panel.waitFor({ state: "hidden" });
  await page.keyboard.press("Alt+h");
  await at(3, 1);
  await page.getByTestId("tour-back").click();
  await at(2, 1);
  await page.locator("aside").first().getByRole("button", { name: /Titan Capital/ }).click();
  await page.locator("aside").first().getByRole("button", { name: /IndiGo/ }).click();
  await page.getByRole("heading", { name: "IndiGo", exact: true }).waitFor();
  assert.equal(await panel.count(), 0);
  await page.goto(origin + "/demo/start?company=ottplay");
  await page.getByRole("heading", { name: "OTTplay", exact: true }).waitFor();
  assert.equal(await panel.count(), 0);
  await page.goto(origin + "/demo/start?tour=0");
  await page.getByRole("heading", { name: "Apex Components", exact: true }).waitFor();
  assert.equal(await panel.count(), 0);
  await page.goto(origin + "/demo/start?step=6");
  await at(6, 1);
  await page.getByRole("button", { name: "Hide the tour" }).click();
  await page.getByTestId("tour-show").click();
  await at(6, 1);
  await page.getByTestId("tour-exit").click();
  await page.reload();
  await target("billing-invoice").waitFor();
  assert.equal(await panel.count(), 0);
  console.log("Legacy entry URLs, recording notes, keyboard controls and unguided account launches passed.");
}

try {
  if (!process.env.DEMO_COMPANY) {
    await reviewerGuide();
    await productTour();
  }
  for (const c of companies.filter(c => !process.env.DEMO_COMPANY || c.slug === process.env.DEMO_COMPANY)) {
    await coldLaunch(c);
    await companyTour(c);
  }
  await deepLinks();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
