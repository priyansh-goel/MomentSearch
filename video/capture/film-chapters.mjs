import {launch,CONSOLE,startRecording,encode,clickOn} from "./lib.mjs";
import {askQuestion} from "./ask-check.mjs";
const {browser,context}=await launch();
const page=await context.newPage();
const clips=[];
const hold=ms=>page.waitForTimeout(ms);
async function take(name,seconds,action){
 const id="film-"+name, r=await startRecording(page,id);
 try{await Promise.all([hold(seconds*1000),action?.()])}finally{await r.stop();clips.push(id);console.log(id);}
}
async function start(slug,name){
 await page.goto(CONSOLE+"/demo/start?tour=0&company="+slug);
 await page.getByRole("heading",{name,exact:true}).waitFor();
}
async function composer(q){
 const input=page.getByRole("textbox",{name:"Question",exact:true});
 await input.click();
 await input.pressSequentially(q,{delay:36});
}
async function submit(){await page.locator('[data-tour="workspace-query"]').getByRole("button",{name:"Ask",exact:true}).click();await page.getByTestId("corpus-finding").first().waitFor({timeout:120000});}
try{
 if(!process.env.TITAN_ONLY){
 await start("apex","Apex Components");
 if(!process.env.SKIP_LIVE){
 await page.goto(CONSOLE+"/live");
 const add=page.locator('[data-tour="live-add-sample"]');
 const response=page.waitForResponse(r=>r.url().endsWith("/v1/live/sample")&&r.request().method()==="POST");
 await add.click();const res=await response; if(!res.ok())throw Error("camera "+res.status());
 const feed=await res.json();
 try{
 await page.locator('[data-tour="live-wall"]').waitFor();await hold(3500);
 await take("camera",8);
 await page.locator('[data-tour="live-alerts"] h2').scrollIntoViewIfNeeded();await hold(600);
 await take("alerts",8);
 await page.locator('[data-tour="live-meter"]').scrollIntoViewIfNeeded();await take("meter",6);
 }finally{await page.evaluate(async({id,url})=>{
 const {token}=JSON.parse(sessionStorage.getItem("momentsearch:session"));await fetch(url.replace(/sample$/,"sessions/"+id+"/stop"),{method:"POST",headers:{Authorization:"Bearer "+token}});},{id:feed.id,url:res.url()});}
 }
 await page.goto(CONSOLE+"/ask");
 await askQuestion(page,"Summarize the security and safety issues for the shift handover.");
 const finding=page.getByTestId("corpus-finding").first();
 await finding.scrollIntoViewIfNeeded();
 await take("handover",7,async()=>{await hold(4900);await clickOn(page,finding.getByTestId("corpus-citation").first());});
 const play=page.getByTestId("evidence-inspector").getByRole("button",{name:"Play evidence"});
 await clickOn(page,play);await hold(500);
 await take("handover-play",6);
 const save=page.getByTestId("save-brief");await save.scrollIntoViewIfNeeded();await take("brief",6,async()=>{await hold(1700);await clickOn(page,save);await page.getByRole("button",{name:"Handover saved"}).waitFor();});
 }
 await start("titan","Titan Capital");await hold(800);await take("titan-home",5);
 await page.locator('aside nav a[href="/ask"]').click();
 await page.getByRole("textbox",{name:"Question",exact:true}).waitFor();
 await page.goto(CONSOLE+"/ask?history="+process.env.THESIS_ID);
 await page.getByTestId("corpus-finding").first().waitFor();
 await take("titan-thesis",6);
 const ezo=page.getByTestId("corpus-finding").filter({hasText:"EZO"}).first();
 await ezo.scrollIntoViewIfNeeded();
 await take("titan-result",7,async()=>{await hold(4800);await clickOn(page,ezo.getByTestId("corpus-citation").first());});
 const inspector=page.getByTestId("evidence-inspector");console.log("Titan source",await inspector.getAttribute("data-source"),await inspector.getAttribute("data-at"));
 await clickOn(page,inspector.getByRole("button",{name:"Play evidence"}));await take("titan-play",6);
 await start("apex","Apex Components");
 await page.goto(CONSOLE+"/ask?history="+process.env.RECEIPT_ID);
 const receipt=page.locator('[data-tour="ask-receipt"]');
 await receipt.getByRole("button").click();
 await receipt.scrollIntoViewIfNeeded();
 console.log("receipt",await receipt.innerText());
 await take("receipt",10);
}catch(e){console.error(e);process.exitCode=1;}finally{await browser.close();for(const id of clips)await encode(id);}
