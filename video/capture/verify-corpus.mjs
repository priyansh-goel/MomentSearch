/** Verify open-ended answers from Home, checked citations, history, and the company decision screen. */
import { askQuestion } from "./ask-check.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const companies = JSON.parse(await readFile(new URL("../../web/lib/company-workspaces.json", import.meta.url)));
const origin = process.env.DEMO_URL || "http://localhost:3100";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
page.setDefaultTimeout(90000);
const account = (slug, task = false) => page.goto(origin + "/demo/start?company=" + slug + "&tour=0" + (task ? "&task=1" : ""));
const report = page.getByTestId("corpus-answer");
const findings = report.getByTestId("corpus-finding");
const inspector = page.getByTestId("evidence-inspector");

async function readFromHome(company, q) {
  await account(company.slug);
  await page.getByRole("heading", { name: company.name, exact: true }).waitFor();
  await page.getByRole("textbox", { name: "Question", exact: true }).fill(q);
  const result = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/v1/ask"));
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  assert.equal((await result).status(), 200);
  await report.waitFor();
  await page.locator('[data-tour="ask-receipt"]').waitFor();
}
async function checkImage() {
  await inspector.locator("img").first().evaluate(img => img.decode());
}
async function checkClip() {
  await inspector.getByRole("button", {name:"Play evidence"}).click();
  await inspector.locator("video").evaluate(v => v.readyState >= 2 || new Promise((resolve,reject) => {
    v.addEventListener("loadeddata",resolve,{once:true}); v.addEventListener("error",reject,{once:true});
  }));
}
try {
  for (const c of companies.filter(c => !process.env.DEMO_COMPANY || c.slug === process.env.DEMO_COMPANY)) {
    const q = c.analysisPrompts[0];
    await readFromHome(c,q);
    const names = await findings.locator(":scope > strong").allTextContents();
    if (c.slug !== "indigo") {
      assert.ok(names.length, c.name+" needs grounded findings");
      await checkImage();
    }
    if (c.slug === "apex") {
      await report.getByRole("heading", {name:"Shift security handover"}).waitFor();
      assert.ok(await findings.first().getByText("Next shift", {exact:true}).isVisible());
      await checkClip();
      await report.getByTestId("save-brief").click();
      await report.getByRole("button", {name:"Handover saved"}).waitFor();
      await askQuestion(page,"Show my saved work");
      await page.getByTestId("saved-brief").first().click();
      await report.waitFor();
      await page.reload();
      await page.getByTestId("saved-brief").first().waitFor();
    }
    if (c.slug === "ottplay") {
      assert.ok(names.includes("Gully Boy") && names.includes("Jawan"));
      assert.ok(!names.includes("English Vinglish"));
      await checkClip();
    }
    if (c.slug === "indigo") {
      const source = JSON.parse(await readFile(new URL("../../server/momentsearch/assets/workspaces/operations/hkg-2026-11.json",import.meta.url)));
      const late = source.filter(s => s.event === "Departure" && s.actual_at && Date.parse(s.actual_at) > Date.parse(s.scheduled_at))
        .sort((a,b) => (Date.parse(b.actual_at)-Date.parse(b.scheduled_at))-(Date.parse(a.actual_at)-Date.parse(a.scheduled_at)) || a.operation_id.localeCompare(b.operation_id));
      assert.equal(await findings.count(), 5);
      await report.getByTestId("corpus-citation").first().click();
      await inspector.getByText("Inspect original record").click();
      assert.deepEqual(JSON.parse(await inspector.locator("pre").textContent()), late[0].raw);
      assert.equal(await inspector.getByRole("link",{name:"Open publisher source"}).getAttribute("href"),late[0].source_url);
      await report.getByTestId("save-brief").click();
      await report.getByRole("button",{name:"Review saved"}).waitFor();
      const {analysis: narrowed} = await askQuestion(page,"Which of those departed at least 15 minutes late?");
      assert.deepEqual(narrowed.groups[0].items.map(i=>i.seconds),late.slice(0,5).map(r=>(Date.parse(r.actual_at)-Date.parse(r.scheduled_at))/1000).filter(s=>s>=900));
      const {analysis: cause} = await askQuestion(page,"Does the log give a cause?");
      assert.equal(cause.count,narrowed.count);
      assert.ok(cause.groups[0].items.every(i=>i.reason.includes("no cause")));
      await askQuestion(page,"Show my saved work");
      await page.reload();
      await page.getByTestId("saved-brief").filter({hasText:"Delay review"}).first().click();
      await report.getByTestId("corpus-citation").first().click();
      await inspector.getByText("Inspect original record").click();
      assert.deepEqual(JSON.parse(await inspector.locator("pre").textContent()),late[0].raw);
      await page.goto(origin+"/library?view=logs");
      await page.getByRole("button",{name:"Hong Kong movements · November 2026"}).click();
      await page.getByText("Next records",{exact:true}).click();
      await page.getByText("Previous records",{exact:true}).waitFor();
      await page.getByText("Import an operations log",{exact:true}).click();
      const form=page.getByRole("region",{name:"Operations logs"});
      await form.getByLabel("Log name").fill("Hong Kong movements · November 2026");
      await form.getByLabel("Operations log file").setInputFiles({name:"hkg.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(source))});
      const upload=page.waitForResponse(r=>r.request().method()==="POST" && r.url().endsWith("/v1/workspace/operations-logs"));
      await form.getByRole("button",{name:"Import log",exact:true}).click();
      const accepted=await upload;
      assert.equal(accepted.status(),200);
      assert.equal((await accepted.json()).changed,0);
      await form.getByRole("status").getByText(/60 records read · 0 updated/).waitFor();
    }
    if (c.slug === "titan") {
      assert.deepEqual(names, ["Beyond Snack", "TagZ Foods", "The Healthy Binge", "VS Mani & Co"]);
      const snackTimes = [
        ["TagZ Foods", "sales", "3KeZdOVWSRQ", 309, /₹7 crore annual revenue run rate/],
        ["Beyond Snack", "sales", "A34PVSHpB4E", 391, /₹20.6 lakh in the month/],
        ["Beyond Snack", "ask", "A34PVSHpB4E", 227, /₹50 lakh for 2.5% equity/],
        ["TagZ Foods", "product", "3KeZdOVWSRQ", 239, /popped-potato-chip bags/],
      ];
      for (const [name,kind,key,start,detail] of snackTimes) {
        const finding = findings.filter({has:page.getByText(name,{exact:true})});
        const fact = finding.locator("[data-pitch-fact][data-kind="+kind+"]");
        assert.match(await fact.innerText(),detail);
        await fact.click();
        await inspector.locator("video").evaluate(v => v.readyState >= 2 || new Promise((ok,fail) => {
          v.addEventListener("loadeddata",ok,{once:true}); v.addEventListener("error",fail,{once:true});
        }));
        assert.equal(await inspector.getAttribute("data-source"),key);
        assert.equal(Number(await inspector.getAttribute("data-at")),start);
        const [time, end] = await inspector.locator("video").evaluate(v => [v.currentTime, Number(v.currentSrc.split(",").at(-1))]);
        assert.ok(time >= start - 0.2 && time <= end + 0.4, name + " " + kind + " seek");
      }
      await page.reload();
      await report.getByText(/₹7 crore annual revenue run rate/).first().waitFor();
      const narrowed = (await askQuestion(page,"Which of those asked for ₹50 lakh or less?")).analysis;
      assert.deepEqual(narrowed.groups.flatMap(g => g.items.map(i => i.entity)),["Beyond Snack","The Healthy Binge"]);
      assert.equal(narrowed.context_question,q);
      const dtcQuestion = c.analysisPrompts.find(prompt => /targeting DTC/i.test(prompt));
      await askQuestion(page,dtcQuestion);
      const sellers=report.getByRole("region",{name:"Brands selling directly to consumers",exact:true});
      const vendors=report.getByRole("region",{name:"Businesses serving DTC brands",exact:true});
      await sellers.getByText("Anja Health",{exact:true}).waitFor();
      await sellers.getByText("Manpacks",{exact:true}).waitFor();
      await vendors.getByText("Zaymo",{exact:true}).waitFor();
      await vendors.getByText("Klaviyo",{exact:true}).waitFor();
      assert.equal(await sellers.getByText("Zaymo",{exact:true}).count(),0);
      await findings.filter({has:page.getByText("FIGS",{exact:true})}).getByTestId("corpus-citation").first().click();
      await checkImage();
      assert.equal(await inspector.getAttribute("data-at"),"6");
      assert.match(await inspector.getByRole("link",{name:/Open original/}).getAttribute("href"),/#page=6$/);
      const active = await page.evaluate(async () => {
        const s=JSON.parse(sessionStorage.getItem("momentsearch:session"));
        const r=await fetch("/api/v1/console/state",{headers:{Authorization:"Bearer "+s.token}});
        return r.ok ? ((await r.json()).answers ?? []) : [];
      }).catch(()=>[]);
      const prior=active.find(a=>a.question===dtcQuestion && a.analysis);
      if (prior) await page.goto(origin+"/ask?history="+encodeURIComponent(prior.id));
      else { await page.reload(); await page.getByRole("button").filter({hasText:dtcQuestion}).last().click(); }
      await report.getByText("Zaymo",{exact:true}).waitFor();
      await page.goto(origin+"/library?view=documents");
      await page.getByTestId("library-documents").getByRole("link",{name:/FIGS/}).click();
      await inspector.locator("img").first().evaluate(img=>img.decode());
      assert.equal(await inspector.getAttribute("data-at"),"6");
    }
    if (c.slug === "makemytrip") {
      assert.ok(names.some(n=>n.includes("Bay View Patio")) && names.some(n=>n.includes("Lake View with Balcony")));
      assert.ok(!names.some(n=>n.includes("Pool View") || n.includes("FIGS")));
      await checkClip();
    }
    await page.goto(origin+"/ask");
    for (let i = 1; i < c.analysisPrompts.length; i++) {
      const q=c.analysisPrompts[i];
      if (c.slug === "titan" && /targeting DTC/i.test(q)) continue;
      const {analysis: answer} = await askQuestion(page,q);
      assert.ok(answer && answer.count > 0, q);
      await report.getByTestId("corpus-finding").first().waitFor();
      if (c.slug === "indigo" && answer.title === "Elapsed-time review") {
        const item=answer.groups[0].items[0];
        const ends=item.proof.map(id => answer.citations[id].record.video);
        assert.equal(ends.length,2);
        assert.equal(ends[0].id,ends[1].id);
        assert.equal(item.seconds,ends[1].offset_s-ends[0].offset_s);
        await report.getByTestId("corpus-citation").first().click();
        const v=inspector.locator("video");
        await v.evaluate(v=>v.readyState>=2 || new Promise((resolve,reject)=>{ v.onloadeddata=resolve;v.onerror=reject; }));
        assert.ok(Math.abs(await v.evaluate(v=>v.currentTime)-ends[0].offset_s)<1);
      }
      if (answer.kind === "scene_list" && q.includes("dance scenes")) {
        const rows = Object.values(answer.citations);
        assert.equal(answer.count,10);
        assert.equal(new Set(rows.map(r=>r.sequence_name)).size,10);
        assert.equal(new Set(rows.map(r=>r.entity)).size,10);
        assert.ok(rows.every(r=>r.local_playback && r.sequence_name && r.source_key!=="iPxDyoVg_DE"));
        for (const [n,row] of rows.entries()) {
          await report.getByRole("button",{name:new RegExp("^Play scene "+(n+1)+",")}).click();
          const player=inspector.locator("video");
          await player.evaluate(v=>v.readyState>=2 || new Promise((ok,fail)=>{v.onloadeddata=ok;v.onerror=fail;}));
          const time=await player.evaluate(v=>v.currentTime);
          assert.equal(await inspector.getAttribute("data-source"),row.source_key);
          assert.ok(time>=row.start_s-.2 && time<=row.end_s+.4);
        }
        const url=page.url();
        await page.reload();
        await report.getByRole("button",{name:/^Play scene 10,/}).waitFor();
        assert.equal(page.url(),url);
        const {analysis: tamil}=await askQuestion(page,"Which of those are Tamil?");
        assert.ok(tamil.count>0 && tamil.count<10);
        assert.ok(Object.values(tamil.citations).every(r=>r.context==="Tamil" && rows.some(item=>item.id===r.id)));
      }
      if(q.includes("pool access from a terrace")) {
        const items=answer.groups.flatMap(g=>g.items);
        assert.ok(items.some(i=>i.entity.includes("Meandering Pool Villa")));
        assert.ok(!items.some(i=>i.entity.includes("Grand Hyatt Goa · Pool View")));
      }
      if(q.includes("brands use subscriptions")) {
        const items=answer.groups.flatMap(g=>g.items.map(i=>i.entity));
        assert.ok(items.includes("Anja Health") && items.includes("Manpacks"));
      }
      if (c.slug === "titan" && (q.includes("₹50 lakh") || q.includes("their own website"))) {
        const manifest = JSON.parse(await readFile(new URL("../../server/momentsearch/assets/workspaces/titan.json", import.meta.url)));
        const expected = new Set();
        for (const source of manifest) for (const moment of source.moments) {
          const fact = moment.pitch_fact;
          if (q.includes("₹50 lakh") ? fact?.kind === "ask" && Number.isFinite(fact.amount_inr) && fact.amount_inr <= 5000000 : fact?.routes?.includes("own website"))
            expected.add(moment.entity || source.entity);
        }
        const items = answer.groups.flatMap(g => g.items);
        assert.deepEqual(new Set(items.map(i => i.entity)),expected);
        const kind = q.includes("₹50 lakh") ? "ask" : "channel";
        assert.ok(items.every(i => i.facts.some(f => f.kind === kind && answer.citations[f.evidence_id]?.local_playback)));
      }
      if(q.includes("train or railway")) {
        const items=answer.groups.flatMap(g=>g.items.map(i=>i.entity));
        assert.ok(items.includes("Laapataa Ladies") && !items.includes("2018"));
      }
    }
    console.log(c.name, names, c.analysisPrompts.length+" analytical questions passed");
  }
} finally {
  await browser.close();
}
