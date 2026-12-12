// Records each product scene against the running console.
//   node capture/scenes.mjs home ask clips topup live billing
// Accounts come from capture/accounts.json ({ studio, apex }), staged by stage_video.py.
import fs from "node:fs";
import path from "node:path";
import { launch, signIn, startRecording, encode, moveTo, clickOn, typeSlow, box, centerOf, CONSOLE, OUT } from "./lib.mjs";

const ACC = JSON.parse(fs.readFileSync(new URL("./accounts.json", import.meta.url), "utf8"));
const QUESTION = "Which car won the Corvette ZR1X vs Ferrari SF90 drag race, and by how much?";
const MOMENT = "a foldable phone being opened";
const NEW_VIDEO = "https://www.youtube.com/watch?v=_xjxwl1zLMc";

const wait = (page, ms) => page.waitForTimeout(ms);

async function open(context, account, url) {
  const page = await context.newPage();
  await signIn(page, account);
  await page.evaluate(() => {
    localStorage.setItem("momentsearch:tour-offer-dismissed", "1");
    localStorage.removeItem("momentsearch:tour");
  });
  await page.goto(CONSOLE + url);
  await page.waitForLoadState("networkidle").catch(() => {});
  await wait(page, 1500);
  await page.mouse.move(1000, 560);
  return page;
}

async function save(name, rec) {
  const r = await rec.stop();
  fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify({ marks: r.marks, duration: r.end - r.t0 }, null, 1));
  await encode(name);
}

const SCENES = {
  async home(context) {
    const page = await open(context, ACC.studio, "/");
    const rec = await startRecording(page, "home");
    await wait(page, 1200);
    rec.mark("strip", { box: await box(page, "[data-tour=strip]") });
    const [sx, sy] = await centerOf(page, "[data-tour=strip]");
    await moveTo(page, sx - 380, sy, 900);
    await moveTo(page, sx + 320, sy, 1800);
    await wait(page, 600);
    const lib = page.getByText("Your library").first();
    rec.mark("library", { box: await box(page, lib) });
    await moveTo(page, 640, 520, 900);
    await wait(page, 1600);
    rec.mark("nav-ask", { box: await box(page, "nav >> text=Ask") });
    await clickOn(page, page.locator("aside a[href='/ask'], nav a[href='/ask']").first());
    await page.waitForURL(/\/ask/);
    await wait(page, 1500);
    await save("home", rec);
    await page.close();
  },

  async ask(context) {
    const page = await open(context, ACC.studio, "/ask");
    const rec = await startRecording(page, "ask");
    await wait(page, 700);
    const input = page.locator("textarea").first();
    await clickOn(page, input);
    rec.mark("type");
    await typeSlow(page, QUESTION, 26);
    await wait(page, 400);
    rec.mark("submit", { box: await box(page, page.getByRole("button", { name: /^Ask/ }).first()) });
    await page.keyboard.press("Enter");
    await page.getByText(/moments in \d/).first().waitFor({ timeout: 30000 });
    rec.mark("moments", { box: await box(page, "[data-tour=ask-moments]") });
    await moveTo(page, 760, 420, 700);
    await wait(page, 500);
    await page.evaluate(() => window.scrollBy({ top: 330, behavior: "smooth" }));
    await wait(page, 900);
    rec.mark("scrolled", { moments: await box(page, "[data-tour=ask-moments]") });
    await moveTo(page, 600, 640, 700);
    await page.locator("[data-tour=ask-answer]").waitFor({ timeout: 90000 }).catch(() => {});
    rec.mark("answer-done", { box: await box(page, "[data-tour=ask-answer]"), strip: await box(page, "[data-tour=strip]") });
    await wait(page, 1500);
    const cite = page.locator("[data-tour=ask-answer] button").first();
    rec.mark("cite", { box: await box(page, cite) });
    await clickOn(page, cite, { ms: 900 });
    await wait(page, 600);
    rec.mark("clip-panel", { box: await box(page, page.locator("video").first()) });
    await wait(page, 4200);
    const receiptBtn = page.locator("[data-tour=ask-receipt] button[aria-expanded]").first();
    await receiptBtn.scrollIntoViewIfNeeded();
    await wait(page, 500);
    await clickOn(page, receiptBtn);
    await wait(page, 700);
    rec.mark("receipt", { box: await box(page, "[data-tour=ask-receipt]"), strip: await box(page, "[data-tour=strip]") });
    await moveTo(page, 1100, 700, 800);
    await wait(page, 3500);
    await save("ask", rec);
    await page.close();
  },

  async clips(context) {
    const page = await open(context, ACC.studio, "/ask");
    const rec = await startRecording(page, "clips");
    await wait(page, 600);
    const mode = page.locator("[data-tour=ask-mode]").getByText("Clips only");
    rec.mark("mode", { box: await box(page, "[data-tour=ask-mode]") });
    await clickOn(page, mode);
    await wait(page, 400);
    await clickOn(page, page.locator("textarea").first(), { ms: 500 });
    await page.keyboard.press("Meta+A");
    await page.keyboard.press("Backspace");
    rec.mark("type");
    await typeSlow(page, MOMENT, 30);
    await wait(page, 300);
    await page.keyboard.press("Enter");
    rec.mark("submit");
    await page.getByText(/moments in \d/).first().waitFor({ timeout: 30000 });
    await wait(page, 700);
    rec.mark("moments", { box: await box(page, "[data-tour=ask-moments]") });
    await wait(page, 900);
    await page.evaluate(() => window.scrollBy({ top: 330, behavior: "smooth" }));
    await wait(page, 900);
    rec.mark("scrolled", { moments: await box(page, "[data-tour=ask-moments]") });
    const card = page.locator("[data-tour=ask-moments] > *").nth(1);
    const cb = await card.boundingBox();
    await moveTo(page, cb.x + cb.width / 2, cb.y + 45, 900);
    await wait(page, 250);
    await page.mouse.down();
    await wait(page, 70);
    await page.mouse.up();
    await wait(page, 800);
    rec.mark("clip-panel", { box: await box(page, page.locator("video").first()) });
    await wait(page, 3500);
    rec.mark("receipt", { box: await box(page, "[data-tour=ask-receipt]"), strip: await box(page, "[data-tour=strip]") });
    await wait(page, 2500);
    await save("clips", rec);
    await page.close();
  },

  async topup(context) {
    // Part A: add a video, see the estimate and the 402, open Checkout.
    const page = await open(context, ACC.studio, "/library");
    let rec = await startRecording(page, "topup_a");
    await wait(page, 900);
    await clickOn(page, page.getByRole("button", { name: /Add video/ }).first());
    await page.getByLabel("Video link").waitFor();
    await wait(page, 500);
    rec.mark("type");
    await typeSlow(page, NEW_VIDEO, 14);
    await wait(page, 300);
    await clickOn(page, page.getByRole("button", { name: "Check link" }));
    await page.getByText(/billed only when indexing finishes/).first().waitFor({ timeout: 60000 });
    await wait(page, 500);
    rec.mark("estimate", { box: await box(page, page.getByText(/billed only when indexing finishes/).first()) });
    await wait(page, 1800);
    const startBtn = page.getByRole("button", { name: /Start indexing/ }).first();
    rec.mark("start", { box: await box(page, startBtn), dialog: await box(page, "[role=dialog]") });
    await clickOn(page, startBtn, { ms: 800 });
    const alert = page.locator("[role=alert]").filter({ hasText: "Top up to continue" }).first();
    await alert.waitFor({ timeout: 15000 });
    await wait(page, 400);
    rec.mark("402", { box: await box(page, alert), dialog: await box(page, "[role=dialog]") });
    await wait(page, 2200);
    await clickOn(page, alert.getByText("View API response"));
    await wait(page, 600);
    rec.mark("json", { box: await box(page, alert) });
    await wait(page, 2600);
    const pack = alert.getByRole("button", { name: /Top up \$10/ });
    rec.mark("pack", { box: await box(page, pack) });
    await clickOn(page, pack);
    await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30000 });
    rec.mark("left");
    await save("topup_a", rec);

    // Part B: real Stripe Checkout (test mode), card 4242.
    await page.waitForLoadState("networkidle").catch(() => {});
    // Every Checkout field (and Pay) lives inside one Stripe Elements iframe.
    const fr = page.frameLocator('iframe[src*="elements-inner-habanero"]').first();
    await fr.locator("#payment-numberInput").waitFor({ timeout: 45000 });
    await wait(page, 1200);
    rec = await startRecording(page, "topup_b");
    await wait(page, 1200);
    rec.mark("checkout");
    const fill = async (sel, text, d = 35) => {
      const el = fr.locator(sel).first();
      // Some fields (city, state, ZIP) appear only after the street address is in.
      if (!(await el.waitFor({ state: "visible", timeout: 6000 }).then(() => true).catch(() => false))) return false;
      if (await el.inputValue().catch(() => "")) return true;
      await clickOn(page, el, { ms: 450, pause: 120 });
      await typeSlow(page, text, d);
      return true;
    };
    await fill("#paymentForm-emailInput", "studio@momentsearch.test", 20);
    rec.mark("card", { box: await box(page, fr.locator("#payment-numberInput")) });
    await fill("#payment-numberInput", "4242424242424242", 40);
    await fill("#payment-expiryInput", "1234", 60);
    await fill("#payment-cvcInput", "123", 60);
    await fill("#billingAddress-nameInput", "Review Studio", 30);
    const country = fr.locator("#billingAddress-countryInput");
    if (await country.count()) {
      await country.selectOption("US").catch(() => {});
      await wait(page, 700);
    }
    await fill("#billingAddress-addressLine1Input", "354 Oyster Point Blvd", 18);
    await page.keyboard.press("Escape"); // close the address suggestions
    await wait(page, 900);
    await fill("#billingAddress-localityInput", "South San Francisco", 18);
    const st = fr.locator("#billingAddress-administrativeAreaInput");
    if ((await st.count()) && (await st.isVisible().catch(() => false))) await st.selectOption("CA").catch(() => {});
    await fill("#billingAddress-postalCodeInput", "94080", 40);
    await fill("#billingAddress-localityInput", "South San Francisco", 18); // in case it showed late
    await wait(page, 700);
    const pay = fr.getByRole("button", { name: /^Pay/ }).first();
    rec.mark("pay", { box: await box(page, pay) });
    await clickOn(page, pay, { ms: 700 });
    await page.waitForURL((u) => u.toString().startsWith(CONSOLE), { timeout: 60000 });
    rec.mark("returned");
    await save("topup_b", rec);

    // Part C: back in the console, credit lands and indexing starts on its own.
    rec = await startRecording(page, "topup_c");
    rec.mark("back", { strip: await box(page, "[data-tour=strip]") });
    await wait(page, 2500);
    rec.mark("credit", { strip: await box(page, "[data-tour=strip]") });
    const t0 = Date.now();
    let status = "";
    while (Date.now() - t0 < 240000) {
      const s = await page.evaluate(() => document.body.innerText);
      const now = /Indexing|Downloading|Queued/i.test(s) ? "working" : "idle";
      if (now !== status) {
        rec.mark(`status-${now}`);
        status = now;
      }
      if (status === "idle" && Date.now() - t0 > 20000) break;
      await wait(page, 1000);
    }
    await wait(page, 1500);
    rec.mark("done", { strip: await box(page, "[data-tour=strip]"), list: await box(page, "[data-tour=library-list]") });
    await wait(page, 2500);
    await save("topup_c", rec);
    await page.close();
  },

  async live(context) {
    const page = await open(context, ACC.apex, "/live");
    const rec = await startRecording(page, "live");
    await wait(page, 1000);
    const add = page.locator("[data-tour=live-add-sample]").first();
    rec.mark("add1", { box: await box(page, add) });
    await clickOn(page, add);
    await wait(page, 3500);
    rec.mark("add2");
    await clickOn(page, add, { ms: 400 });
    await wait(page, 3000);
    rec.mark("add3");
    await clickOn(page, add, { ms: 400 });
    await wait(page, 1500);
    rec.mark("wall", { box: await box(page, "[data-tour=live-wall]") });
    await moveTo(page, 900, 380, 800);
    const count = () =>
      page.evaluate(() => {
        const el = document.querySelector("[data-tour=live-alerts]");
        if (!el) return 0;
        return el.querySelectorAll("tbody tr, li").length;
      });
    let seen = await count();
    const t0 = Date.now();
    while (Date.now() - t0 < 32000) {
      const n = await count();
      if (n > seen) {
        rec.mark("alert", { n });
        seen = n;
      }
      await wait(page, 250);
    }
    const alerts = page.locator("[data-tour=live-alerts]");
    await alerts.scrollIntoViewIfNeeded().catch(() => {});
    await wait(page, 800);
    rec.mark("alerts", { box: await box(page, alerts) });
    await wait(page, 2500);
    const firstRow = alerts.locator("tbody tr, li").first();
    if (await firstRow.count()) {
      await clickOn(page, firstRow);
      await wait(page, 900);
      rec.mark("alert-open", { box: await box(page, "[role=dialog]") });
      await wait(page, 4500);
      await page.keyboard.press("Escape");
      await wait(page, 800);
    }
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    await wait(page, 1200);
    rec.mark("meter", { box: await box(page, "[data-tour=live-meter]") });
    await wait(page, 2500);
    for (let i = 0; i < 3; i++) {
      const rm = page.locator("[data-tour=live-remove]").first();
      if (!(await rm.count()) || !(await rm.isVisible().catch(() => false))) break;
      await clickOn(page, rm, { ms: 500 });
      await wait(page, 1200);
    }
    rec.mark("removed");
    await wait(page, 1500);
    await save("live", rec);
    await page.close();
  },

  async billing(context) {
    const page = await open(context, ACC.studio, "/billing");
    const rec = await startRecording(page, "billing");
    await wait(page, 1500);
    rec.mark("top", { invoice: await box(page, "[data-tour=billing-invoice]"), credits: await box(page, "[data-tour=billing-credits]") });
    await moveTo(page, 700, 420, 900);
    await wait(page, 2500);
    await page.mouse.wheel(0, 420);
    await wait(page, 1500);
    rec.mark("scrolled", { invoice: await box(page, "[data-tour=billing-invoice]"), credits: await box(page, "[data-tour=billing-credits]"), clock: await box(page, "[data-tour=billing-clock]"), objects: await box(page, "[data-tour=billing-objects]") });
    await wait(page, 2500);
    const clock = page.locator("[data-tour=billing-clock]");
    await clock.scrollIntoViewIfNeeded();
    await wait(page, 700);
    const ff = clock.getByRole("button", { name: /Fast-forward/ }).first();
    rec.mark("ff", { box: await box(page, ff), clock: await box(page, clock) });
    await clickOn(page, ff);
    await wait(page, 800);
    // A confirm step, if there is one.
    const confirm = page.getByRole("button", { name: /Fast-forward/ }).last();
    if ((await page.locator("[role=dialog]").count()) && (await confirm.isVisible().catch(() => false))) {
      await clickOn(page, confirm);
    }
    rec.mark("ff-running");
    const t0 = Date.now();
    while (Date.now() - t0 < 300000) {
      const txt = await page.evaluate(() => document.body.innerText);
      if (/is invoiced|Invoice finalized|finalized|Paid/i.test(txt) && Date.now() - t0 > 5000 && !/Advancing the clock/i.test(txt)) break;
      await wait(page, 1000);
    }
    await wait(page, 2000);
    const dlg = page.locator("[role=dialog]").last();
    rec.mark("ff-done", { dialog: await box(page, dlg) });
    await wait(page, 3500);
    // Open the finalized invoice: one line per meter, credit applied first.
    const view = dlg.getByRole("link", { name: /View invoice/ }).or(dlg.getByRole("button", { name: /View invoice/ })).first();
    if (await view.isVisible().catch(() => false)) {
      rec.mark("view", { box: await box(page, view) });
      await clickOn(page, view);
      await page.waitForURL(/\/billing\/invoices\//, { timeout: 30000 }).catch(() => {});
      await page.waitForLoadState("networkidle").catch(() => {});
      await wait(page, 1800);
      rec.mark("invoice", { main: await box(page, "main") });
      await moveTo(page, 760, 470, 900);
      await wait(page, 2500);
      await page.mouse.wheel(0, 300);
      await wait(page, 2200);
      rec.mark("invoice-lines", { main: await box(page, "main") });
      await wait(page, 2500);
    }
    rec.mark("end");
    await save("billing", rec);
    await page.close();
  },
};

const want = process.argv.slice(2);
const { browser, context } = await launch();
try {
  for (const name of want) {
    console.log(`\n== ${name}`);
    await SCENES[name](context);
  }
} finally {
  await browser.close();
}
