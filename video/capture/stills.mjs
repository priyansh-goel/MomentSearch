// Renders stills of MomentSearchDemo at the given frames (one bundle, many frames).
// Usage: node capture/stills.mjs <outDir> <frame> [frame...]
import path from "node:path";
import { bundle } from "@remotion/bundler";
import { renderStill, selectComposition } from "@remotion/renderer";

const [outDir, ...frames] = process.argv.slice(2);
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts") });
const composition = await selectComposition({ serveUrl, id: "MomentSearchDemo", inputProps: { music: false } });
for (const f of frames.map(Number)) {
  const output = path.join(outDir, `f${String(f).padStart(5, "0")}.png`);
  await renderStill({ serveUrl, composition, frame: f, output, scale: 0.5, inputProps: { music: false } });
  console.log(output);
}
