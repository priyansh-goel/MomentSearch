/** Exercise the same five launch links, search forms, citations and saved outputs used in the pitch. */
import { chromium } from "playwright-core";
import { askQuestion } from "./ask-check.mjs";
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const companies = JSON.parse(
  await readFile(
    new URL("../../web/lib/company-workspaces.json", import.meta.url),
  ),
);
const expected = {
  apex: [
    ["2-workshop-coffee.mp4", 5],
    ["1-desk-phone.mp4", 3],
    ["PAev56PoNts", 38],
  ],
  ottplay: [
    ["4_eEgJhsBMo", 107],
    ["k55g2zx1ceI", 93],
    ["hGM87LCJxRc", 63],
  ],
  indigo: [
    ["uzHCqcN-Q-g", 145],
    ["uzHCqcN-Q-g", 143],
    ["uzHCqcN-Q-g", 137],
  ],
  titan: [
    ["dlLKDANTjKM", 89],
    ["MnmqYxuU5SA", 369],
    ["9MaybdmRk1E", 122],
  ],
  makemytrip: [
    ["CU4HAvc5j0A", 210],
    ["hyatt-goa-twin", 2],
    ["Q8773C8TfIs", 18],
  ],
};
const origin = process.env.DEMO_URL || "http://localhost:3100";
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.setDefaultTimeout(30000);
const failures = [];
const contrast = {
  apex: ["3-hand-phone.mp4", 6, "The workstation is outside the frame"],
  ottplay: ["4_eEgJhsBMo", 148, "spectators in suits"],
  indigo: ["uzHCqcN-Q-g", 157, "empty baggage carousel"],
  titan: ["9MaybdmRk1E", 122, "packaged ice pops"],
  makemytrip: ["CU4HAvc5j0A", 229, "small boat from the lawn"],
};
async function chooseLibraryItem(key, description) {
  await askQuestion(page, "Browse the evidence library");
  await page.getByTestId("ask-tool").waitFor();
  const target = page
    .locator('button[data-testid="result"]')
    .filter({ hasText: description })
    .and(page.locator(`[data-source="${key}"]`))
    .first();
  const more = page.getByRole("button", { name: "Show more results" });
  while (!(await target.count()) && (await more.count())) await more.click();
  await target.click();
  const back = page.getByRole("button", { name: "Return to indexed frame" });
  if (await back.isVisible()) await back.click();
  await page
    .getByTestId("evidence-inspector")
    .locator("img")
    .evaluate((img) => img.decode());
}
async function openSaved() {
  await askQuestion(page, "Show my saved work");
  await page.getByTestId("saved-output").first().waitFor();
}
async function checkContrast(slug) {
  const [key, time, description] = contrast[slug];
  await chooseLibraryItem(key, description);
  const inspector = page.getByTestId("evidence-inspector");
  assert.equal(Number(await inspector.getAttribute("data-at")), time);
  if (slug === "makemytrip") {
    await inspector
      .getByLabel("Room decision")
      .selectOption("Needs another angle");
    await inspector
      .getByLabel("Review note")
      .fill(
        "The lawn shot shows the bay. Request a continuous angle from the guest room.",
      );
    await page.getByTestId("save-output").click();
    await page.locator(".save-status").filter({ hasText: /saved/i }).waitFor();
    await page.reload();
    await openSaved();
    await page
      .getByTestId("saved-output")
      .filter({ hasText: "Needs another angle" })
      .first()
      .click();
    assert.equal(Number(await inspector.getAttribute("data-at")), time);
    assert.equal(
      await inspector.getByLabel("Room decision").inputValue(),
      "Needs another angle",
    );
  }
  if (slug === "indigo") {
    await openSaved();
    const reviewed = [];
    for (const row of await page.getByTestId("saved-output").all()) {
      await row.click();
      if ((await inspector.getAttribute("data-source")) === key)
        reviewed.push(Number(await inspector.getAttribute("data-at")));
    }
    assert.ok(reviewed.includes(137) && reviewed.includes(145));
    assert.deepEqual(
      reviewed,
      [...reviewed].sort((a, b) => a - b),
    );
  }
}
async function checkEpisodes() {
  const summary = page.getByText("Shark Tank India episodes (3)", {
    exact: true,
  });
  await summary.waitFor();
  const episodes = page.locator("details.episode");
  assert.equal(await episodes.count(), 3);
  for (const item of await episodes.all()) {
    const edition = await item.locator("summary").innerText();
    await item.locator("summary").click();
    await item.getByRole("slider").focus();
    await item.getByRole("slider").press("ArrowRight");
    await item.getByRole("button", { name: "Play full episode" }).click();
    const runtime = await item.locator("video").evaluate(
      (v) =>
        new Promise((resolve, reject) => {
          const ready = () => resolve(v.duration);
          if (v.readyState >= 2) ready();
          else {
            v.addEventListener("loadeddata", ready, { once: true });
            v.addEventListener(
              "error",
              () => reject(new Error("Episode playback failed")),
              { once: true },
            );
          }
        }),
    );
    const minutes = Math.floor(runtime / 60);
    assert.ok(edition.includes(minutes + ":"), edition + " duration mismatch");
    const chapter = item
      .locator("button")
      .filter({ hasText: "reviewed" })
      .first();
    await chapter.click();
    await page
      .getByTestId("evidence-inspector")
      .locator("img")
      .evaluate((img) => img.decode());
    await item.getByRole("button", { name: "Show preview frames" }).click();
    await item.locator("summary").click();
  }
  await summary.click();
}
async function checkPitchIntake() {
  await askQuestion(page, "Browse Shark Tank India episodes");
  await checkEpisodes();
  await askQuestion(page, "Add a pitch");
  await page.getByLabel("Startup name").fill("Gijit");
  const file = fileURLToPath(
    new URL("../../data/company-staging/decks/gijit.pdf", import.meta.url),
  );
  await page.locator('input[name="deck"]').setInputFiles(file);
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith("/v1/workspace/pitches") &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Add submission" }).click();
  assert.equal((await response).status(), 200);
  await page.locator('[data-tour="ask-answer"]').getByRole("heading", {name:"Pitch matches"}).waitFor({timeout:120000});
  await askQuestion(page, "Browse the evidence library");
  await page.getByTestId("ask-tool").waitFor();
  const slide = page.getByTestId("result").filter({ hasText: "Gijit" }).first();
  while (!(await slide.count()))
    await page.getByRole("button", { name: "Show more results" }).click();
  await slide.click();
  const inspector = page.getByTestId("evidence-inspector");
  const label = await inspector.locator(".evidence-caption").innerText();
  assert.match(label, /Deck page/);
  assert.match(label, /Slide 1/);
  await inspector.locator("img").evaluate((img) => img.decode());
}
async function checkAccountSwitch() {
  await page.locator("aside button[aria-expanded]").first().click();
  await page
    .locator("aside")
    .getByRole("button", { name: /Titan Capital/ })
    .click();
  await page
    .getByRole("heading", { name: "Titan Capital", exact: true })
    .waitFor();
  await page.locator('aside nav a[href="/ask"]').click();
  await page.getByRole("textbox", {name:"Question",exact:true}).waitFor();
  await openSaved();
  const rows = page.getByTestId("saved-output");
  await rows.first().waitFor();
  assert.ok(
    (await rows.allTextContents()).every(
      (text) =>
        !text.includes("Verified room asset") &&
        !text.includes("Needs another angle"),
    ),
  );
}
try {
  const selected = process.env.DEMO_COMPANY
    ? companies.filter(company => company.slug === process.env.DEMO_COMPANY)
    : companies;
  assert.ok(selected.length, "Choose a company from the demo catalog.");
  for (const company of selected) {
    try {
      await page.goto(origin + "/demo");
      await page.getByTestId("launch-" + company.slug).click();
      await page
        .getByRole("heading", { name: company.name, exact: true })
        .waitFor();
      await page.getByRole("heading", { name: "Ask your library" }).waitFor();
      if(process.env.REQUIRE_NATIVE_HISTORY === "1") {
        for (const question of company.prior) {
          await page.getByRole("link", { name: "Open Ask", exact: true }).click();
          await page.getByRole("button", { name: "Open answer for " + question, exact: true }).last().click();
          const answer = page.locator('[data-tour="ask-answer"]');
          await answer.waitFor();
          const timing = await answer.locator('[data-kind="timing_review"]').count();
          if (timing) {
            await answer.getByTestId("corpus-citation").first().click();
            await answer.getByText("Inspect original record").first().click();
            await answer.locator("pre").first().waitFor();
          } else if (await answer.getByTestId("corpus-citation").count()) {
            await answer.getByTestId("corpus-citation").first().click();
            await answer.getByRole("button", {name:"Play evidence"}).click();
          } else {
            await answer.getByTitle(/^Play clip .* at the exact second$/).first().click();
          }
          if (!timing) await page.waitForFunction(() => [...document.querySelectorAll("video")].some(v=>v.readyState>=2&&!v.error));
          await page.locator('aside nav a[href="/"]').click();
          await page.getByRole("heading",{name:company.name,exact:true}).waitFor();
        }
      }
      if (process.env.HOME_SCREENSHOTS) {
        await mkdir(process.env.HOME_SCREENSHOTS, { recursive: true });
        await page.screenshot({
          path: join(process.env.HOME_SCREENSHOTS, company.slug + "-home.png"),
        });
      }
      await page.locator('aside nav a[href="/ask"]').click();
      await page.waitForURL(url => url.pathname === "/ask" && !url.search);
      await page.getByRole("heading", {name:"Ask",exact:true}).waitFor();
      const root = page.getByRole("textbox", {name:"Question",exact:true});
      await root.waitFor();
      for (const [idx, [key, at]] of expected[company.slug].entries()) {
        const {analysis} = await askQuestion(page, company.prompts[idx]);
        assert.ok(analysis, company.prompts[idx]);
        const hits = analysis.groups.flatMap(group => group.items.map(item => analysis.citations[item.proof[0]]));
        const rank = hits.findIndex(
          (e) => e.source_key === key && (e.start_s ?? e.page) === at,
        );
        console.log(
          company.slug,
          idx + 1,
          "rank",
          rank + 1,
          hits.slice(0, 3).map((e) => [e.source_key, e.start_s ?? e.page]),
        );
        assert.ok(
          rank >= 0 && rank < 3,
          "Expected citation in the first three",
        );
        if (company.slug === "titan" && idx !== 1) {
          const names = hits.map(hit => hit.entity);
          const required = idx === 0 ? ["EZO", "Kiko Live"] : ["Skippi", "Beyond Snack"];
          for (const name of required) assert.ok(names.includes(name), name);
          const unrelated = idx === 0 ? ["Manpacks", "TagZ Foods", "Beyond Snack"] : ["Manpacks", "The Sass Bar", "Hammer", "Kiko Live", "Goodybag"];
          for (const name of unrelated) assert.ok(!names.includes(name), name);
        }
        const btn = page.getByTestId("corpus-finding").nth(rank).getByTestId("corpus-citation").first();
        await btn.click();
        const inspector = page.getByTestId("evidence-inspector");
        assert.equal(await inspector.getAttribute("data-source"), key);
        assert.equal(Number(await inspector.getAttribute("data-at")), at);
        await inspector.locator("img").evaluate((img) => img.decode());
        if (!hits[rank].page) {
          await inspector
            .getByRole("button", { name: "Play evidence" })
            .click();
          if (process.env.REQUIRE_LOCAL_PLAYBACK === "1")
            assert.ok(
              hits[rank].local_playback,
              "Expected a locally cached edition",
            );
          if (hits[rank].local_playback) {
            await inspector.locator("video").evaluate(
              (v) =>
                new Promise((ok, fail) => {
                  if (v.readyState >= 2) ok();
                  else {
                    v.addEventListener("loadeddata", ok, { once: true });
                    v.addEventListener(
                      "error",
                      () => fail(new Error("Playback failed")),
                      { once: true },
                    );
                  }
                }),
            );
            const t = await inspector
              .locator("video")
              .evaluate((v) => v.currentTime);
            assert.ok(t >= at - 0.5 && t <= hits[rank].end_s + 1);
          } else {
            const src = await inspector.locator("iframe").getAttribute("src");
            assert.ok(
              src.includes(`/${key}?start=${at}&`),
              "Publisher player must seek to the citation",
            );
          }
        }
        if (idx === 0) {
          await page.getByTestId("save-output").click();
          await page
            .locator(".save-status")
            .filter({ hasText: /saved/i })
            .waitFor();
          await page.reload();
          await root.waitFor();
          await openSaved();
          const saved = page
            .getByTestId("saved-output")
            .filter({ hasText: hits[rank].entity })
            .first();
          await saved.click();
          assert.equal(
            await page
              .getByTestId("evidence-inspector")
              .getAttribute("data-source"),
            key,
          );
          if (company.slug === "apex") {
            const pending = page.waitForEvent("download");
            await inspector
              .getByRole("button", { name: "Download handover MP4" })
              .click();
            const download = await pending;
            const bytes = await readFile(await download.path());
            assert.equal(bytes.subarray(4, 8).toString(), "ftyp");
          }

        }
      }
      await checkContrast(company.slug);
      if (company.slug === "titan") await checkPitchIntake();
      if (company.slug === "makemytrip") await checkAccountSwitch();
      console.log(
        company.slug,
        "passed home, playable citations, contrast and saved decision",
      );
    } catch (e) {
      console.error(company.slug, e.message);
      failures.push([company.slug, e.message]);
    }
  }
} finally {
  await browser.close();
}
if (failures.length) {
  console.error(failures);
  process.exitCode = 1;
}
