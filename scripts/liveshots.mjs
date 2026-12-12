// node scripts/liveshots.mjs <repoCopy> <outPrefix> : edits a COPY of a repo and screenshots the live reaction.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs"; import path from "node:path";
const [repo, prefix] = process.argv.slice(2);
const port = 4188;
const srv = spawn("npx", ["tsx", "src/cli.ts", repo, "--no-open", `--port=${port}`], { stdio: "inherit" });
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
  await new Promise((r) => setTimeout(r, 9000));
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
  await page.goto(`http://localhost:${port}`);
  await page.waitForFunction(() => window.__city?.ready, null, { timeout: 40000 });
  await page.waitForSelector("#loading", { state: "detached", timeout: 20000 });
  await page.waitForFunction(() => document.getElementById("live")?.textContent?.includes("live"));
  const target = "pra/engine/parse.py";
  await page.evaluate((t) => window.__cityApi.focus(t, 70), target);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${prefix}-0before.png` });
  // edit: append lots of branching code to an existing file; add a new file next to it; delete another
  fs.appendFileSync(path.join(repo, target), "\n\n" + "def _live_probe(x):\n    # TODO: live-probe\n" + Array.from({ length: 60 }, (_, i) => `    if x == ${i}:\n        return ${i}\n`).join("") + "    return -1\n");
  fs.writeFileSync(path.join(repo, "pra/engine/live_new.py"), Array.from({ length: 40 }, (_, i) => `def n${i}(a):\n    return a + ${i}\n`).join("\n"));
  fs.rmSync(path.join(repo, "pra/errors.py"));
  await page.waitForFunction(() => window.__cityApi.slot("pra/engine/live_new.py"), null, { timeout: 30000 });
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${prefix}-1rising.png` });
  await page.evaluate(() => window.__cityApi.focus("pra/errors.py", 70));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${prefix}-2crumble.png` });
  await page.evaluate(() => window.__cityApi.focus("pra/engine/parse.py", 70));
  await page.waitForTimeout(4500);
  await page.screenshot({ path: `${prefix}-3settled.png` });
  console.log("slot parse:", await page.evaluate(() => window.__cityApi.slot("pra/engine/parse.py")));
} finally { await browser.close(); srv.kill("SIGTERM"); }
