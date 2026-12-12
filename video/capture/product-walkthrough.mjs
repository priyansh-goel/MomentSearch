import fs from "node:fs";
import {CONSOLE, clickOn, encode, launch, signIn, startRecording} from "./lib.mjs";

const {browser, context} = await launch();
const clips = [];
const page = await context.newPage();
const hold = ms => page.waitForTimeout(ms);
try {
  await signIn(page, "acct_01M9G433CSGAEH6BZYXNDR9BS2");
  await page.goto(CONSOLE + "/library");
  await page.locator('[data-tour="library-list"] tbody tr').first().waitFor();
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  const row = page.locator("tbody tr").filter({hasText:"Fosi C3 Gamer Sound Card"}).first();
  await row.scrollIntoViewIfNeeded();
  const open = await startRecording(page,"film-ui-library-open");
  await hold(1400);
  await clickOn(page,row.locator("td").first(),{ms:660,pause:180});
  const field = page.getByPlaceholder("Find words in this video");
  await field.waitFor();
  await hold(2200);
  await field.evaluate(el=>el.scrollIntoView({block:"center",behavior:"smooth"}));
  await hold(1600);
  await open.stop();
  clips.push("film-ui-library-open");

  const speech = await startRecording(page,"film-ui-speech");
  await clickOn(page,field,{ms:450,pause:100});
  await field.pressSequentially("voice filters",{delay:90});
  const hit=page.locator('li[data-start="272"] button');
  await hit.waitFor();
  await hold(1100);
  await clickOn(page,hit,{ms:450,pause:100});
  await page.waitForFunction(()=>[...document.querySelectorAll("video")].some(v=>v.currentTime>=272 && !v.paused));
  let clock=await page.locator('video').first().evaluate(v=>v.currentTime);
  fs.writeFileSync("/tmp/ms-product-speech-time.json", JSON.stringify({quote:speech.elapsed()+275.7-clock}));
  await hold(8200);
  await speech.stop();
  clips.push("film-ui-speech");
} finally {
  await browser.close();
  for (const clip of clips) await encode(clip);
}
