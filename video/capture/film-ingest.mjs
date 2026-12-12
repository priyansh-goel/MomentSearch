import { CONSOLE, clickOn, encode, launch, startRecording } from "./lib.mjs";

const { browser, context } = await launch();
const clip = "film-ingest";
try {
  const page = await context.newPage();
  await page.goto(CONSOLE + "/demo/start?tour=0&company=ottplay");
  await page.getByRole("heading", { name: "OTTplay", exact: true }).waitFor();
  await page.locator('aside nav a[href="/library"]').click();
  await page.locator('[data-tour="library-list"] tbody tr').first().waitFor();
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.waitForTimeout(750);
  const add = page.getByRole("button", { name: "Add video", exact: true }).first();
  const recording = await startRecording(page, clip);
  await page.waitForTimeout(3100);
  await clickOn(page, add, { ms: 650, pause: 160 });
  await page.waitForTimeout(3750);
  await recording.stop();
} finally {
  await browser.close();
}
await encode(clip);
