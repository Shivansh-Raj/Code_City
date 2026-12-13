// node scripts/cmpshot.mjs <url> <out.png> <frameA> <frameB> : time travel to B, compare with A, highlight, screenshot (GPU=1 for Metal)
import { chromium } from "playwright";
const [url, out, a, b] = process.argv.slice(2);
const browser = await chromium.launch({ args: process.env.GPU ? ["--use-gl=angle", "--use-angle=metal", "--enable-gpu"] : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: Number(process.env.DPR ?? 1) });
await page.goto(url);
await page.waitForSelector("#loading", { state: "detached", timeout: 40000 });
await page.waitForTimeout(800);
await page.click("#ttbtn");
await page.waitForFunction(() => !document.getElementById("ttslider").disabled, null, { timeout: 120000 });
await page.evaluate((b) => window.__timeTravel.goto(+b), b);
await page.waitForTimeout(4000);
await page.selectOption("#ttcmp", String(a));
await page.click("#ttcmpbtn");
await page.waitForTimeout(1500);
await page.screenshot({ path: out });
console.log(await page.textContent("#ttdiff"));
await browser.close();
