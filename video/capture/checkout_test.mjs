import { launch, API, CONSOLE } from "./lib.mjs";
import fs from "node:fs";
const acc = JSON.parse(fs.readFileSync(new URL("./accounts.json", import.meta.url), "utf8"));
const s = await (await fetch(`${API}/v1/console/session`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account_id: acc.studio }) })).json();
const r = await fetch(`${API}/v1/topups`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${s.token}`, origin: CONSOLE }, body: JSON.stringify({ pack_usd: 10, return_path: "/library" }) });
const { checkout_url } = await r.json();
console.log("checkout host", new URL(checkout_url).host);
const { browser, context } = await launch();
const page = await context.newPage();
await page.goto(checkout_url);
const t0 = Date.now();
for (let i = 0; i < 8; i++) {
  const n = await page.locator("input").count();
  if (i % 5 === 0) console.log(((Date.now() - t0) / 1000).toFixed(1), "inputs", n);
  if (n > 3) break;
  await page.waitForTimeout(1000);
}
await page.waitForTimeout(2000);
console.log("frames", page.frames().map((f) => f.url().slice(0, 80)));
const dump = () => page.evaluate(() => [...document.querySelectorAll("input,select,button[type=submit]")].map((e) => ({ tag: e.tagName, id: e.id, name: e.name, ph: e.placeholder, ac: e.autocomplete, vis: !!(e.offsetWidth || e.offsetHeight) })).filter((x) => x.vis));
await page.waitForTimeout(3000);
for (const f of page.frames()) {
  const ins = await f.evaluate(() => [...document.querySelectorAll("input,select,button")].filter((e) => e.offsetWidth || e.offsetHeight).map((e) => `${e.tagName}#${e.id}[name=${e.name}][ph=${e.placeholder || ""}][ac=${e.autocomplete || ""}]${e.tagName === "BUTTON" ? e.innerText.slice(0, 20) : ""}`)).catch(() => []);
  if (ins.length) console.log(f.url().slice(0, 70), "\n   ", ins.join("\n    "));
}

await page.screenshot({ path: "capture/raw/checkout_test.png" });
await browser.close();
