import { clickOn, encode, launch, moveTo, startRecording } from "./lib.mjs";

const api = process.env.ARCHIVE_API || "http://127.0.0.1:18893";
const consoleUrl = process.env.CONSOLE_URL || "http://localhost:3100";
const account = "acct_01M9GMJ2H5V6N8AR88F3TJJPAX";
const phoneReview = "vid_01M9GMJM793ZQ971ZB5YNFZJ6Y";
const question = "someone holding a phone";
const headers = { "Content-Type": "application/json" };
if (!["localhost", "127.0.0.1"].includes(new URL(api).hostname)) throw Error("Expected local archive API");
const session = await (await fetch(api+"/v1/console/session", {method:"POST", headers, body: JSON.stringify({account_id: account})})).json();
if (!session.token) throw Error("Could not open archive session");
const {browser,context} = await launch();
const page = await context.newPage();
const hold = t => page.waitForTimeout(t);
const completed = [];
async function record(name, action) {
  const film = await startRecording(page,name);
  await action(film);
  await film.stop();
  completed.push(name);
}
async function center(el) {
  await el.evaluate(e=>e.scrollIntoView({block:"center",behavior:"smooth"}));
  await hold(650);
}
try {
  await page.setViewportSize({width:1280,height:720});
  await context.addInitScript(session=>{
    for(const s of [localStorage,sessionStorage])s.setItem("momentsearch:session",JSON.stringify(session));
  },session);
  await context.routeWebSocket(/:8000|\/ws\//, ws=>ws.close());
  await context.route("**/*",async route=>{
    const u=new URL(route.request().url());
    if(u.port==="8000" || (u.port==="3100" && u.pathname.startsWith("/api/"))) {
      const suffix=u.port==="8000"?u.pathname:u.pathname.slice(4);
      const response=await route.fetch({url:api+suffix+u.search,timeout:90000});
      return route.fulfill({response});
    }
    if(u.hostname==="localhost"||u.hostname==="127.0.0.1")return route.continue();
    return route.abort();
  });
  await page.goto(consoleUrl+"/live",{waitUntil:"domcontentloaded"});
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  const alert=page.locator('[data-tour="live-alerts"] li button').filter({hasText:"Phone use"}).filter({hasText:"Camera 1"}).filter({hasText:/searchable/i}).first();
  await alert.waitFor({timeout:12000}); await center(alert);
  console.log("Historical alert",await alert.innerText());
  await clickOn(page,alert,{ms:350,pause:100});
  const modal=page.getByRole("dialog"); const related=modal.getByRole("link",{name:"Find moments like this"});
  await related.waitFor(); await modal.locator("video").waitFor({timeout:10000});
  const original=await modal.getByRole("link",{name:"Open in Library"}).getAttribute("href");
  const qs=new URL(await related.getAttribute("href"),consoleUrl);
  if(qs.searchParams.get("q")!==question)throw Error("Unexpected rule query");
  console.log("Call to action from",original,"to",qs.pathname,qs.search);
  await related.scrollIntoViewIfNeeded();
  const first=page.getByRole("button",{name:"Play moment 1",exact:true});
  await record("film-jury-alertarchive-search",async film=>{
    film.mark("Historical camera alert and Find moments like this");
    await hold(1700); await clickOn(page,related,{ms:650,pause:130});
    film.mark("Find moments like this submitted natural-language query across library");
    await first.waitFor({timeout:40000});
    const cards=page.locator(".card-land");await center(cards.first());await hold(250);
    film.mark("Five result cards and source time ranges");
    console.log("Actual cards",(await cards.allInnerTexts()).map(x=>x.slice(0,180)));
    if(await cards.count()!==5||!(await cards.first().innerText()).includes("Xiaomi 18 Fold"))throw Error("Expected ranked media results");
    const box=await first.boundingBox();await moveTo(page,box.x+box.width*.58,box.y+box.height*.46,500);
    await hold(3000);
  });
  await record("film-jury-alertarchive-play",async film=>{
    await hold(600); await clickOn(page,first,{ms:450,pause:90});
    const player=page.locator("main video").first();await player.waitFor({timeout:6000});
    await page.waitForFunction(id=>[...document.querySelectorAll("main video")].some(v=>v.currentSrc.includes(id)&&v.readyState>=2&&!v.paused),phoneReview,{timeout:6000});
    film.mark("Archive result plays at 0:16, source range 0:16–0:24");
    await center(player); const playback=await player.evaluate(v=>({source:new URL(v.currentSrc).pathname,time:v.currentTime})); console.log("Playback",playback);
    const link=page.getByRole("link",{name:/Xiaomi 18 Fold/}).last();
    if(!(await link.getAttribute("href")).endsWith(phoneReview))throw Error("Wrong original");
    await hold(7200); film.mark("Eight-second sourced interval finishes");
    await hold(2600);
  });
} catch(e) {
  console.error((await page.locator("main").innerText({timeout:1000}).catch(()=>"")).slice(0,1500));throw e;
} finally {await browser.close();}
await Promise.all(completed.map(name=>encode(name)));
