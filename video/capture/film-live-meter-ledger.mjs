import { CONSOLE, clickOn, encode, launch, startRecording } from "./lib.mjs";

const { browser, context } = await launch();
const name = "film-live-meter-ledger";
try {
  const page = await context.newPage();
  await page.goto(CONSOLE + "/demo/start?tour=0&company=apex");
  await page.getByRole("heading",{name:"Apex Components",exact:true}).waitFor();
  await page.goto(CONSOLE+"/billing/ledger");
  await page.locator("tbody tr").first().waitFor();
  await page.addStyleTag({content:"nextjs-portal {display:none!important}"});
  const recording = await startRecording(page,name);
  const pause = ms => page.waitForTimeout(ms);
  async function select(locator,label,readTime){
    await clickOn(page,locator,{ms:480,pause:120});
    recording.mark(label);
    await pause(readTime);
  }
  await pause(700);
  await select(page.getByRole("button",{name:"Live",exact:true}),"live meter filter",1600);
  const minute = page.locator("tbody tr").filter({hasText:"Camera 3: minute 52"}).first();
  console.log("MINUTE",await minute.innerText());
  await select(minute.locator("td").first(),"camera 3 one full minute",3800);
  console.log("DETAILS",await page.getByText("Written to the ledger",{exact:true}).locator("../../../../..").innerText());
  await select(page.getByRole("button",{name:"Close",exact:true}),"back to rows",450);
  const fraction=page.locator("tbody tr").filter({hasText:"last 0.5 min"}).first();
  console.log("FINAL",await fraction.innerText());
  await select(fraction.locator("td").first(),"camera 1 fractional final minute",2600);
  await select(page.getByRole("button",{name:"Close",exact:true}),"return to rows",350);
  await select(page.getByRole("tab",{name:"Overview",exact:true}),"invoice overview",1100);
  const invoice=page.locator('[data-tour="billing-invoice"]');
  await invoice.getByText("Live",{exact:true}).evaluate(el=>el.scrollIntoView({behavior:"smooth",block:"center"}));
  recording.mark("invoice live line and credit applied");
  await pause(2600);
  console.log("INVOICE",await invoice.innerText());
  await recording.stop();
} finally {await browser.close();}
await encode(name);
