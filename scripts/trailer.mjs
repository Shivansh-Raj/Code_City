// node scripts/trailer.mjs <city-url> <frames-dir> [fps=30] [width=1280] [height=720] [dpr=1]
// Records a trailer from the REAL running city: deterministic frames (fake clock, one 1/fps step per frame), real GPU.
// Every caption is a statement about this repo's actual analysis; numbers are read from the page, never typed in.
import { chromium } from "playwright";
import fs from "node:fs";
const [url, dir, fpsA, wA, hA, dprA] = process.argv.slice(2);
const FPS = Number(fpsA ?? 30), W = Number(wA ?? 1280), H = Number(hA ?? 720), DPR = Number(dprA ?? 1);
fs.mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=metal", "--ignore-gpu-blocklist", "--enable-gpu"] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(url);
await page.waitForFunction(() => window.__city?.ready, null, { timeout: 60000 });
// pre-compute time travel (server side, real analysis of sampled commits) before the clock is frozen
await page.click("#ttbtn");
await page.waitForFunction(() => !document.getElementById("ttslider").disabled, null, { timeout: 600000 });
await page.evaluate(() => window.__timeTravel.goto(Number(document.getElementById("ttslider").max)));
await page.waitForTimeout(1500);
await page.click("#ttbtn"); // close the bar again
await page.waitForTimeout(500);

// overlay: captions + title, and a "clean" mode that hides the panels for the beauty shots
await page.addStyleTag({ content: `
  body.clean .panel, body.clean #minimap, body.clean #fps, body.clean #toasts{opacity:0!important;pointer-events:none!important;transition:none!important}
  body.showhud #hud{opacity:1!important}
  body.showtt #tt{opacity:1!important}
  #cap{position:fixed;left:0;right:0;bottom:7%;text-align:center;z-index:99;pointer-events:none;font:600 ${Math.round(H * 0.042)}px/1.25 system-ui,-apple-system,sans-serif;color:#fff;text-shadow:0 2px 18px #000,0 0 6px #000;letter-spacing:.01em;padding:0 6%}
  #cap small{display:block;margin-top:.35em;font-weight:500;font-size:.58em;color:#9fd8ff}
  #title{position:fixed;inset:0;z-index:98;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none;color:#fff;font-family:system-ui,-apple-system,sans-serif;text-align:center}
  #title h1{margin:0;font-size:${Math.round(H * 0.14)}px;letter-spacing:.18em;font-weight:800;text-shadow:0 0 40px #38bdf8aa,0 4px 24px #000}
  #title h1 span{color:#67e8f9}
  #title p{margin:.6em 0 0;font-size:${Math.round(H * 0.037)}px;color:#cfe4ff;text-shadow:0 2px 14px #000}
  #fade{position:fixed;inset:0;background:#000;z-index:100;pointer-events:none}
` });
await page.evaluate(() => {
  document.body.classList.add("clean");
  for (const id of ["cap", "title", "fade"]) { const d = document.createElement("div"); d.id = id; document.body.appendChild(d); }
});
const info = await page.evaluate(() => {
  const g = window.__city.graph ?? null;
  return { repo: document.querySelector("#hud h1")?.childNodes[0]?.textContent?.trim() ?? "" };
});
console.log("repo:", info.repo);
await page.clock.install(); // from here on time only moves when we say so
const cam = (p, t) => page.evaluate(([p, t]) => { const { camera, controls } = window.__cityApi; camera.position.set(p[0], p[1], p[2]); controls.target.set(t[0], t[1], t[2]); controls.update(); }, [p, t]);
const set = (id, html, op = 1) => page.evaluate(([id, html, op]) => { const e = document.getElementById(id); e.innerHTML = html; e.style.opacity = op; }, [id, html, op]);
const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
const lerp = (a, b, k) => a + (b - a) * k;
const mix = (A, B, k) => A.map((v, i) => lerp(v, B[i], k));
const B = await page.evaluate(() => window.__cityApi.bounds);
const cx = B.x + B.w / 2, cz = B.z + B.d / 2, S = Math.max(B.w, B.d);
let n = 0;
const shot = async () => { await page.screenshot({ path: `${dir}/${String(n++).padStart(5, "0")}.jpg`, type: "jpeg", quality: 93 }); };
const tick = async () => { await page.clock.runFor(1000 / FPS); await shot(); };
const fade = (v) => page.evaluate((v) => (document.getElementById("fade").style.opacity = v), v);
const caption = async (t1, t2 = "", top = false) => { await page.evaluate((top) => { const c = document.getElementById("cap"); c.style.bottom = top ? "auto" : "7%"; c.style.top = top ? "6%" : "auto"; }, top); await set("cap", t1 + (t2 ? `<small>${t2}</small>` : "")); };
const orbit = (k, r, h, a0, da) => { const a = a0 + da * k; return [cx + Math.cos(a) * S * r, S * h, cz + Math.sin(a) * S * r]; };
const secs = (s) => Math.round(s * FPS);

// ---- 1. title over a slow orbit ----
await set("title", `<h1>CODE <span>CITY</span></h1><p>your repository, as a living night city</p>`);
for (let i = 0, N = secs(4); i < N; i++) {
  const k = i / N; await cam(orbit(k, 0.78, 0.62, 0.9, 0.5), [cx, 0, cz]);
  await fade(String(Math.max(0, 1 - i / secs(0.8)))); if (i > secs(3)) await set("title", `<h1>CODE <span>CITY</span></h1><p>your repository, as a living night city</p>`, 1 - (i - secs(3)) / secs(1));
  await tick();
}
await set("title", "", 0);
// ---- 2. every file a building, every function a window ----
await caption("Every file is a building.", "Every function is a window. Every import is a road.");
for (let i = 0, N = secs(6); i < N; i++) { const k = ease(i / N); await cam(mix(orbit(0.2, 0.78, 0.62, 0.9, 0.5), [cx - S * 0.28, S * 0.075, cz + S * 0.34], k), mix([cx, 0, cz], [cx - S * 0.12, 2, cz + S * 0.05], k)); await tick(); }
await caption("");
// ---- 3. risk ----
await page.evaluate(() => document.getElementById("heatbtn").click());
await caption("Amber and red mean exactly one thing: risk.", "From churn, complexity, size and secrets. Nothing else glows.");
for (let i = 0, N = secs(5.5); i < N; i++) { const k = i / N; await cam(mix([cx - S * 0.4, S * 0.5, cz + S * 0.62], [cx + S * 0.3, S * 0.46, cz + S * 0.6], ease(k)), [cx, 0, cz]); await tick(); }
await page.evaluate(() => document.getElementById("heatbtn").click());
await caption("");
// ---- 4. request trace ----
await page.evaluate(() => { document.querySelector('#tabs button[data-tab="trace"]')?.click(); });
await caption("Follow a request through the code.", "A pulse hops file to file along the static call graph. Unknown hops are shown as unknown, never invented.");
const entry = await page.evaluate(() => { const r = [...document.querySelectorAll('#trace [data-e]')].find((e) => !e.classList.contains("off")); if (!r) return null; r.click(); return r.textContent; });
console.log("trace entry:", entry);
// show only the first 3 hops (building to building), slowly: the fake clock runs the tracer 4x faster than its nominal speed, so 0.125 here = 2 s per hop on screen. Camera frames exactly those buildings.
const frame = await page.evaluate(() => {
  const { tracer, slot } = window.__cityApi; tracer.pause(); tracer.seek(0); tracer.setSpeed(0.125);
  const hops = tracer.hops().slice(0, 3), ids = new Set();
  for (const h of hops) { ids.add(h.fromFile); if (h.kind === "exact" || h.kind === "inferred") ids.add(h.toFile); }
  const rs = [...ids].map((id) => slot(id)?.rect).filter(Boolean);
  const x0 = Math.min(...rs.map((r) => r.x)), x1 = Math.max(...rs.map((r) => r.x + r.w)), z0 = Math.min(...rs.map((r) => r.z)), z1 = Math.max(...rs.map((r) => r.z + r.d));
  return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, ext: Math.max(x1 - x0, z1 - z0), hops: hops.map((h) => `${h.fromFile} -> ${h.kind === "external" ? h.ext : h.toFile} [${h.kind}] ${h.name}`) };
});
console.log("trace frame:", JSON.stringify(frame));
const E = Math.max(frame.ext, S * 0.09) * 1.7;
await caption("Follow a request through the code.", "A pulse hops file to file along the static call graph. Unknown hops are shown as unknown, never invented.");
await page.evaluate(() => window.__cityApi.tracer.restart());
let paused = false;
for (let i = 0, N = secs(8.5); i < N; i++) {
  const k = i / N, a = 0.75 + 0.16 * k;
  await cam([frame.cx + Math.cos(a) * E * 1.2, E * 1.15, frame.cz + Math.sin(a) * E * 1.35], [frame.cx, E * 0.18, frame.cz]);
  if (i % 15 === 0) console.log("trace t=" + (i / FPS).toFixed(1), JSON.stringify(await page.evaluate(() => window.__cityApi.tracer.state)));
  if (!paused && (await page.evaluate(() => window.__cityApi.tracer.state.index)) >= 3) { await page.evaluate(() => window.__cityApi.tracer.pause()); paused = true; }
  await tick();
}
await page.evaluate(() => document.querySelector('#trace [data-a="stop"]')?.click());
await caption("");
// ---- 5. blast radius ----
const blastInfo = await page.evaluate(async () => {
  // the most-imported product file, from the real graph already loaded in the page
  const r = await fetch("/api/graph").then((x) => x.json());
  const f = r.nodes.filter((n) => n.kind === "file" && !n.archive && n.role !== "tests").sort((a, b) => (b.metrics.fanIn ?? 0) - (a.metrics.fanIn ?? 0))[0];
  window.__cityApi.select(f.id); window.__cityApi.go(f.id);
  return { id: f.id, fanIn: f.metrics.fanIn };
});
console.log("blast target:", blastInfo);
await page.evaluate(() => document.getElementById("blastbtn")?.click());
const blastCam0 = await page.evaluate(() => window.__cityApi.camera.position.toArray()), blastT0 = await page.evaluate(() => window.__cityApi.controls.target.toArray());
const blastN = await page.evaluate(() => document.getElementById("toasts")?.textContent ?? "");
console.log("blast toast:", blastN);
const m = /(\d+)/.exec(blastN);
await caption(m ? `Select a file: ${m[1]} files depend on it.` : "Select a file to see its blast radius.", "Everything that would be affected by a change lights up. The rest goes dark.");
for (let i = 0, N = secs(6); i < N; i++) { const k = ease(i / N); await cam(mix(blastCam0, [cx - S * 0.42, S * 0.5, cz + S * 0.62], Math.min(1, k * 1.6)), mix(blastT0, [cx, 0, cz], Math.min(1, k * 1.6))); await tick(); }
await page.evaluate(() => { window.__cityApi.select(null); });
await page.evaluate(() => document.getElementById("blastbtn")?.click());
await caption("");
// ---- 6. time travel ----
await page.evaluate(() => { document.body.classList.add("showtt"); document.getElementById("ttbtn").click(); });
for (let i = 0; i < secs(1); i++) await tick();
await caption("Scrub through the repo's history.", "From an empty city to today, straight from git.", true);
await cam([cx - S * 0.42, S * 0.58, cz + S * 0.7], [cx, 0, cz]);
await page.evaluate(() => window.__timeTravel.goto(0));
for (let i = 0; i < secs(2.2); i++) await tick();
const total = await page.evaluate(() => document.getElementById("ttslider").max);
for (let k = 1; k <= Number(total); k++) {
  await page.evaluate((k) => window.__timeTravel.goto(k), k);
  for (let i = 0; i < Math.round(secs(8) / Number(total)); i++) await tick();
}
for (let i = 0; i < secs(1.5); i++) await tick();
await page.evaluate(() => document.body.classList.remove("showtt"));
await caption("");
// ---- 7. end card ----
await set("title", `<h1>CODE <span>CITY</span></h1><p>Point it at any repo. Read-only, local, nothing invented.</p><p style="margin-top:1.4em;color:#67e8f9">github.com/Shivansh-Raj/Code_City</p>`);
for (let i = 0, N = secs(5); i < N; i++) { const k = i / N; await cam(orbit(k, 0.8, 0.6, 1.4, 0.35), [cx, 0, cz]); await fade(String(Math.max(0, (i - secs(4)) / secs(1)))); await tick(); }
console.log("frames:", n, "errors:", errors);
await browser.close();
