import {CONSOLE, clickOn, encode, launch, moveTo, startRecording} from "./lib.mjs";

const clip = "film-live-start";
const {browser, context} = await launch();
try {
  const page = await context.newPage();
  await page.goto(CONSOLE + "/demo/start?tour=0&company=apex");
  await page.getByRole("heading", {name:"Apex Components", exact:true}).waitFor();
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  const nav = page.locator("aside nav");
  const library = nav.locator('a[href="/library"]');
  const live = nav.locator('a[href="/live"]');
  await moveTo(page,760,455,240);
  const film = await startRecording(page,clip);
  async function holdUntil(second) {
    await page.waitForTimeout(Math.max(0,second*1000-film.elapsed()*1000));
  }
  film.mark("Apex Components home");
  await holdUntil(2.2);
  await clickOn(page,library,{ms:500,pause:100});
  const rows = page.locator('[data-tour="library-list"] tbody tr');
  await rows.first().waitFor();
  film.mark("Apex Library, indexed sources", {line: (await rows.first().innerText()).slice(0,110)});
  const tab = page.getByRole("button", {name:/Camera clips/i}).or(page.getByRole("tab", {name:/Camera clips/i})).first();
  if (await tab.count()) {
    await holdUntil(5.9);
    await clickOn(page,tab,{ms:460,pause:90});
    await rows.first().waitFor();
    film.mark("Camera clips tab selected", {line:(await rows.first().innerText()).slice(0,150)});
  }
  await holdUntil(10.3);
  await clickOn(page,live,{ms:500,pause:100});
  const add = page.locator('[data-tour="live-add-sample"]');
  await add.waitFor();
  film.mark("Live open, sample camera control ready");
  const qr=page.getByText("Scan with any phone.",{exact:false}).first();
  if (await qr.count()){
    const box = await qr.boundingBox();
    if (box) await moveTo(page,box.x+box.width*.4,box.y+box.height*.4,600);
  }
  await holdUntil(15.85);
  const box=await add.boundingBox();
  if (box) await moveTo(page,box.x+box.width*.55,box.y+box.height*.54,650);
  film.mark("Cursor on Add sample feed");
  await holdUntil(18.35);
  await film.stop();
} finally { await browser.close(); }
await encode(clip);
