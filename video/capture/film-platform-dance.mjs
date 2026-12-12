import assert from "node:assert/strict";
import {mkdirSync} from "node:fs";
import {CONSOLE,launch,startRecording,encode,clickOn} from "./lib.mjs";
import {askQuestion} from "./ask-check.mjs";
const question="Show the top 10 dance scenes for an International Dance Day montage.";
const note="Use the group footwork after the opening wide shot.";
const {browser,context}=await launch();
const page=await context.newPage();
await page.setViewportSize({width:1280,height:720});
const shots=[];
const qa="/tmp/platform-dance-capture";
mkdirSync(qa,{recursive:true});
const hold=ms=>page.waitForTimeout(ms);
async function picture(name){await page.screenshot({path:qa+"/"+name+".jpg",type:"jpeg",quality:90,scale:"css"});}
async function record(id,action){
 const name="film-platform-dance-"+id;
 const rec=await startRecording(page,name);
 try{await action(rec);}finally{await rec.stop();shots.push(name);}
}
async function center(locator,block="center"){
 await locator.evaluate((e,b)=>e.scrollIntoView({block:b,behavior:"smooth"}),block);await hold(550);
}
try{
 await page.goto(CONSOLE+"/demo/start?tour=0&company=ottplay");
 await page.getByRole("heading",{name:"OTTplay",exact:true}).waitFor({timeout:45000});
 await page.locator('aside nav a[href="/ask"]').click();
 const box=page.getByRole("textbox",{name:"Question",exact:true});
 await box.waitFor();await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
 const composer=page.locator('[data-tour="workspace-query"]');
 await record("brief",async r=>{
  await hold(800);await clickOn(page,box,{ms:380,pause:90});await box.pressSequentially(question,{delay:35});
  r.mark("International Dance Day brief entered");await picture("brief");await hold(1250);
  await clickOn(page,composer.getByRole('button',{name:'Ask',exact:true}),{ms:420,pause:90});r.mark("Submitted");await hold(500);
 });
 const findings=page.getByTestId("corpus-finding");
 await findings.nth(9).waitFor({timeout:90000});
 const names=await findings.locator("strong").allTextContents();
 console.log("FINDINGS",JSON.stringify(names));assert.equal(new Set(names.map(s=>s.replace(/^\d+\.\s*/,""))).size,10);
 const report=page.getByTestId("corpus-answer");
 const inspector=page.getByTestId("evidence-inspector");
 await center(report,"start");
 await record("results",async r=>{
  r.mark("Results headline and first ranked takes");await picture("results");await hold(3600);
  await center(findings.nth(7));r.mark("Remaining ranked takes");await picture("results-bottom");await hold(2300);
 });
 const clips=[];
 for(const [rank,id] of [[0,"first"],[1,"second"]]){
  const candidate=findings.nth(rank).getByTestId("corpus-citation").first();
  await center(candidate);
  await record(id,async r=>{
   await hold(650);await clickOn(page,candidate,{ms:430,pause:90});
   await center(inspector.locator('[data-tour="workspace-screen"]'));
   const play=inspector.getByRole("button",{name:"Play evidence"});
   if(await play.isVisible())await clickOn(page,play,{ms:300,pause:80});
   const player=inspector.locator("video");
   await player.waitFor({timeout:15000});
   await page.waitForFunction(()=>[...document.querySelectorAll('main video')].some(v=>v.readyState>=2&&!v.paused));
   const at=await inspector.getAttribute("data-at");
   const title=await inspector.locator("h3").innerText();
   const source=await player.evaluate(v=>({source:new URL(v.currentSrc).pathname,time:v.currentTime}));
   r.mark(title+" playback, cited start "+at);
   console.log("PLAY",JSON.stringify({title,at,source}));
   clips.push({title,at,source});await hold(1350);await picture(id);await hold(4900);
  });
 }
 assert.notEqual(clips[0].source.source,clips[1].source.source);
 const noteInput=inspector.getByLabel("Review note"),save=page.getByTestId("save-output");
 await center(save);
 await record("save",async r=>{
  await hold(550);await clickOn(page,noteInput,{ms:340,pause:80});await noteInput.fill("");
  await noteInput.pressSequentially(note,{delay:34});r.mark("Edit note typed beside source in and out");await hold(850);
  await clickOn(page,save,{ms:390,pause:100});
  await page.locator(".save-status").filter({hasText:/saved/i}).waitFor();
  r.mark("Editorial cut saved");await picture("saved");await hold(3000);
 });
 await askQuestion(page,"Show my saved work");
 const result=page.getByTestId("saved-output").filter({hasText:note}).first();
 await result.waitFor({timeout:30000});await center(result);
 await record("reopen",async r=>{
  await hold(1500);await picture("saved-list");
  await clickOn(page,result,{ms:430,pause:95});
  assert.equal(await inspector.getAttribute("data-at"),clips[1].at);
  await inspector.locator("img").evaluate(img=>img.decode());await center(inspector.locator('[data-tour="workspace-screen"]'));
  r.mark("Saved take reopened on original frame");await hold(2400);await picture("reopened");
  await center(noteInput);assert.equal(await noteInput.inputValue(),note);
  r.mark("Same saved range and edit note");console.log("REOPENED",await result.innerText(),await noteInput.inputValue());
  await picture("reopened-note");await hold(3500);
 });
}finally{
 await browser.close();for(const name of shots)await encode(name);
}
