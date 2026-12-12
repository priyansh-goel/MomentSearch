import {CONSOLE, clickOn, moveTo, startRecording, encode, launch} from "./lib.mjs";
const {browser,context}=await launch();
const name="film-ui-receipt";
try {
  const page=await context.newPage();
  await page.goto(CONSOLE+"/demo/start?tour=0&company=apex");
  await page.getByRole("heading",{name:"Apex Components",exact:true}).waitFor();
  await page.goto(CONSOLE+"/ask?history=ans_01M9JHVN5E9VANJBQ36C8W0FDQ");
  const receipt=page.locator('[data-tour="ask-receipt"]');
  const toggle=receipt.getByRole("button",{name:/Receipt/});
  await toggle.waitFor();
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  const rec=await startRecording(page,name);
  const hold=ms=>page.waitForTimeout(ms);
  await hold(1500);
  await toggle.evaluate(e=>e.scrollIntoView({block:"center",behavior:"smooth"}));
  await hold(1300);
  await clickOn(page,toggle);
  await receipt.evaluate(e=>e.scrollIntoView({block:"center",behavior:"smooth"}));await hold(700);
  for(const label of ["Retrieval","Answer"]) {
    const box=await receipt.getByText(label,{exact:true}).first().boundingBox();
    if(box)await moveTo(page,box.x+box.width+12,box.y+box.height/2,550);
    await hold(1900);
  }
  await clickOn(page,receipt.getByRole("link",{name:"View in ledger"}));
  await hold(2100);
  await rec.stop();
} finally {await browser.close();}
await encode(name);
