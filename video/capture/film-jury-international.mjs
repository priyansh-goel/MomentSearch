import {CONSOLE, clickOn, encode, launch, moveTo, startRecording} from "./lib.mjs";

const {browser, context}=await launch();
const page=await context.newPage({viewport:{width:1280,height:720}});
const captured=[];
const hold=ms=>page.waitForTimeout(ms);
const zoomView=async(locator,block="center")=>{
  await locator.evaluate((el,pos)=>el.scrollIntoView({block:pos,behavior:"smooth"}),block);
  await hold(600);
};
async function hover(target){
  const b=await target.boundingBox();
  if(b)await moveTo(page,b.x+b.width*.55,b.y+b.height*.5,450);
}
async function record(name,action){
  const film=await startRecording(page,name);
  await action(film);
  await film.stop();
  captured.push(name);
}
try {
  await page.setViewportSize({width:1280,height:720});
  await page.goto(CONSOLE+"/demo/start?company=indigo&tour=0");
  await page.getByRole("heading",{name:"IndiGo",exact:true}).waitFor({timeout:65000});
  await page.locator('aside nav a[href="/ask"]').click();
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  const field=page.getByRole("textbox",{name:"Question",exact:true});
  const question="Which five departures were latest against schedule?";
  const ask=page.locator('[data-tour="workspace-query"]').getByRole("button",{name:"Ask",exact:true});
  const report=page.getByTestId("corpus-answer");
  const inspector=page.getByTestId("evidence-inspector");
  await field.waitFor();
  await record("film-jury-international-hong-kong",async film=>{
    await hold(320);await clickOn(page,field,{ms:250,pause:80});
    await field.pressSequentially(question,{delay:30});film.mark("rank departures question typed");
    await hold(280);await clickOn(page,ask,{ms:300,pause:75});film.mark("question submitted");
    await report.getByRole("heading",{name:"Delay review"}).waitFor({timeout:90000});
    const first=report.getByTestId("corpus-finding").first();
    const row=await first.innerText();
    if(!/6E 1708/.test(row)||!row.includes("09:55")||!row.includes("UTC+08:00")||!row.includes("20 min"))throw Error("Unexpected Hong Kong row: "+row);
    await zoomView(report.getByRole("heading",{name:"Delay review"}),"start");
    film.mark("ranked Hong Kong departures and UTC+08:00 source times");
    await hover(first.locator('td').last());await hold(1500);
    await clickOn(page,first.getByTestId("corpus-citation"),{ms:420,pause:90});
    const raw=inspector.getByText("Inspect original record",{exact:true});
    await zoomView(raw);await clickOn(page,raw,{ms:380,pause:90});film.mark("opens airport authority original record");
    const object=JSON.parse(await inspector.locator('pre').innerText());
    if(object.time!=="09:35"||object.status!=="Dep 09:55"||!object.destination.includes("DEL"))throw Error("Mismatched original");
    const pub=inspector.getByRole('link',{name:"Open publisher source"});
    console.log("HKG",row,await inspector.innerText(),await pub.getAttribute("href"));
    await hover(inspector.locator('pre'));await hold(2600);
  });
  await page.goto(CONSOLE+"/ask?history=ans_01M9JGRS3ARJZ1978ZGM67J11B");
  await page.getByRole("heading",{name:"How long is the confirmed stationary interval in the Bengaluru window recording?"}).waitFor();
  await report.getByTestId("corpus-finding").first().waitFor();
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  const blr=report.getByTestId("corpus-finding").first();
  const timings=await blr.innerText();
  if(!/2 min 15 s/.test(timings)||!timings.includes("1:45")||!timings.includes("4:00"))throw Error("Unexpected recording offsets: "+timings);
  const heading=page.getByRole("heading",{name:"How long is the confirmed stationary interval in the Bengaluru window recording?"});
  await zoomView(heading,"start");
  await record("film-jury-international-bengaluru",async film=>{
    film.mark("Bengaluru question, interval and station");
    await hover(blr);await hold(1050);
    await clickOn(page,blr.getByTestId("corpus-citation"),{ms:440,pause:90});
    const vid=inspector.locator("video");
    await zoomView(vid);film.mark("source interval on original apron recording");
    const b=await vid.boundingBox();
    await moveTo(page,b.x+13,b.y+b.height-20,400);await page.mouse.click(b.x+13,b.y+b.height-20);
    if(await vid.evaluate(v=>v.paused)){
      await moveTo(page,b.x+b.width/2,b.y+b.height/2,190);await page.mouse.click(b.x+b.width/2,b.y+b.height/2);
    }
    await page.waitForFunction(()=>[...document.querySelectorAll('main video')].some(v=>!v.paused&&v.currentTime>=105&&v.currentTime<240), { timeout: 3000 });
    film.mark("original wing and jet-bridge footage playing from 01:45");
    console.log("BLR",timings,await inspector.innerText(),await vid.evaluate(v=>({at:v.currentTime,end:v.duration})));
    await hold(3900);
  });
}finally{
  await browser.close();
  await Promise.all(captured.map(name=>encode(name)));
}
