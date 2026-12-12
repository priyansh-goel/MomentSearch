import {CONSOLE, launch, startRecording, clickOn, encode} from "./lib.mjs";
const {browser,context}=await launch();
const name="film-ui-saved";
try{
  const page=await context.newPage();
  await page.goto(CONSOLE+"/demo/start?tour=0&company=ottplay");
  await page.getByRole("heading",{name:"OTTplay",exact:true}).waitFor();
  await page.goto(CONSOLE+"/ask?history=ans_01M9JGVN25KWE9KNRGKQ480AAD");
  const output=page.getByTestId("saved-output").filter({hasText:"RRR"}).first();
  await output.scrollIntoViewIfNeeded();
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  const rec=await startRecording(page,name);
  await page.waitForTimeout(950);
  await clickOn(page,output);
  const play=page.getByTestId("evidence-inspector").getByRole("button",{name:"Play evidence"});
  await play.scrollIntoViewIfNeeded();
  await page.waitForTimeout(700);
  await clickOn(page,play);
  await page.waitForTimeout(5200);
  await rec.stop();
}finally{await browser.close();}
await encode(name);
