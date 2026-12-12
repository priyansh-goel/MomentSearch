import fs from "node:fs";
import path from "node:path";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {clickOn,encode,launch,moveTo,RAW,startRecording} from "./lib.mjs";

const api=process.env.CAPTURE_API ?? "http://127.0.0.1:18895";
const consoleOrigin=process.env.CONSOLE_URL ?? "http://localhost:3100";
const account=process.env.CAPTURE_ACCOUNT ?? "acct_01M9GDEWBMKRN9R526JZW2R8WS";
const privatePath=process.env.MS_DATA_DIR;
if(!privatePath)throw Error("Point MS_DATA_DIR to the loopback capture workspace.");
if(!["127.0.0.1","localhost"].includes(new URL(api).hostname))throw Error("Use a private local service.");
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const name=s=>"film-zero-live-"+s;
const auth=(await (await fetch(api+"/v1/console/session",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({account_id:account})})).json());
if(!auth.token)throw Error("No session");
const headers={Authorization:"Bearer "+auth.token,"content-type":"application/json"};
async function request(url,method="GET",body) {
 const res=await fetch(api+url,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
 if(!res.ok)throw Error(method+" "+url+" "+res.status);
 return res.json();
}
const {browser,context}=await launch();
await context.addInitScript(({auth,api})=>{
 sessionStorage.setItem("momentsearch:session",JSON.stringify(auth));localStorage.setItem("momentsearch:session",JSON.stringify(auth));
 const Native=window.WebSocket;
 window.WebSocket=class extends Native {constructor(url,proto){const u=new URL(url);if(u.pathname.startsWith("/v1/live/")){u.host=new URL(api).host;u.protocol="ws:";}super(u.toString(),proto);}};
},{auth,api});
await context.route("**/*",async route=>{
 const u=new URL(route.request().url());
 if(u.port==="8000" || (u.origin===consoleOrigin && u.pathname.startsWith("/api/"))){
  const suffix=u.port==="8000"?u.pathname:u.pathname.slice(4);
  const res=await route.fetch({url:api+suffix+u.search,timeout:120000});
  return route.fulfill({response:res});
 }
 if(["localhost","127.0.0.1","[::1]"].includes(u.hostname))return route.continue();
 return route.abort();
});
const collected=[],stoppers=new Set();
// Viewport screenshots keep Chrome's complete native content even when the devtools screencast
// temporarily follows the browser's physical window instead of its emulated 16:9 viewport.
async function captureViewport(page,stem) {
 const dir=path.join(RAW,stem+"-native");fs.mkdirSync(dir,{recursive:true});
 const start=Date.now()/1000,frames=[],marks=[];
 let done=false;
 async function collect(){
  while(!done){
   const before=Date.now();
   const f=path.join(dir,"f"+String(frames.length).padStart(6,"0")+".jpg");
   await page.screenshot({path:f,type:"jpeg",quality:91,scale:"device",timeout:7000});
   if(!frames.length){
    const bytes=fs.readFileSync(f);let i=2;
    while(i+8<bytes.length && !(bytes[i]===255&&[192,193,194].includes(bytes[i+1]))){i+=bytes.readUInt16BE(i+2)+2;}
    if(i+8>=bytes.length||bytes.readUInt16BE(i+5)*16!==bytes.readUInt16BE(i+7)*9)throw Error("Native capture is not 16:9");
   }
   frames.push({file:f,t:(before+Date.now())/2000});
   await new Promise(r=>setTimeout(r,Math.max(0,78-(Date.now()-before))));
  }
 }
 const work=collect();work.catch(()=>{});
 return {mark(label,meta={}){marks.push({label,t:Date.now()/1000-start,...meta});console.log(label,marks.at(-1).t);},
  async stop(){done=true;await work;const finalDir=path.join(RAW,stem);fs.mkdirSync(finalDir,{recursive:true});
   fs.writeFileSync(path.join(finalDir,"frames.json"),JSON.stringify({t0:start,end:Date.now()/1000,frames,marks}));}
 };
}
async function finish(t,s){await t.stop();collected.push(name(s));}
const hold=(page,n)=>page.waitForTimeout(n);
const center=loc=>loc.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
async function newDashboard(){
 const p=await context.newPage();await p.setViewportSize({width:1184,height:666});
 await p.goto(consoleOrigin+"/live",{waitUntil:"domcontentloaded"});await p.addStyleTag({content:"nextjs-portal{display:none!important}"});
 return p;
}
async function cleanup(id){
 if(!stoppers.has(id))return;
 await request("/v1/live/sessions/"+id+"/stop","POST",{});stoppers.delete(id);
}
async function makeSession(){
 const rules=Object.fromEntries(["phone","zone","crowd","unattended","drink","bag","blade","custom"].map(k=>[k,{enabled:false}]));
 const s=await request("/v1/live/sessions","POST",{name:"Studio camera",source:"browser",rules});
 stoppers.add(s.id);return s;
}
function publish(s){
 const cwd=path.join(root,"server");
 const python='import asyncio,json,sys\nfrom pathlib import Path\nsys.path.insert(0,str(Path.cwd()/"scripts"))\nfrom live_feed import feed\np=json.load(sys.stdin)\nasyncio.run(feed(p["api"],p["id"],p["key"],"momentsearch/assets/sample_cameras/2-workshop-coffee.mp4",0,16,8))';
 const child=spawn(path.join(cwd,".venv/bin/python"),["-u","-c",python],{cwd,stdio:["pipe","pipe","inherit"]});
 child.stdout.on("data",chunk=>process.stdout.write(chunk));
 child.stdin.end(JSON.stringify({api,id:s.id,key:new URL(s.publish_ws).searchParams.get("k")}));
 return new Promise((res,rej)=>child.once("exit",code=>code===0?res():rej(Error("Publisher "+code))));
}
async function captureEvidence(s,inc){
 const p=await newDashboard();
 const clock=await p.evaluate(s=>new Date(s*1000).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",second:"2-digit",hour12:true}),inc.started_at);
 const row=p.locator('[data-tour="live-alerts"] li button').filter({hasText:"Drink in view"}).filter({hasText:"Studio camera"}).filter({hasText:clock}).first();
 await row.waitFor();await center(row);await hold(p,500);
 const t=await captureViewport(p,name("evidence"));
 t.mark("archived cup alert row");await hold(p,2700);
 await clickOn(p,row,{ms:450,pause:100});
 const modal=p.getByRole("dialog");
 await modal.getByTitle("Copy "+inc.id,{exact:true}).waitFor({timeout:3500});
 const player=modal.locator("video");await player.waitFor();
 await player.evaluate(v=>v.readyState>=2?true:new Promise(r=>v.addEventListener("loadeddata",r,{once:true})));
 t.mark("exact event opens in the native player");
 const linked=await modal.getByRole("link",{name:"Open in Library"}).getAttribute("href");
 if(!linked.endsWith(inc.video_id))throw Error("Source link mismatched");
 console.log("VERIFIED PLAYER",JSON.stringify({id:inc.id,ui:(await modal.innerText()).slice(0,250),duration:await player.evaluate(v=>v.duration)}));
 await hold(p,8400);
 await clickOn(p,modal.getByRole("link",{name:"Open in Library"}),{ms:400,pause:100});
 await p.locator("main video").first().waitFor();t.mark("native source in Library");await hold(p,4100);
 await finish(t,"evidence");
 const library=await captureViewport(p,name("library"));
 library.mark("saved studio recording displayed in Library");
 const source=p.locator("main video").first();const state=await source.evaluate(async v=>{v.currentTime=0; v.muted=true;await v.play();return v.duration;});
 library.mark("source plays untrimmed inside the Library item",{duration:state});
 await hold(p,12300);await finish(library,"library");await p.close();
}
async function captureWall(){
 const p=await newDashboard();
 for(let j=0;j<3;j++){const s=await request("/v1/live/sample","POST",{});stoppers.add(s.id);await hold(p,380);}
 await p.waitForFunction(()=>document.querySelectorAll("canvas").length===3,{}, {timeout:20000});
 await center(p.locator("canvas").first());await hold(p,2600);
 const b=await startRecording(p,name("wall"));b.mark("three native sample cameras showing at normal browser scale");
 await hold(p,14300);await finish(b,"wall");
}
try{
 if(process.argv.includes("--rule-only")||process.argv.includes("--setup-only")){
  const s=await makeSession();const setup=await newDashboard();
  const rule=setup.getByRole("switch",{name:"Drink in view",exact:true});await rule.waitFor();await center(rule);await hold(setup,650);
  const r=await captureViewport(setup,name("rule-clean"));
  r.mark("Drink in view is off");await hold(setup,1800);await clickOn(setup,rule,{ms:500,pause:150});
  r.mark("Drink in view is enabled");await hold(setup,5200);await finish(r,"rule-clean");await setup.close();
  if(!process.argv.includes("--setup-only")){
  const w=await newDashboard();await center(w.locator("canvas").first());await hold(w,500);
  const t=await captureViewport(w,name("watch-long"));t.mark("watch already armed before the incoming real sample");
  const pub=publish(s);await w.getByRole("alert").filter({hasText:"Drink in view"}).first().waitFor({timeout:20000});
  t.mark("new drink alert on the scene");await hold(w,12700);await finish(t,"watch-long");await pub;await cleanup(s.id);await w.close();
  }
 } else if(process.argv.includes("--finish")) {
  const meta=JSON.parse(fs.readFileSync(path.join(privatePath,"zero-event.json"),"utf8"));
  const done=await request("/v1/live/sessions/"+meta.camera);const inc=done.incidents.find(i=>i.id===meta.incident);
  await captureEvidence(done,inc);if(!process.argv.includes("--evidence-only"))await captureWall();
 } else {
 const s=await makeSession();console.log("CAMERA",s.id);fs.writeFileSync(path.join(privatePath,"zero-session.txt"),s.id);
 const p=await newDashboard(),setup=await newDashboard();let incident,first;
 p.on("websocket",ws=>ws.on("framereceived",e=>{try{const d=JSON.parse(e.payload);if(d.type==="frame"&&!first)first=Date.now()/1000;if(d.type==="alert"&&d.incident.rule==="drink"&&!incident)incident=d.incident;}catch{}}));
 const rule=setup.getByRole("switch",{name:"Drink in view",exact:true});await rule.waitFor();await center(rule);await hold(setup,600);
 const r=await startRecording(setup,name("rule"));
 r.mark("real Drink in view rule is off");await hold(setup,1300);
 await clickOn(setup,rule,{ms:400,pause:100});r.mark("Drink in view enabled");
 if(await rule.getAttribute("aria-checked")!=="true")throw Error("rule is off");
 await hold(setup,4800);await finish(r,"rule");await setup.close();
 await p.reload({waitUntil:"domcontentloaded"});await p.addStyleTag({content:"nextjs-portal{display:none!important}"});
 const canvas=p.locator("canvas").first();await canvas.waitFor();await center(canvas);await hold(p,300);
 const t=await startRecording(p,name("watch"));
 t.mark("Studio camera waiting with drink rule armed");
 const pub=publish(s);const base=Date.now()/1000-t.elapsed();
 await p.getByRole("alert").filter({hasText:"Drink in view"}).first().waitFor({timeout:20000});
 t.mark("native drink alert appeared while source continued playing");await hold(p,11400);
 await finish(t,"watch");await pub;
 await cleanup(s.id);
 for(let n=0;n<30;n++){
  const all=(await request("/v1/live/sessions/"+s.id)).incidents;
  if(!incident)incident=all.find(v=>v.rule==="drink");
  const match=all.find(v=>v.id===incident?.id);
  if(match?.video_id){incident=match;break;}
  await hold(p,480);
 }
 if(!incident?.video_id)throw Error("No saved source video");
 const meta={camera:s.id,incident:incident.id,clip:incident.video_id,rule:incident.rule,detail:incident.detail,started:incident.started_at,ended:incident.ended_at,firstFrame: first?first-base:null,alert:incident.started_at-base};
 console.log("MATCH",JSON.stringify(meta));
 fs.writeFileSync(path.join(privatePath,"zero-event.json"),JSON.stringify(meta));
 const src=path.join(privatePath,"media",incident.video_id+".mp4");if(fs.existsSync(src))fs.copyFileSync(src,path.join(root,"video/public/clips",name("source")+".mp4"));
 await captureEvidence(s,incident);
 await captureWall();
 }
} finally {
 for(const id of stoppers)await cleanup(id);
 await context.unrouteAll({behavior:"wait"});await browser.close();await Promise.all(collected.map(n=>encode(n)));
}
