import {clickOn, encode, launch, moveTo, startRecording} from './lib.mjs';

const api = process.env.CAPTURE_API || 'http://127.0.0.1:18895';
const web = process.env.CONSOLE_URL || 'http://localhost:3100';
const account = process.env.CAPTURE_ACCOUNT || 'acct_01M9GDEWBMKRN9R526JZW2R8WS';
const video = process.env.CAPTURE_VIDEO_ID;
const history = process.env.CAPTURE_ANSWER_ID;
const question = process.env.CAPTURE_QUESTION || 'Where is the cup in relation to the papers on the table?';
const part = process.env.CAPTURE_PART || 'investigate';

if (!['localhost','127.0.0.1'].includes(new URL(api).hostname)) throw Error('A local capture API is required');
const login = await fetch(api+'/v1/console/session',{
  method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({account_id:account}),
});
if (!login.ok) throw Error('Cannot open private workspace: '+login.status);
const session = await login.json();
const {browser,context} = await launch();
const done = [];
const page = await context.newPage();
await page.setViewportSize({width:1152,height:648});
await page.addInitScript(s=>{
  const v = JSON.stringify(s);
  localStorage.setItem('momentsearch:session',v);
  sessionStorage.setItem('momentsearch:session',v);
},session);
await context.routeWebSocket(/:8000|\/ws\//,ws=>ws.close());
await context.route('**/*',async route=>{
  const u = new URL(route.request().url());
  if (u.port==='8000' || (u.port === new URL(web).port && u.pathname.startsWith('/api/'))) {
    const endpoint = u.port==='8000' ? u.pathname : u.pathname.substring(4);
    return route.continue({url:api+endpoint+u.search});
  }
  return ['127.0.0.1','localhost'].includes(u.hostname) ? route.continue() : route.abort();
});
const pause=t=>page.waitForTimeout(t);
const center=async target=>{
  await target.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await pause(300);
};
async function point(target) {
  const b=await target.boundingBox();
  if (b) await moveTo(page,b.x+b.width*.55,b.y+b.height*.48,380);
}
async function open(path) {
  await page.goto(web+path,{waitUntil:'domcontentloaded'});
  await page.addStyleTag({content:'nextjs-portal{display:none!important}'});
}
async function take(name,record) {
  const id='film-zero-proof-'+(process.env.CAPTURE_TAKE ? process.env.CAPTURE_TAKE+'-' : '')+name;
  const film=await startRecording(page,id);
  try { await record(film); } finally { await film.stop(); done.push(id); }
}
try {
  if (part==='meter') {
    await open('/billing/ledger');
    const live=page.getByRole('button',{name:'Live',exact:true});
    await live.waitFor();
    await take('meter',async film=>{
      film.mark('Usage ledger at native size'); await pause(1700);
      await clickOn(page,live,{ms:450,pause:150});
      const row=page.locator('tbody tr').filter({hasText:'Camera 3: minute 52'}).first();
      await row.waitFor(); await center(row);
      film.mark('Previous Camera 3, minute 52, quantity one and price one cent');
      console.log('METER ROW',await row.innerText()); await pause(2400);
      await clickOn(page,row.locator('td').first(),{ms:480,pause:120});
      const panel=page.getByRole('dialog');
      const sent=panel.getByText('Sent to Stripe',{exact:true});
      await sent.waitFor(); film.mark('Stripe sandbox event and invoice-period reconciliation');
      console.log('METER DETAIL',await panel.innerText());
      await point(sent); await pause(2800);
      await point(panel.getByText("In Stripe's meter summaries",{exact:true})); await pause(4100);
    });
  } else if (part==='check-download') {
    const heading=process.env.CAPTURE_VIDEO_TITLE;
    if (!heading) throw Error('CAPTURE_VIDEO_TITLE is required');
    await open('/clips');
    const row=page.locator('tbody tr').filter({hasText:heading}).first();
    await row.waitFor(); await clickOn(page,row.locator('td').first(),{ms:380,pause:100});
    const drawer=page.getByRole('dialog');
    const seek=drawer.getByRole('slider',{name:'Seek'});
    const videoEl=drawer.locator('video');
    await seek.waitFor();
    const range=Number(await seek.getAttribute('aria-valuemax'));
    const b=await seek.boundingBox();
    async function seekTo(second) {
      await moveTo(page,b.x+b.width*second/range,b.y+b.height/2,350);
      await page.mouse.click(b.x+b.width*second/range,b.y+b.height/2);
      await videoEl.evaluate(async v=>{if(v.seeking) await new Promise(done=>v.addEventListener('seeked',done,{once:true}));});
    }
    await seekTo(5.7);
    if(await drawer.getByRole('button',{name:'Play',exact:true}).isVisible()){
      await clickOn(page,drawer.getByRole('button',{name:'Play',exact:true}),{ms:280,pause:70});
    }
    await take('check-download',async film=>{
      film.mark('Native exported clip playing as the cup is lowered beside the papers');
      await pause(900); await seekTo(8.4);
      film.mark('Seek on the original 16-second clip to the cup and papers');
      await pause(380);
      await clickOn(page,drawer.getByRole('button',{name:'Pause',exact:true}),{ms:330,pause:70});
      const paused=await videoEl.evaluate(v=>({paused:v.paused,time:v.currentTime}));
      if(!paused.paused||paused.time<8||paused.time>11)throw Error('Wrong source position');
      film.mark('Paused with cup beside papers and pencil in hand',{sourceTime:paused.time});
      await pause(4800);
      const download=drawer.getByRole('button',{name:'Download MP4',exact:true});
      const response=page.waitForEvent('download',{timeout:12000});
      await clickOn(page,download,{ms:430,pause:130});
      const file=await response; await file.saveAs(process.env.CAPTURE_DOWNLOAD_FILE || '/tmp/ms-zero-film-downloaded.mp4');
      film.mark('Download MP4 succeeded; original range has arrived');
      await page.getByText('Downloaded again, free',{exact:true}).waitFor({timeout:5000});
      film.mark('Native same-day download confirmation');
      await pause(3900);
      const end=await videoEl.evaluate(v=>({paused:v.paused,time:v.currentTime}));
      if(!end.paused||Math.abs(end.time-paused.time)>.05)throw Error('Player did not preserve paused evidence');
      console.log('Verified held source time and receive',end.time,file.suggestedFilename());
    });
  } else if (part==='download') {
    const heading=process.env.CAPTURE_VIDEO_TITLE;
    if (!heading) throw Error('CAPTURE_VIDEO_TITLE must identify the actual saved source');
    await open('/clips');
    const row=page.locator('tbody tr').filter({hasText:heading}).first();
    await row.waitFor();
    await clickOn(page,row.locator('td').first(),{ms:440,pause:110});
    const drawer=page.getByRole('dialog');await drawer.waitFor();
    const link=drawer.getByRole('button',{name:'Download MP4',exact:true});
    await link.scrollIntoViewIfNeeded();
    await take('download',async film=>{
      film.mark('Exported file and download button at native browser scale');
      await pause(1700);
      const downloadWait=page.waitForEvent('download',{timeout:12000});
      await clickOn(page,link,{ms:480,pause:130});
      const file=await downloadWait;
      const path=process.env.CAPTURE_DOWNLOAD_FILE;
      if(path)await file.saveAs(path);
      film.mark('Browser successfully receives playable MP4');
      const toast=page.getByText('Downloaded again, free',{exact:true});
      await toast.waitFor({timeout:5000});film.mark('Same-day repeat download confirmation');
      console.log('VERIFIED DOWNLOAD',file.suggestedFilename());await pause(4300);
    });
  } else if (part==='trace') {
    if(!history)throw Error('CAPTURE_ANSWER_ID is required');
    await open('/ask?history='+history);
    const receipt=page.locator('[data-tour="ask-receipt"]').first();
    const toggle=receipt.getByRole('button',{name:/Receipt/});
    await toggle.waitFor({timeout:18000});
    await center(toggle);
    await take('billing-trace',async film=>{
      await pause(900);await clickOn(page,toggle,{ms:450,pause:100});
      const ledger=receipt.getByRole('link',{name:'View in ledger'});await ledger.waitFor();await center(receipt);
      film.mark('Verified question receipt with direct link to usage ledger');await pause(3200);
      await clickOn(page,ledger,{ms:420,pause:130});
      const retrieval=page.locator('tbody tr').filter({hasText:question}).filter({hasText:'Retrievals'}).first();
      await retrieval.waitFor({timeout:15000});await center(retrieval);
      film.mark('Question-specific retrieval row in real usage ledger');
      console.log('TRACE ROW',await retrieval.innerText());await pause(2400);
      await clickOn(page,retrieval.locator('td').first(),{ms:400,pause:100});
      const drawer=page.getByRole('dialog');await drawer.waitFor();
      film.mark('Fresh isolated event details show recorded status and exact source question');
      console.log('TRACE',await drawer.innerText());await pause(4800);
    });
  } else {
    if (!video) throw Error('CAPTURE_VIDEO_ID must identify the actual saved incident');
    await open('/library/'+video);
    const askLink=page.getByRole('link',{name:'Ask about this video',exact:true});
    await askLink.waitFor({timeout:30000});
    const heading=await page.getByRole('heading',{level:1}).first().innerText();
    console.log('SOURCE',heading,video);
    if (history) {
      await open('/ask?history='+history);
    } else {
      await take('question',async film=>{
        film.mark('Exact saved source in Library'); await pause(2100);
        await clickOn(page,askLink,{ms:430,pause:100});
        const input=page.getByRole('textbox',{name:'Question',exact:true});
        await input.waitFor();
        film.mark('New question scoped to the actual video'); await pause(500);
        await clickOn(page,input,{ms:330,pause:80});
        await input.pressSequentially(question,{delay:39});
        film.mark('Question fully entered'); await pause(1900);
        const ask=page.locator('[data-tour="workspace-query"]').getByRole('button',{name:'Ask',exact:true});
        await clickOn(page,ask,{ms:390,pause:100});
        film.mark('Question submitted');await pause(750);
      });
    }
    const answer=page.locator('[data-tour="ask-answer"]').first();
    await answer.waitFor({timeout:180000});
    const link=page.getByRole('link',{name:heading,exact:true}).last();
    if(!(await link.getAttribute('href')).endsWith(video)) throw Error('Cited video does not match incident');
    console.log('ANSWER',await answer.innerText());
    const receipt=page.locator('[data-tour="ask-receipt"]').first();
    await center(answer);
    await take('answer',async film=>{
      film.mark('Answer and matching Camera source are both visible'); await pause(2850);
      const cite=page.getByTitle('Play clip 1 at the exact second').first();
      if(await cite.count())await clickOn(page,cite,{ms:420,pause:100});
      else await clickOn(page,page.getByRole('button',{name:'Play moment 1',exact:true}),{ms:420,pause:100});
      await page.waitForFunction(()=>[...document.querySelectorAll('main video')].some(v=>!v.paused&&v.readyState>=2));
      film.mark('Source cited by answer playing with surrounding action');
      await pause(6900);
      await point(link); await pause(2700);
    });
    const toggle=receipt.getByRole('button',{name:/Receipt/});
    await center(toggle);
    await take('receipt',async film=>{
      await pause(1300); await clickOn(page,toggle,{ms:450,pause:100});
      const line=receipt.getByText('Retrieval',{exact:true}); await line.waitFor(); await center(receipt);
      film.mark('Exact question receipt shows retrieval, answer and total');
      console.log('RECEIPT',await receipt.innerText());
      await point(line); await pause(3400);
      await point(receipt.getByText('Answer',{exact:true})); await pause(2700);
      await point(receipt.getByRole('link',{name:'View in ledger'})); await pause(1800);
    });
    const exportClip=page.getByRole('button',{name:'Export clip',exact:true}).last();
    await center(exportClip);
    await take('export',async film=>{
      await pause(1300); await clickOn(page,exportClip,{ms:480,pause:100});
      film.mark('Export original cited interval'); await pause(1900);
      const toClips=page.getByRole('button',{name:'View clips',exact:true});
      if(await toClips.isVisible()) await clickOn(page,toClips,{ms:360,pause:100});
      if(!page.url().includes('/clips')) await open('/clips');
      const row=page.locator('tbody tr').filter({hasText:heading}).first();
      await row.waitFor(); await clickOn(page,row.locator('td').first(),{ms:420,pause:100});
      const detail=page.getByRole('dialog'); await detail.waitFor();
      console.log('EXPORTED',await detail.innerText());
      const player=detail.locator('video');
      await player.evaluate(async v=>{v.muted=true;await v.play();});
      film.mark('New exported MP4 playing in native clip details');
      await pause(6000);
      const download=detail.getByRole('button',{name:/Download/}).or(detail.getByRole('link',{name:/Download/})).first();
      if(await download.count()) await point(download);
      film.mark('Download original MP4');await pause(3000);
    });
  }
} finally {
  await browser.close();
  await Promise.all(done.map(n=>encode(n)));
}
