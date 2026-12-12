import { CONSOLE, clickOn, encode, launch, startRecording } from "./lib.mjs";

const { browser, context } = await launch();
const take = "film-live-meter-rollover";
let session;
let page;
try {
  page = await context.newPage();
  await page.goto(CONSOLE+"/demo/start?tour=0&company=apex");
  await page.getByRole("heading",{name:"Apex Components",exact:true}).waitFor();
  await page.goto(CONSOLE+"/live");
  const started = page.waitForResponse(r=>r.url().endsWith("/v1/live/sample") && r.request().method()==="POST");
  await page.locator('[data-tour="live-add-sample"]').click();
  const res = await started;
  if (!res.ok()) throw Error("Sample start returned "+res.status());
  session = {id:(await res.json()).id,url:res.url()};
  const meter=page.locator('[data-tour="live-meter"]');
  await meter.waitFor();
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  await meter.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  await meter.getByText(/^00:5[4-7]$/).first().waitFor({timeout:110000});
  const rec=await startRecording(page,take);
  rec.mark("approaching first full minute");
  await meter.getByText(/^1 of 1 row$/).first().waitFor({timeout:30000});
  rec.mark("full minute reported to Stripe");
  console.log("METER",await meter.innerText());
  await page.waitForTimeout(2500);
  await clickOn(page,meter.getByRole("link",{name:"See the ledger"}),{ms:600,pause:150});
  const row=page.locator("tbody tr").filter({hasText:"Camera 1: minute 1"}).first();
  await row.waitFor();
  console.log("ROW",await row.innerText());
  rec.mark("filtered live-minute ledger");
  await page.waitForTimeout(1100);
  await clickOn(page,row.locator("td").first(),{ms:480,pause:180});
  rec.mark("open matching minute row");
  await page.waitForTimeout(3700);
  console.log("EVIDENCE",await page.getByText("Written to the ledger",{exact:true}).locator("../../../../..").innerText());
  await rec.stop();
} finally {
  if(session) await page.evaluate(async ({id,url})=>{
    const {token}=JSON.parse(sessionStorage.getItem("momentsearch:session"));
    const stopped = await fetch(url.replace(/sample$/,"sessions/"+id+"/stop"),{method:"POST",headers:{Authorization:"Bearer "+token}});
    if(!stopped.ok)throw Error("Sample stop returned "+stopped.status);
  },session);
  await browser.close();
}
await encode(take);
