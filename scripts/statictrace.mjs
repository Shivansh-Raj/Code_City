// node scripts/statictrace.mjs <city.html> : open a static export from disk, run a trace, report errors
import { chromium } from "playwright";
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto("file://" + process.argv[2]);
await page.waitForSelector("#loading", { state: "detached", timeout: 60000 });
await page.click("button[data-tab=trace]");
await page.click("#trace [data-e]:not(.off)");
await page.click("button[data-a=play]");
console.log("hops", await page.locator("#trace .hop").count(), "errors", JSON.stringify(errors));
await browser.close();
