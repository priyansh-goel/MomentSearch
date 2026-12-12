import { CONSOLE, clickOn, encode, launch, startRecording } from "./lib.mjs";

const { browser, context } = await launch();
try {
  const page=await context.newPage();
  await page.goto(CONSOLE+"/demo/start?tour=0&company=titan");
  await page.getByRole("heading",{name:"Titan Capital",exact:true}).waitFor();
  await page.goto(CONSOLE+"/library?view=documents");
  const library=page.getByTestId("library-documents");
  const record=library.getByRole("link",{name:/FIGS/}).first();
  await record.scrollIntoViewIfNeeded();
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  console.log("record",await record.innerText());
  const capture=await startRecording(page,"film-deck");
  await page.waitForTimeout(2100);
  await clickOn(page,record,{ms:550,pause:90});
  const inspector=page.getByTestId("evidence-inspector");
  await inspector.locator("img").first().evaluate(img=>img.decode());
  console.log("inspector",await inspector.innerText());
  await page.waitForTimeout(6100);
  await capture.stop();
} finally {
  await browser.close();
}
await encode("film-deck");
