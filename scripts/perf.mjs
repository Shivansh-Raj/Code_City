// node scripts/perf.mjs <repo> [port] : serves a repo, loads it headless, reports load time + FPS (software GL => pessimistic).
import { chromium } from "playwright"; import { spawn } from "node:child_process";
const [repo, port = "4187"] = process.argv.slice(2);
const srv = spawn("npx", ["tsx", "src/cli.ts", repo, "--no-open", "--no-watch", `--port=${port}`], { stdio: ["ignore", "inherit", "inherit"] });
const browser = await chromium.launch({ args: process.env.GPU ? ["--use-gl=angle", "--use-angle=metal", "--ignore-gpu-blocklist", "--enable-gpu"] : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const out = {};
try {
  const t0 = Date.now();
  let ok = false; for (let i = 0; i < 120 && !ok; i++) { try { ok = (await fetch(`http://localhost:${port}/api/layout`)).ok; } catch {} if (!ok) await new Promise((r) => setTimeout(r, 1000)); }
  out.serverReadyMs = Date.now() - t0;
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const t1 = Date.now(); await page.goto(`http://localhost:${port}/?view=file`);
  await page.waitForFunction(() => window.__city?.ready, null, { timeout: 120000 }); out.loadToReadyMs = Date.now() - t1;
  out.renderer = await page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); const e = g.getExtension('WEBGL_debug_renderer_info'); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'n/a'; });
  out.buildings = await page.evaluate(() => window.__city.stats.buildings);
  const fps = () => page.evaluate(() => new Promise((res) => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t < 4000) requestAnimationFrame(f); else res(n / ((performance.now() - t) / 1000)); }; requestAnimationFrame(f); }));
  await page.waitForTimeout(1500);
  out.fpsDefault = +(await fps()).toFixed(1);
  await page.evaluate(() => window.__cityApi.layer("low", true)); await page.waitForTimeout(500);
  out.fpsLow = +(await fps()).toFixed(1);
  out.placeBuildingsMs = await page.evaluate(() => { const t = performance.now(); window.__cityApi.layer('cx', true); const a = performance.now() - t; window.__cityApi.layer('cx', false); return +a.toFixed(1); });
  await page.waitForTimeout(500); out.fpsAfterToggle = +(await fps()).toFixed(1);
  out.heapMB = await page.evaluate(() => Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576));
  console.log(JSON.stringify(out));
} finally { await browser.close(); srv.kill("SIGTERM"); }
