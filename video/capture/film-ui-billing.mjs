import { CONSOLE, clickOn, encode, launch, startRecording } from "./lib.mjs";

const clip = "film-ui-billing";
const { browser, context } = await launch();
try {
  const page = await context.newPage();
  await page.goto(CONSOLE + "/demo/start?tour=0&company=apex");
  await page.getByRole("heading", {name:"Apex Components",exact:true}).waitFor();
  await page.locator('aside nav a[href="/billing"]').click();
  await page.getByRole("heading", {name:"Upcoming invoice"}).waitFor();
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  const recording = await startRecording(page,clip);
  const hold = (ms) => page.waitForTimeout(ms);
  const tab = name => page.getByRole("tab",{name,exact:true});
  const button = name => page.getByRole("button",{name,exact:true});
  async function click(target,label,readTime) {
    await clickOn(page,target,{ms:410,pause:100});
    recording.mark(label);
    await hold(readTime);
  }
  await hold(1300);
  await click(tab("Usage ledger"),"usage ledger",1200);
  await click(button("Answers"),"answer-meter filter",1800);
  await click(button("Retrievals"),"retrieval-meter filter",1600);
  const row = page.locator("tbody tr").filter({hasText:"cup was beside the drawings"}).first().locator("td").first();
  await click(row,"workshop retrieval event timeline",3800);
  await click(button("Close"),"return to ledger",500);
  await click(tab("Events"),"Stripe event list",1400);
  const event = page.locator("tbody tr").first();
  if (await event.count()) {
    await click(event.locator("td").first(),"webhook detail",1800);
    await click(button("Close"),"close webhook detail",400);
  }
  await click(tab("Overview"),"invoice overview and credit balance",2500);
  await click(button("Top up"),"open credit-pack choices",2000);
  await page.keyboard.press("Escape");
  await hold(350);
  await page.getByText("Amount due",{exact:true}).first().evaluate(e=>e.scrollIntoView({behavior:"smooth",block:"center"}));
  recording.mark("invoice subtotal, applied credits and amount due");
  await hold(2900);
  await recording.stop();
} finally {
  await browser.close();
}
await encode(clip);
