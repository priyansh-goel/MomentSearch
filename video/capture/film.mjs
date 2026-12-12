import {launch, CONSOLE, clickOn, startRecording, encode} from "./lib.mjs";
import {readFileSync, mkdirSync} from "node:fs";

const companies=JSON.parse(readFileSync("../web/lib/company-workspaces.json"));
const {browser,context}=await launch();
const page=await context.newPage();
await page.setViewportSize({width:1440,height:810});
const root="/tmp/moment-platform";
mkdirSync(root,{recursive:true});

const recordings=[];
async function shot(name,seconds,action){
  const clip="film-"+name;
  const recording=await startRecording(page,clip);
  await Promise.all([page.waitForTimeout(seconds*1000),action?.()]);
  await recording.stop();
  recordings.push(clip);
}
try{
for(const slug of (process.env.STRIPE_ONLY ? [] : ["ottplay","apex"])){
 const company=companies.find(c=>c.slug===slug);
 await page.goto(CONSOLE+"/demo/start?tour=0&company="+slug);
 await page.getByRole("heading",{name:company.name,exact:true}).waitFor();
 await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
 await page.waitForTimeout(800);
 await shot(slug+"-home",3);
 await page.locator('aside nav a[href="/ask"]').click();
 const box=page.getByRole("textbox",{name:"Question",exact:true});
 await box.click();
 const question=company.prompts[0];
 await shot(slug+"-query",4,async()=>{await box.pressSequentially(question,{delay:36});});
 await page.locator('[data-tour="workspace-query"]').getByRole("button",{name:"Ask",exact:true}).click();
 const citation=page.getByTestId("corpus-citation").first();
 await citation.waitFor({timeout:120000});
 await citation.scrollIntoViewIfNeeded();
 await shot(slug+"-result",4,async()=>{await page.waitForTimeout(2900);await clickOn(page,citation,{ms:350,pause:80});});
 const inspector=page.getByTestId("evidence-inspector");
 const play=inspector.getByRole("button",{name:"Play evidence"});
 await play.scrollIntoViewIfNeeded();
 await inspector.locator("img").evaluate(img=>img.decode());
 await shot(slug+"-frame",3,async()=>{await page.waitForTimeout(1900);await clickOn(page,play,{ms:350,pause:80});});
 await inspector.locator("video").waitFor();
 await page.waitForFunction(()=>Array.from(document.querySelectorAll("video")).some(v=>v.readyState>=2&&!v.paused));
 await shot(slug+"-play",5);
 if(slug==="ottplay"){
   const save=page.getByTestId("save-output");
   await save.scrollIntoViewIfNeeded();
   await shot("save",5,async()=>{
     await page.waitForTimeout(1100);
     await clickOn(page,save);
     await page.locator(".save-status").filter({hasText:/saved/i}).waitFor();
   });
 }
}
await page.goto(CONSOLE+"/demo/start?tour=0&company=apex");
await page.getByRole("heading",{name:"Apex Components",exact:true}).waitFor();
await page.goto(CONSOLE+"/billing/ledger?meter=retrievals");
const row=page.locator("tbody tr").filter({hasText:"cup was beside the drawings"}).first();
await row.waitFor();
await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
console.log(await row.innerText());
await shot("stripe-ledger",5,async()=>{await page.waitForTimeout(4060);await clickOn(page,row.locator("td").first(),{ms:400,pause:120});});
await shot("stripe-event",6);
await page.goto(CONSOLE+"/billing");
await page.getByText("Billing",{exact:true}).first().waitFor();
await page.waitForTimeout(1200);
await shot("stripe-billing",4);
}finally{await browser.close();for(const clip of recordings)await encode(clip);}
