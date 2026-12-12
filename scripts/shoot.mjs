// Headless screenshot helper: node scripts/shoot.mjs <url> <outPrefix> [preset...]
import { chromium } from "playwright";
const [url, prefix, ...presets] = process.argv.slice(2);
const layers = (process.env.LAYERS ?? "").split(",").filter(Boolean); // e.g. LAYERS=heat:1,tests:1
const browser = await chromium.launch({ args: process.env.GPU ? ["--use-gl=angle", "--use-angle=metal", "--ignore-gpu-blocklist", "--enable-gpu"] : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }); // GPU=1 uses real Metal; DPR=2 for retina shots
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: Number(process.env.DPR ?? 1) });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
await page.goto(url);
await page.waitForFunction(() => window.__city?.ready, null, { timeout: 30000 });
await page.waitForTimeout(1200);
for (const [fn, arg] of JSON.parse(process.env.CALLS ?? "[]")) await page.evaluate(([fn, arg]) => window.__cityApi[fn](arg), [fn, arg]);
for (const sel of (process.env.CLICK ?? "").split("|").filter(Boolean)) await page.click(sel); // CLICK='#deps summary|...'
for (const l of layers) { const [k, v] = l.split(":"); await page.evaluate(([k, v]) => window.__cityApi.layer(k, v === "1"), [k, v]); }
for (const p of presets.length ? presets : ["overview"]) {
  await page.evaluate((p) => {
    const { camera, controls, bounds, focus } = window.__cityApi;
    if (p.startsWith("go:")) { window.__cityApi.go(p.slice(3)); return; }
    if (p.startsWith("focus:")) { const [id, d] = p.slice(6).split("@"); focus(id, d ? Number(d) : 0); return; }
    const cx = bounds.x + bounds.w / 2, cz = bounds.z + bounds.d / 2, s = Math.max(bounds.w, bounds.d);
    const P = {
      overview: [cx - s * 0.42, s * 0.58, cz + s * 0.7, cx, 0, cz],
      street: [cx - s * 0.5, s * 0.16, cz + s * 0.55, cx - s * 0.2, 4, cz + s * 0.05],
      top: [cx, s * 1.3, cz + 0.01, cx, 0, cz],
    }[p] ?? null;
    if (P) { camera.position.set(P[0], P[1], P[2]); controls.target.set(P[3], P[4], P[5]); controls.update(); }
  }, p);
  await page.waitForTimeout(p.startsWith("go:") ? 1800 : 500);
  await page.screenshot({ path: `${prefix}-${p.replace(/[^a-z0-9]+/gi, "_")}.png` });
  console.log("wrote", p);
}
console.log("page errors:", errors.length ? errors : "none");
await browser.close();
