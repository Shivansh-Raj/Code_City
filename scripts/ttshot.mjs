// node scripts/ttshot.mjs <url> <outPrefix> <frameIndex...> : open time travel, jump to frames, screenshot (GPU=1 for Metal)
import { chromium } from "playwright";
const [url, prefix, ...frames] = process.argv.slice(2);
const browser = await chromium.launch({ args: process.env.GPU ? ["--use-gl=angle", "--use-angle=metal", "--enable-gpu"] : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: Number(process.env.DPR ?? 1) });
await page.goto(url);
await page.waitForSelector("#loading", { state: "detached", timeout: 40000 });
await page.waitForTimeout(800);
await page.click("#ttbtn");
await page.waitForFunction(() => !document.getElementById("ttslider").disabled, null, { timeout: 120000 });
for (const f of frames) {
  await page.evaluate((f) => window.__timeTravel.goto(+f), f);
  await page.waitForFunction((f) => window.__timeTravel.index() === +f, f, { timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${prefix}-f${f}.png` });
  console.log("frame", f, await page.evaluate(() => window.__city.stats.buildings), "buildings");
}
await browser.close();
