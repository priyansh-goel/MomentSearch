import { CONSOLE, clickOn, encode, launch, startRecording } from "./lib.mjs";

const { browser, context } = await launch();
try {
  const page=await context.newPage();
  await page.goto(CONSOLE+"/demo/start?tour=0&company=titan");
  await page.getByRole("heading",{name:"Titan Capital",exact:true}).waitFor();
  await page.goto(CONSOLE+"/ask?history=ans_01M9JGSC3M6W531PHYKNC81CVY");
  const finding=page.getByTestId("corpus-finding").filter({hasText:"Manpacks"}).first();
  const record=finding.getByTestId("corpus-citation").first();
  await record.scrollIntoViewIfNeeded();
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  console.log("record",await record.innerText());
  const capture=await startRecording(page,"film-doc");
  await page.waitForTimeout(2100);
  await clickOn(page,record,{ms:550,pause:90});
  const inspector=page.getByTestId("evidence-inspector");
  await inspector.locator("img").first().evaluate(img=>img.decode());
  if(await inspector.getAttribute("data-at")!=="4")throw Error("Expected deck page 4");
  console.log("inspector",await inspector.innerText());
  await inspector.locator("img").first().evaluate(img=>img.scrollIntoView({block:"center",behavior:"smooth"}));
  await page.waitForTimeout(6500);
  await capture.stop();
} finally {
  await browser.close();
}
await encode("film-doc");
