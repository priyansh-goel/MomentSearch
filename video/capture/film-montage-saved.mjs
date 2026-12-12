import {CONSOLE,launch,startRecording,clickOn,encode} from "./lib.mjs";
import {askQuestion} from "./ask-check.mjs";
const {browser,context}=await launch();
const name=process.env.CLIP_NAME || "film-montage-saved";
try{
 const page=await context.newPage();
 await page.goto(CONSOLE+"/demo/start?tour=0&company=ottplay");
 await page.getByRole("heading",{name:"OTTplay",exact:true}).waitFor();
 if (process.env.SAVED_LINK) {
   await page.goto(CONSOLE+"/ask?history="+process.env.SAVED_LINK);
 } else {
   await page.locator('aside nav a[href="/ask"]').click();
   await askQuestion(page,"Show my saved work");
 }
 const output=page.getByTestId("saved-output").filter({hasText:/Velipadinte|Jimikki Kammal/}).first();
 await output.scrollIntoViewIfNeeded();
 console.log(await output.innerText());
 await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
 const rec=await startRecording(page,name);
 await page.waitForTimeout(1050);await clickOn(page,output,{ms:450,pause:100});rec.mark("saved selection reopened");
 const inspector=page.getByTestId("evidence-inspector");
 if(await inspector.getAttribute("data-at")!=="133")throw Error("Expected Jimikki Kammal");
 const preview=inspector.locator("img");
 await preview.evaluate(img=>img.decode());
 await preview.evaluate(img=>img.scrollIntoView({block:"center",behavior:"smooth"}));
 await page.waitForTimeout(3100);
 const note=inspector.getByLabel("Review note");
 await note.evaluate(e=>e.scrollIntoView({block:"center",behavior:"smooth"}));
 rec.mark("source cut and montage note");
 await page.waitForTimeout(3700);await rec.stop();
}finally{await browser.close();}
await encode(name);
