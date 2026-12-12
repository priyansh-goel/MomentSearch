import {clickOn, encode, launch, moveTo, startRecording} from './lib.mjs';

const mode = process.env.CAPTURE_PART || 'inquiry';
const api = process.env.CAPTURE_API || 'http://127.0.0.1:18891';
const consoleUrl = 'http://localhost:3100';
const video = process.env.CAPTURE_VIDEO_ID;
const account = 'acct_01M9GDEWBMKRN9R526JZW2R8WS';
const question = 'What is the person holding, and what else is on the desk?';
const auth = await fetch(api + '/v1/console/session', {
  method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({account_id:account}),
});
if (!auth.ok) throw Error('Private console session unavailable: ' + auth.status);
const session = await auth.json();
const {browser, context} = await launch();
const page = await context.newPage();
await page.setViewportSize({width:1280,height:720});
const done = [];
const pause = t => page.waitForTimeout(t);
async function take(suffix, fn) {
  const name = 'film-jury-alertproof-' + suffix;
  const recording = await startRecording(page,name);
  await fn(recording);
  await recording.stop();
  done.push(name);
}
async function center(el) {
  await el.evaluate(node => node.scrollIntoView({behavior:'smooth',block:'center'}));
  await pause(500);
}
async function point(el) {
  const b = await el.boundingBox();
  if (b) await moveTo(page,b.x+b.width*0.63,b.y+b.height*0.53,380);
}
async function clean() {
  await page.addStyleTag({content:'nextjs-portal{display:none!important}'});
}
try {
  await page.addInitScript(s => {
    sessionStorage.setItem('momentsearch:session',JSON.stringify(s));
    localStorage.setItem('momentsearch:session',JSON.stringify(s));
  },session);
  await context.routeWebSocket(/:8000|\/ws\//, ws => ws.close());
  await context.route('**/*',async route => {
    const url = new URL(route.request().url());
    if (url.port==='8000' || (url.port==='3100' && url.pathname.startsWith('/api/'))) {
      const endpoint = url.port==='8000'?url.pathname:url.pathname.slice(4);
      // Navigating the real browser request retains SSE streaming and media range responses.
      return route.continue({url:api+endpoint+url.search});
    }
    if (['localhost','127.0.0.1'].includes(url.hostname)) return route.continue();
    return route.abort();
  });

  if(mode==='meter') {
    await page.goto(consoleUrl+'/billing/ledger',{waitUntil:'domcontentloaded'});
    await clean();
    const live = page.getByRole('button',{name:'Live',exact:true});
    await live.waitFor();
    await take('meter',async film => {
      film.mark('Billing usage ledger');
      await pause(1200);await clickOn(page,live,{ms:430,pause:120});
      const row = page.locator('tbody tr').filter({hasText:/Camera 1: last 0\.4 min/}).first();
      await row.waitFor({timeout:8000});await center(row);film.mark('Live minutes filter and Camera 1 row');
      console.log('ROW',await row.innerText());
      await pause(2200);await clickOn(page,row.locator('td').first(),{ms:480,pause:120});
      const drawer = page.getByRole('dialog');
      await drawer.getByText('Sent to Stripe',{exact:true}).waitFor();film.mark('usage ledger shows historical camera event acknowledged by Stripe');
      console.log('METER',await drawer.innerText());
      await point(drawer.getByText('Sent to Stripe',{exact:true}));await pause(3000);
      const meter = drawer.getByText('live_minutes',{exact:true});
      await point(meter);await pause(2000);
    });
  } else {
    if (!video) throw Error('CAPTURE_VIDEO_ID is required');
    await page.goto(consoleUrl+'/library/'+video,{waitUntil:'domcontentloaded'});
    await clean();
    const askLink=page.getByRole('link',{name:'Ask about this video',exact:true});
    await askLink.waitFor({timeout:30000});
    const heading=await page.locator('main h1').first().innerText();
    if (process.env.CAPTURE_ANSWER_ID) {
      await page.goto(consoleUrl+'/ask?history='+process.env.CAPTURE_ANSWER_ID,{waitUntil:'domcontentloaded'});await clean();
    } else await take('question',async film => {
      film.mark('Saved Camera 1 source in library');await pause(1300);
      await clickOn(page,askLink,{ms:400,pause:100});
      const field=page.getByRole('textbox',{name:'Question',exact:true});await field.waitFor();
      film.mark('Ask is scoped to the saved Camera 1 recording');await pause(800);
      await clickOn(page,field,{ms:280,pause:100});await field.pressSequentially(question,{delay:47});
      film.mark('visual question written');await pause(1200);
      await clickOn(page,page.locator('[data-tour="workspace-query"]').getByRole('button',{name:'Ask',exact:true}),{ms:430,pause:100});
      film.mark('submitted');await pause(900);
    });
    const receipt = page.locator('[data-tour="ask-receipt"]').first();
    const answer = page.locator('[data-tour="ask-answer"]').first();
    await answer.waitFor({timeout:160000});
    const sourceLink = page.getByRole('link',{name:heading,exact:true}).last();
    if(!(await sourceLink.getAttribute('href')).endsWith(video)) throw Error('Answer points at a different source');
    console.log('SOURCE',video,heading,'ANSWER',await answer.innerText());
    await center(answer);
    await take('answer',async film=>{
      film.mark('Answer with named objects, citation and billed question');
      await pause(3000);
      const cite=page.getByTitle('Play clip 1 at the exact second').first();
      if(await cite.count()) await clickOn(page,cite,{ms:500,pause:150});
      else await clickOn(page,page.getByRole('button',{name:'Play moment 1'}),{ms:500,pause:150});
      await page.waitForFunction(()=>[...document.querySelectorAll('main video')].some(v=>!v.paused&&v.readyState>=2));
      film.mark('Citation opens and plays the same original camera footage');await pause(4500);
      await point(sourceLink);await pause(2300);
    });
    const toggle=receipt.getByRole('button',{name:/Receipt/});
    await center(toggle);
    await take('receipt',async film=>{
      await pause(900);await clickOn(page,toggle,{ms:420,pause:100});
      await receipt.getByText('Retrieval',{exact:true}).waitFor();await center(receipt);
      film.mark('Itemized question receipt');console.log('RECEIPT',await receipt.innerText());
      await point(receipt.getByText('Retrieval',{exact:true}));await pause(2100);
      await point(receipt.getByText('Answer',{exact:true}));await pause(2800);
    });
    const exportButton=page.getByRole('button',{name:'Export clip',exact:true}).last();
    if(await exportButton.count()) {
      await center(exportButton);
      await take('export',async film=>{
        await pause(1000);await clickOn(page,exportButton,{ms:420,pause:100});
        film.mark('Request MP4 export from cited moment');
        await pause(2000);
        const toastAction=page.getByRole('button',{name:'View clips',exact:true});
        if(await toastAction.isVisible()) await clickOn(page,toastAction,{ms:320,pause:90});
        if(!(page.url().includes('/clips'))) {
          await page.goto(consoleUrl+'/clips',{waitUntil:'domcontentloaded'});await clean();
        }
        const row = page.locator('main').getByText(heading,{exact:false}).first();
        await row.waitFor({timeout:30000});
        console.log('EXPORT', (await page.locator('main').innerText()).slice(0,750));
        const exactRow=page.locator('tbody tr').filter({hasText:heading}).first();
        await clickOn(page,exactRow.locator('td').first(),{ms:450,pause:100});
        const detail=page.getByRole('dialog');await detail.waitFor();film.mark('Exported clip panel opens');
        const player=detail.locator('video');
        if(await player.count()) {await player.evaluate(async v=>{v.muted=true;await v.play();});film.mark('Exported MP4 is playing');await pause(3800);}
        const download=page.getByRole('link',{name:/download/i}).first();
        const downloadButton=page.getByRole('button',{name:/Download/i}).first();
        const action=await download.count()?download:downloadButton;
        if(await action.count()){await point(action);film.mark('Export available');}
        await pause(3000);
      });
    }
  }
} finally {
  await browser.close();
  await Promise.all(done.map(name=>encode(name)));
}
