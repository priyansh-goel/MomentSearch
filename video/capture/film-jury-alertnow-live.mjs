import fs from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { clickOn, encode, launch, moveTo, RAW, startRecording } from "./lib.mjs";

// Point this capture at a private copy of the API and its sample camera assets.
const api = process.env.CAPTURE_API ?? "http://127.0.0.1:18891";
const consoleOrigin = process.env.CONSOLE_URL ?? "http://localhost:3100";
const account = process.env.CAPTURE_ACCOUNT ?? "acct_01M9GDEWBMKRN9R526JZW2R8WS";
const prefix = process.env.CAPTURE_PREFIX ?? "film-jury-alertnow";
const { browser, context } = await launch();
const sessionResponse = await fetch(api + "/v1/console/session", {
  method: "POST", headers: {"content-type":"application/json"}, body: JSON.stringify({account_id: account}),
});
if (!sessionResponse.ok) throw Error("Private workspace sign-in failed: " + sessionResponse.status);
const session = await sessionResponse.json();
async function request(resource, method = "GET", body) {
  const res = await fetch(api + resource, {
    method, headers:{Authorization:"Bearer " + session.token,"content-type":"application/json"},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw Error(resource + ": " + res.status + " " + (await res.text()).slice(0,180));
  return res.json();
}
async function center(target, smooth = false) {
  await target.evaluate((el, animate) => el.scrollIntoView({block:"center",behavior:animate ? "smooth" : "instant"}), smooth);
}
const current = await request("/v1/live/sessions");
if(!process.argv.includes("--evidence") && current.data.some(s => s.status === "live")) throw Error("Expected a private workspace with no active feeds");
let camera;
const finished = [];
const names = ["rule", "signal", "evidence"].map(s => prefix + "-" + s);
async function finish(film,name) {await film.stop();finished.push(name);}
try {
  await context.addInitScript(({session,api})=>{
    sessionStorage.setItem("momentsearch:session", JSON.stringify(session));
    localStorage.setItem("momentsearch:session", JSON.stringify(session));
    const NativeSocket=window.WebSocket;
    window.WebSocket=class extends NativeSocket {
      constructor(url,protocols) {
        const u=new URL(url);
        if(u.pathname.startsWith("/v1/live/")) {
          const local=new URL(api);
          u.hostname=local.hostname;u.port=local.port;u.protocol="ws:";
        }
        super(u.toString(),protocols);
      }
    };
  },{session,api});
  await context.route("**/*", async route => {
    const u = new URL(route.request().url());
    if(u.port === "8000" || (u.origin === consoleOrigin && u.pathname.startsWith("/api/"))) {
      const resource = u.port === "8000" ? u.pathname : u.pathname.slice(4);
      const res = await route.fetch({url:api+resource+u.search,timeout:20000});
      return route.fulfill({response:res});
    }
    if(["localhost","127.0.0.1","[::1]"].includes(u.hostname)) return route.continue();
    return route.abort();
  });
  if (process.argv.includes("--evidence")) {
    const [sessionId,incidentId,suffix]=process.argv.slice(process.argv.indexOf("--evidence")+1);
    const original=await request("/v1/live/sessions/"+sessionId);
    const incident=original.incidents.find(i=>i.id===incidentId);
    if(!incident?.video_id)throw Error("Cannot locate the exact saved incident");
    const view=await context.newPage();
    await view.goto(consoleOrigin+"/live",{waitUntil:"domcontentloaded"});
    await view.addStyleTag({content:"nextjs-portal{display:none!important}"});
    await captureEvidence(view,original,incident,prefix+"-"+(suffix||"evidence"));
  } else if (process.argv.includes("--armed")) {
    await captureArmed();
  } else {
    camera=await request("/v1/live/sample", "POST",{});
    console.log("CAMERA",camera.name,camera.id);
    await request("/v1/live/sessions/"+camera.id,"PATCH",{rules:{phone:{enabled:false}}});
    const wall=await context.newPage();
    const rules=await context.newPage();
    const open=async p=>{
      await p.goto(consoleOrigin+"/live",{waitUntil:"domcontentloaded"});
      await p.addStyleTag({content:"nextjs-portal{display:none!important}"});
      await p.locator('[data-tour="live-meter"]').waitFor({timeout:20000});
    };
    await Promise.all([open(wall),open(rules)]);
    const toggle=rules.getByRole("switch",{name:"Phone use",exact:true});
    await toggle.waitFor();
    if(await toggle.getAttribute("aria-checked")!=="false")throw Error("Phone rule should be off");
    await center(toggle);
    const wallCanvas=wall.locator("canvas").first();
    await center(wallCanvas);
    const wallBox=await wallCanvas.boundingBox();
    const toggleBox=await toggle.boundingBox();
    console.log("BOXES",JSON.stringify({wallBox,toggleBox}));
    await moveTo(rules,toggleBox.x-80,toggleBox.y+10,300);
    await moveTo(wall,1250,663,180);
    const cdp=await context.newCDPSession(wall);
    await cdp.send("Network.enable");
    let fresh;
    cdp.on("Network.webSocketFrameReceived",e=>{
      try{
        const m=JSON.parse(e.response.payloadData);
        if(m.type==="alert"&&m.incident.rule==="phone"&&!fresh) fresh=m.incident;
      }catch{}
    });
    await wall.waitForTimeout(1800);
    const recordingRule=await startRecording(rules,names[0]);
    const recordingWall=await startRecording(wall,names[1]);
    recordingWall.mark("Camera 1 before the Phone use rule fires");
    await rules.waitForTimeout(2600);
    await clickOn(rules,toggle,{ms:480,pause:110});
    recordingRule.mark("turn on Phone use in the real rules panel");
    await rules.waitForFunction(()=>document.querySelector('[role="switch"][aria-label="Phone use"]')?.getAttribute('aria-checked')==='true');
    recordingWall.mark("Phone use rule enabled from a second live console");
    await wall.getByRole("alert").filter({hasText:"Phone use"}).first().waitFor({timeout:35000});
    recordingWall.mark("on-screen Phone use alert on Camera 1");
    if(!fresh) {
      const incs=(await request("/v1/live/sessions/"+camera.id)).incidents;
      fresh=incs.find(i=>i.rule==="phone"&&!i.ended_at);
    }
    if(!fresh)throw Error("No matching new phone incident was received");
    console.log("INCIDENT",JSON.stringify({id:fresh.id,start:fresh.started_at,detail:fresh.detail}));
    await wall.waitForTimeout(1900);await finish(recordingRule,names[0]);
    await wall.waitForTimeout(5500);
    await finish(recordingWall,names[1]);
    // Let the detector continue naturally while the recorded event is saved.
    let stored;
    for(let i=0;i<48;i++){
      stored=(await request("/v1/live/sessions/"+camera.id)).incidents.find(i=>i.id===fresh.id);
      if(stored?.video_id) break;
      await wall.waitForTimeout(850);
    }
    if(!stored?.video_id)throw Error("Timed out waiting for the incident's library ID");
    console.log("SAVED",JSON.stringify({id:stored.id,video_id:stored.video_id,start:stored.started_at,ended:stored.ended_at,detail:stored.detail}));
    // A neighboring incident may belong to the same clip. Confirm its exact ID in the modal.
    await captureEvidence(wall,camera,stored,names[2]);
  }
} finally {
  if(camera) await request("/v1/live/sessions/"+camera.id+"/stop","POST",{});
  await browser.close();
  await Promise.all(finished.map(name=>encode(name)));
}

async function captureArmed() {
  const directory=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../server");
  const take=prefix+"-armed";
  const wideName=prefix+"-wall";
  const extra=[];
  camera=await request("/v1/live/sessions","POST",{name:"Camera 1",source:"browser",rules:{phone:{enabled:true}}});
  const page=await context.newPage();
  let detected;
  let firstFrame;
  page.on("websocket",ws=>ws.on("framereceived",ev=>{
    try{
      const m=JSON.parse(ev.payload);
      if(m.type==="alert"&&m.incident?.rule==="phone"&&!detected)detected=m.incident;
      if(m.type==="frame"&&!firstFrame)firstFrame=Date.now()/1000;
    }catch{}
  }));
  let feeder;
  try {
    await page.goto(consoleOrigin+"/live",{waitUntil:"domcontentloaded"});
    await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
    const toggle=page.getByRole("switch",{name:"Phone use",exact:true});
    await toggle.waitFor();
    if(await toggle.getAttribute("aria-checked")!=="true")throw Error("Phone rule must already be on");
    await center(page.locator("canvas").first());
    await moveTo(page,1150,672,250);
    const film=await startRecording(page,take);
    film.mark("Phone use rule already armed; Camera 1 is waiting for input");
    const python=`import asyncio,inspect,json,sys
from pathlib import Path
sys.path.insert(0,str(Path.cwd()/"scripts"))
from live_feed import feed
p=json.load(sys.stdin)
asyncio.run(feed(p["api"],p["session"],p["key"],"momentsearch/assets/sample_cameras/1-desk-phone.mp4",p["start"],p["seconds"],8))
`;
    feeder=spawn(path.join(directory,".venv/bin/python"),["-u","-c",python],{cwd:directory,stdio:["pipe","pipe","inherit"]});
    feeder.stdout.on("data",v=>process.stdout.write(v));
    feeder.stdin.end(JSON.stringify({api,session:camera.id,key:new URL(camera.publish_ws).searchParams.get("k"),start:5.0,seconds:31}));
    const result=new Promise((res,rej)=>feeder.once("exit",code=>code===0?res():rej(Error("Source publisher exited "+code))));
    await page.getByRole("alert").filter({hasText:"Phone use"}).first().waitFor({timeout:26000});
    film.mark("native Phone use alert, without reconfiguring rule");
    const before=Date.now()/1000-film.elapsed();
    console.log("PREARMED",JSON.stringify({camera:camera.id,firstFramesAt:firstFrame-before,alertAt:detected?.started_at-before,incident:detected?.id}));
    await page.waitForTimeout(8800);
    await finish(film,take);
    await result;
    await request("/v1/live/sessions/"+camera.id+"/stop","POST",{});
    camera=null;
    for(let i=0;i<3;i++){
      const added=await request("/v1/live/sample","POST",{});
      extra.push(added.id);
      await page.waitForTimeout(600);
    }
    const canvases=page.locator("canvas");
    await page.waitForFunction(()=>document.querySelectorAll("canvas").length===3,{},{timeout:20000});
    await center(canvases.first());
    await page.waitForTimeout(2000);
    const wide=await startRecording(page,wideName);
    wide.mark("three sample camera feeds streaming on the product wall");
    console.log("WIDE",JSON.stringify(await Promise.all([0,1,2].map(i=>canvases.nth(i).boundingBox()))));
    await page.waitForTimeout(13800);
    await finish(wide,wideName);
  } finally {
    if(feeder?.exitCode===null)feeder.kill("SIGTERM");
    for(const id of extra)await request("/v1/live/sessions/"+id+"/stop","POST",{});
  }
}

async function captureEvidence(page,sessionInfo,incident,name) {
  const eventClock=await page.evaluate(s=>new Date(s*1000).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",second:"2-digit",hour12:true}),incident.started_at);
  const row=page.locator('[data-tour="live-alerts"] li button').filter({hasText:"Phone use"}).filter({hasText:eventClock}).first();
  const log=page.locator('[data-tour="live-alerts"]');
  await log.locator("li button").first().waitFor({timeout:10000});
  const more=log.getByRole("button",{name:"Show more"});
  while(!(await row.count()) && await more.count()) await more.click();
  await row.waitFor({timeout:5000});await center(row);
  await page.waitForTimeout(650);
  const evidence=await startRecording(page,name);
  evidence.mark("the exact timestamped phone alert in the incident log",{clock:eventClock});
  await page.waitForTimeout(1800);
  const box=await row.boundingBox();
  await moveTo(page,box.x+box.width*.55,box.y+box.height*.5,500);
  await row.click();
  const modal=page.getByRole("dialog");
  await modal.getByTitle("Copy "+incident.id,{exact:true}).waitFor({timeout:3500});
  const player=modal.locator("video");
  await player.waitFor();
  await player.evaluate(v=>v.readyState>=2?true:new Promise(r=>v.addEventListener("loadeddata",r,{once:true})));
  evidence.mark("verified matching incident ID and original recording");
  console.log("EVIDENCE",JSON.stringify({incident:incident.id,start:eventClock,visible:await modal.innerText(),duration:await player.evaluate(v=>v.duration)}));
  await page.waitForTimeout(4700);
  const link=modal.getByRole("link",{name:"Open in Library"});
  if(!(await link.getAttribute("href")).endsWith(incident.video_id))throw Error("Camera source differs from the exact incident");
  await clickOn(page,link,{ms:540,pause:110});
  const libVideo=page.locator("main video").first();
  await libVideo.waitFor();
  evidence.mark("same video's Library item");
  await page.waitForTimeout(3800);
  await finish(evidence,name);
  fs.writeFileSync(path.join(RAW,name,"matched.json"),JSON.stringify({
    camera:sessionInfo.id,incident:incident.id,clip:incident.video_id,alertClock:eventClock,started:incident.started_at,
    ended:incident.ended_at,rule:incident.rule,detail:incident.detail,
  },null,2));
}
