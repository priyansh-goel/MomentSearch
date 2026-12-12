// Records the live MomentSearch console with Chrome's screencast (sharp 2x frames), then turns the
// frames into a constant-frame-rate MP4 for Remotion. A fake cursor is drawn into the page so clicks read on video.
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const CONSOLE = process.env.CONSOLE_URL || "http://localhost:3100";
export const API = process.env.API_URL || "http://localhost:8000";
export const VIEW = { width: 1440, height: 810 };
export const SCALE = 2;
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
export const RAW = path.join(ROOT, "capture", "raw");
export const OUT = path.join(ROOT, "public", "clips");

const CURSOR_JS = `
(() => {
  if (window.__msCursor) return; window.__msCursor = true;
  const add = () => {
    if (!document.body) return requestAnimationFrame(add);
    const c = document.createElement('div');
    c.id = '__ms_cursor';
    c.style.cssText = 'position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;transform:translate(-100px,-100px);transition:none';
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2.5 L4 19.5 L8.6 15.3 L11.6 22 L14.4 20.8 L11.5 14.2 L17.8 14.2 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.body.appendChild(c);
    const ring = document.createElement('div');
    ring.style.cssText = 'position:fixed;left:0;top:0;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;z-index:2147483646;pointer-events:none;background:rgba(85,70,255,.28);border:2px solid rgba(85,70,255,.75);opacity:0;transform:scale(.3)';
    document.body.appendChild(ring);
    let x = -100, y = -100;
    const p = window.__msPos; if (p) { x = p[0]; y = p[1]; c.style.transform = 'translate(' + (x - 4) + 'px,' + (y - 2) + 'px)'; }
    addEventListener('mousemove', e => { x = e.clientX; y = e.clientY; window.__msPos = [x, y]; c.style.transform = 'translate(' + (x - 4) + 'px,' + (y - 2) + 'px)'; }, true);
    addEventListener('mousedown', () => {
      ring.style.left = x + 'px'; ring.style.top = y + 'px';
      ring.animate([{ opacity: 1, transform: 'scale(.3)' }, { opacity: 0, transform: 'scale(1.4)' }], { duration: 520, easing: 'ease-out' });
    }, true);
  };
  add();
})();`;

export async function launch() {
  const browser = await chromium.launch({
    executablePath: CHROME,
    // HEADED=1 opens a real window (Stripe Checkout can stall in headless Chrome).
    headless: process.env.HEADED !== "1",
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--hide-scrollbars",
      "--force-color-profile=srgb",
      "--font-render-hinting=none",
      "--disable-blink-features=AutomationControlled",
      ...(process.env.HEADED === "1" ? [`--window-size=${VIEW.width},${VIEW.height + 90}`] : []),
    ],
    ignoreDefaultArgs: ["--enable-automation"],
  });
  const userAgent = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version()} Safari/537.36`;
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: SCALE, colorScheme: "light", locale: "en-US", userAgent });
  await context.addInitScript(CURSOR_JS);
  return { browser, context };
}

/** Sign the page into an account (console session in localStorage), the same way the account switcher does. */
export async function signIn(page, accountId) {
  const res = await fetch(`${API}/v1/console/session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ account_id: accountId }),
  });
  if (!res.ok) throw new Error(`session ${res.status} ${await res.text()}`);
  const s = await res.json();
  await page.goto(`${CONSOLE}/favicon.ico`);
  await page.evaluate((v) => localStorage.setItem("momentsearch:session", JSON.stringify(v)), { token: s.token, account_id: s.account_id });
  return s;
}

/** Start the screencast. Returns stop(), which writes the frames and an index of their timestamps. */
export async function startRecording(page, name) {
  const dir = path.join(RAW, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  const marks = [];
  let n = 0;
  const t0 = Date.now() / 1000;
  cdp.on("Page.screencastFrame", async (f) => {
    const file = path.join(dir, `f${String(n++).padStart(6, "0")}.jpg`);
    fs.writeFileSync(file, Buffer.from(f.data, "base64"));
    frames.push({ file, t: f.metadata.timestamp ?? Date.now() / 1000 });
    try {
      await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId });
    } catch {}
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: VIEW.width * SCALE, maxHeight: VIEW.height * SCALE, everyNthFrame: 1 });
  // Nudge a repaint so the first frame lands right away.
  await page.evaluate(() => document.body && (document.body.style.outline = "0px solid transparent")).catch(() => {});
  return {
    mark(label, extra = {}) {
      const t = Date.now() / 1000 - t0;
      marks.push({ label, t, ...extra });
      console.log(`  [${t.toFixed(2)}s] ${label}${extra.box ? " " + JSON.stringify(extra.box) : ""}`);
    },
    elapsed() {
      return Date.now() / 1000 - t0;
    },
    async stop() {
      // Hold the last frame a moment so the clip doesn't end on a cut.
      await page.waitForTimeout(300);
      await cdp.send("Page.stopScreencast").catch(() => {});
      await new Promise((r) => setTimeout(r, 400));
      const end = Date.now() / 1000;
      fs.writeFileSync(path.join(dir, "frames.json"), JSON.stringify({ t0, end, frames, marks }, null, 1));
      return { dir, frames, marks, t0, end };
    },
  };
}

/** Frames (variable rate) → 30 fps H.264 MP4 at 2880x1620, keeping real timing. */
export async function encode(name, { fps = 30 } = {}) {
  const dir = path.join(RAW, name);
  const { t0, end, frames } = JSON.parse(fs.readFileSync(path.join(dir, "frames.json"), "utf8"));
  if (!frames.length) throw new Error(`no frames for ${name}`);
  fs.mkdirSync(OUT, { recursive: true });
  const list = [];
  const start = Math.min(t0, frames[0].t);
  // Pad the start with the first frame so time 0 lines up with the recording start.
  for (let i = 0; i < frames.length; i++) {
    const cur = frames[i];
    const next = i + 1 < frames.length ? frames[i + 1].t : end;
    let dur = next - cur.t;
    if (i === 0) dur += cur.t - start;
    list.push(`file '${cur.file}'\nduration ${Math.max(dur, 0.001).toFixed(4)}`);
  }
  list.push(`file '${frames[frames.length - 1].file}'`);
  const listFile = path.join(dir, "list.txt");
  fs.writeFileSync(listFile, list.join("\n"));
  const out = path.join(OUT, `${name}.mp4`);
  await run("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listFile, "-t", (end - start).toFixed(3), "-vf", `fps=${fps},scale=${VIEW.width * SCALE}:${VIEW.height * SCALE}:flags=lanczos,format=yuv420p`, "-c:v", "libx264", "-preset", "slow", "-crf", "14", "-movflags", "+faststart", out]);
  console.log(`  wrote ${out} (${(end - start).toFixed(1)}s, ${frames.length} frames)`);
  return out;
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: "inherit" });
    p.on("exit", (c) => (c === 0 ? resolve() : reject(new Error(`${cmd} exited ${c}`))));
  });
}

/** Human-ish cursor move: eased path with many small steps. */
export async function moveTo(page, x, y, ms = 700) {
  const from = (await page.evaluate(() => window.__msPos)) || [VIEW.width * 0.6, VIEW.height * 0.6];
  const steps = Math.max(8, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    await page.mouse.move(from[0] + (x - from[0]) * e, from[1] + (y - from[1]) * e);
    await page.waitForTimeout(ms / steps);
  }
}

export async function centerOf(page, locator) {
  const el = typeof locator === "string" ? page.locator(locator).first() : locator;
  await el.waitFor({ state: "visible", timeout: 30000 });
  await el.scrollIntoViewIfNeeded().catch(() => {});
  const b = await el.boundingBox();
  return [b.x + b.width / 2, b.y + b.height / 2];
}

export async function clickOn(page, locator, { ms = 700, pause = 250 } = {}) {
  const [x, y] = await centerOf(page, locator);
  await moveTo(page, x, y, ms);
  await page.waitForTimeout(pause);
  await page.mouse.down();
  await page.waitForTimeout(70);
  await page.mouse.up();
}

export async function typeSlow(page, text, delay = 45) {
  for (const ch of text) {
    await page.keyboard.type(ch);
    await page.waitForTimeout(delay + Math.random() * 30);
  }
}

/** [x, y, w, h] of an element in viewport CSS px, or null. */
export async function box(page, locator) {
  const el = typeof locator === "string" ? page.locator(locator).first() : locator;
  const b = await el.boundingBox().catch(() => null);
  return b ? [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] : null;
}
