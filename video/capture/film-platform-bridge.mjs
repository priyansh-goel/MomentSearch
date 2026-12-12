import fs from "node:fs";
import path from "node:path";
import {launch, OUT, RAW, moveTo, startRecording, encode} from "./lib.mjs";

const api = process.env.ARCHIVE_API ?? "http://127.0.0.1:18893";
const consoleUrl = process.env.CONSOLE_URL ?? "http://localhost:3100";
const account = "acct_01M9GMJ2H5V6N8AR88F3TJJPAX";
const [sessionId, incidentId, take] = process.argv.slice(2);
const receiptTake = process.env.BRIDGE_RECEIPT_TAKE;
if (receiptTake && (!/^film-platform-bridge-[a-z-]+$/.test(receiptTake) || fs.existsSync(path.join(OUT, receiptTake + ".mp4")))) throw Error("Choose a fresh receipt take name.");
if (!sessionId || !incidentId || !/^film-platform-bridge-[a-z-]+$/.test(take ?? "")) {
  throw Error("Pass the camera session ID, exact incident ID, and a new film-platform-bridge-* take name.");
}
if (fs.existsSync(path.join(OUT, take + ".mp4"))) throw Error("Choose a new take name to preserve the existing recording.");
if (!["localhost", "127.0.0.1"].includes(new URL(api).hostname)) throw Error("Expected a local workspace.");
const sessionRes = await fetch(api + "/v1/console/session", {method: "POST", headers: {"Content-Type":"application/json"}, body:JSON.stringify({account_id:account})});
if (!sessionRes.ok) throw Error("Private sign in failed.");
const session = await sessionRes.json();
const camera = await (await fetch(api + "/v1/live/sessions/" + sessionId, {headers:{Authorization:"Bearer " + session.token}})).json();
const incident = camera.incidents.find(i => i.id === incidentId);
if (!incident?.video_id || incident.rule !== "phone") throw Error("Expected a saved and playable phone alert.");
const {browser,context} = await launch();
const page = await context.newPage();
const pause = ms => page.waitForTimeout(ms);
const target = "vid_01M9GMJM793ZQ971ZB5YNFZJ6Y";
async function center(locator, smooth = true) {
  await locator.evaluate((el, animated) => el.scrollIntoView({block:"center",behavior:animated ? "smooth" : "instant"}), smooth);
  await pause(smooth ? 600 : 150);
}
async function pointAndClick(locator) {
  await locator.scrollIntoViewIfNeeded();
  const b = await locator.boundingBox();
  await moveTo(page, b.x + b.width*.55, b.y + b.height*.50, 480);
  await pause(140);
  await locator.click();
}
try {
  // The full native interface is routed to the isolated workspace; assets and responses are unmodified.
  await context.addInitScript(s => {
    for (const storage of [sessionStorage,localStorage]) storage.setItem("momentsearch:session",JSON.stringify(s));
  }, session);
  await context.routeWebSocket(/:8000|\/ws\//, socket => socket.close());
  await context.route("**/*", async route => {
    const u = new URL(route.request().url());
    if (u.port === "8000" || (u.port === "3100" && u.pathname.startsWith("/api/"))) {
      const pathname = u.port === "8000" ? u.pathname : u.pathname.slice(4);
      const response = await route.fetch({url:api + pathname + u.search,timeout:90000});
      return route.fulfill({response});
    }
    if (["localhost","127.0.0.1"].includes(u.hostname)) return route.continue();
    return route.abort();
  });
  await page.goto(consoleUrl + "/live", {waitUntil:"domcontentloaded"});
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  const clock = await page.evaluate(s => new Date(s*1000).toLocaleTimeString("en-US", {hour:"numeric",minute:"2-digit",second:"2-digit",hour12:true}),incident.started_at);
  const log = page.locator('[data-tour="live-alerts"]');
  await log.locator("li button").first().waitFor({timeout:16000});
  const row = log.locator("li button").filter({hasText:"Phone use"}).filter({hasText:clock}).first();
  const more = log.getByRole("button",{name:"Show more"});
  while (!(await row.count()) && await more.count()) await more.click();
  await row.waitFor({timeout:4000});
  await center(row,false);
  await pause(550);
  const rec = await startRecording(page,take);
  const holdUntil = t => pause(Math.max(0,1000*(t-rec.elapsed())));
  rec.mark("Camera 1 phone alert in Review Studio incident log",{clock});
  await pause(1700);
  await pointAndClick(row);
  const dialog = page.getByRole("dialog");
  await dialog.getByTitle("Copy " + incidentId,{exact:true}).waitFor({timeout:5000});
  const video = dialog.locator("video");
  await video.waitFor();
  await video.evaluate(v => v.readyState >= 2 ? true : new Promise(r=>v.addEventListener("loadeddata",r,{once:true})));
  const related = dialog.getByRole("link",{name:"Find moments like this",exact:true});
  const original = await dialog.getByRole("link",{name:"Open in Library"}).getAttribute("href");
  if (!original.endsWith(incident.video_id)) throw Error("Wrong camera source opened.");
  const queryURL = new URL(await related.getAttribute("href"),consoleUrl);
  if(queryURL.searchParams.get("q") !== "someone holding a phone") throw Error("Unexpected prefilled library query.");
  rec.mark("Verified exact incident and playing camera recording",{cameraVideo:incident.video_id});
  await holdUntil(10.25);
  await pointAndClick(related);
  rec.mark("Native Find moments like this opens library-wide search");
  const first = page.getByRole("button",{name:"Play moment 1",exact:true});
  await first.waitFor({timeout:70000});
  const cards = page.locator(".card-land");
  const titles = await cards.allInnerTexts();
  console.log("Five archive cards",JSON.stringify(titles.map(t=>t.split("\n").slice(0,3))));
  if(titles.length !== 5) throw Error("Unexpected search result count.");
  const match = titles.findIndex(t=>t.includes("Xiaomi 18 Fold: How Does This Happen?") && t.includes("0:16–0:24"));
  if(match < 0) throw Error("Expected source interval is absent.");
  await center(cards.first());
  rec.mark("Five genuine archive results with source titles and timestamp ranges");
  await holdUntil(22.65);
  await pointAndClick(page.getByRole("button",{name:"Play moment " + (match+1),exact:true}));
  await page.waitForFunction(id => [...document.querySelectorAll("main video")].some(v => v.currentSrc.includes(id) && v.readyState>=2 && !v.paused), target, {timeout:9000});
  const player=page.locator("main video").first();
  rec.mark("Xiaomi archive source opens at the matched second");
  await center(player);
  const position=await player.evaluate(v=>v.currentTime);
  if(position<16 || position>18.5) throw Error("Selected match did not play at 0:16.");
  const link=page.getByRole("link",{name:/Xiaomi 18 Fold/}).last();
  if(!(await link.getAttribute("href")).endsWith(target))throw Error("The linked media ID differs.");
  await pause(6700);
  rec.mark("Original source completes its eight-second interval");
  await holdUntil(31.45);
  await rec.stop();
  if (receiptTake) {
    const receipt=page.locator('[data-tour="ask-receipt"]').last();
    const toggle=receipt.getByRole("button",{name:/Receipt/});
    await toggle.waitFor();
    await center(toggle);
    const receiptFilm=await startRecording(page,receiptTake);
    receiptFilm.mark("Archive search receipt before opening");
    await pause(1400);
    await pointAndClick(toggle);
    await receipt.getByText("Retrieval",{exact:true}).waitFor();
    await center(receipt);
    receiptFilm.mark("Itemized native receipt: Retrieval, 1 unit, $0.002");
    const receiptText=await receipt.innerText();
    if (!receiptText.includes("$0.002") || !receiptText.includes("Retrieval")) throw Error("Expected the exact retrieval price.");
    const box=await receipt.boundingBox();
    await page.screenshot({path:path.join(RAW,receiptTake,"receipt.png")});
    fs.writeFileSync(path.join(RAW,receiptTake,"region.json"),JSON.stringify({viewport:page.viewportSize(),receiptBox:box,receiptText},null,2));
    console.log("RECEIPT",JSON.stringify({box,receiptText}));
    await pause(5300);
    await receiptFilm.stop();
  }
  const result={account,sessionId,incidentId,cameraVideo:incident.video_id,clock,cardTitles:titles.map(t=>t.split("\n").slice(0,3)),archiveVideo:target,checkedPlaybackTime:position};
  console.log("VERIFIED",JSON.stringify(result));
  fs.writeFileSync(path.join(RAW,take,"verified.json"),JSON.stringify(result,null,2));
} catch(err) {
  console.error((await page.locator("main").innerText({timeout:1000}).catch(()=>"")).slice(0,700));
  throw err;
} finally {
  await browser.close();
}
await Promise.all([take,...(receiptTake?[receiptTake]:[])].map(name=>encode(name)));
