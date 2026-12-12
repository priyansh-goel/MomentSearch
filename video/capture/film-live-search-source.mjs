import {clickOn, CONSOLE, encode, launch, moveTo, startRecording} from "./lib.mjs";

const {browser, context} = await launch();
const page = await context.newPage();
const question = "When was someone holding a phone at the desk?";
const source = "Phone use at 6:11:55 PM";
const work = [];
const hold = ms => page.waitForTimeout(ms);
async function take(suffix, action) {
  const name = "film-live-search-" + suffix;
  const film = await startRecording(page, name);
  await action(film);
  await film.stop();
  work.push(name);
}
async function center(target) {
  await target.evaluate(el => el.scrollIntoView({block:"center",behavior:"smooth"}));
  await hold(570);
}
async function focusOnly(target) {
  const box = await target.boundingBox();
  if (box) await moveTo(page, box.x+box.width*.65, box.y+box.height/2, 450);
}
try {
  await page.goto(CONSOLE+"/demo/start?tour=0&company=apex");
  await page.getByRole("heading",{name:"Apex Components",exact:true}).waitFor();
  await page.goto(CONSOLE+"/live");
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  const alert=page.locator('[data-tour="live-alerts"] li button')
    .filter({hasText:"Phone use"}).filter({hasText:"6:11:56 PM"}).first();
  await alert.waitFor(); await center(alert);
  await take("alert", async film => {
    film.mark("6:11:56 PM searchable alert");
    await hold(1000);await clickOn(page,alert,{ms:480,pause:90});
    const modal=page.getByRole("dialog");
    await modal.locator("video").waitFor();
    film.mark("Camera 1 alert footage and start time");
    await hold(3300);
    await clickOn(page,modal.getByRole("link",{name:"Open in Library"}),{ms:580,pause:100});
    await page.getByRole("heading",{name:source}).waitFor();
    await page.locator("video").first().waitFor();film.mark("twenty-second Camera 1 source in Library");
    await hold(2200);
  });
  await clickOn(page,page.getByRole("link",{name:"Ask about this video"}),{ms:380,pause:80});
  const field=page.getByRole("textbox",{name:"Question",exact:true});
  await field.waitFor();
  const ask=page.locator('[data-tour="workspace-query"]').getByRole("button",{name:"Ask",exact:true});
  await take("query", async film => {
    await hold(520);await clickOn(page,field,{ms:320,pause:80});
    await field.pressSequentially(question,{delay:55});film.mark("natural-language question entered");
    await hold(530);await clickOn(page,ask,{ms:420,pause:90});film.mark("submitted");
    await hold(980);
  });
  const receipt=page.locator('[data-tour="ask-receipt"]').first();
  const toggle=receipt.getByRole("button",{name:/Receipt/});
  await toggle.waitFor({timeout:120000});
  console.log("ANSWER", (await page.locator("main").innerText()).split("History")[0]);
  const evidence=page.getByTitle("Play clip 1 at the exact second");
  const answer=page.locator('[data-tour="ask-answer"]').first();
  await center(answer);
  const player=page.locator('main video').first();
  const sourceLink=page.getByRole('link',{name:source,exact:true}).last();
  const scopedId="vid_01M9JJ0A1JY702YK8RYYNETDP6";
  if(!(await sourceLink.getAttribute('href')).endsWith(scopedId))throw Error("Wrong camera result");
  await take("result",async film => {
    film.mark("answer and matched Camera 1 footage");
    await hold(1550);
    const open=await evidence.count() ? evidence : page.getByRole('button',{name:"Play moment 1"});
    await clickOn(page,open,{ms:550,pause:100});
    await page.waitForFunction(() => [...document.querySelectorAll('main video')].some(v=>v.readyState>=2 && !v.paused));
    film.mark("opens exact source and plays");
    await center(player);
    await hold(4500);await focusOnly(sourceLink);
    film.mark("Camera 1 source and time range");
    await hold(2000);
  });
  await center(toggle);
  await take("receipt",async film => {
    await hold(1100);await clickOn(page,toggle,{ms:400,pause:100});
    const retrieval=receipt.getByText("Retrieval",{exact:true});
    const answerRow=receipt.getByText("Answer",{exact:true});
    await retrieval.waitFor();await center(receipt);film.mark("itemized query receipt");
    await focusOnly(retrieval);await hold(1400);await focusOnly(answerRow);await hold(1700);
    console.log("RECEIPT",await receipt.innerText());
    await clickOn(page,receipt.getByRole("link",{name:"View in ledger"}),{ms:550,pause:90});
    const row=page.locator("tbody tr").filter({hasText:question}).filter({hasText:/Retrievals/}).first();
    await row.waitFor();film.mark("same live question in the usage ledger");
    await hold(1050);await clickOn(page,row.locator('td').first(),{ms:520,pause:75});
    const dialog=page.getByRole("dialog");await dialog.getByText("Written to the ledger",{exact:true}).waitFor();
    film.mark("query-specific Stripe meter event timeline");
    console.log("LEDGER",await dialog.innerText());
    await hold(2800);
  });
} finally {
  await browser.close();
  await Promise.all(work.map(name=>encode(name)));
}
