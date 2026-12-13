import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { LiveCity } from "../src/live/live.js";
import { startServer } from "../src/server.js";
import { makeRepo, rm } from "./helpers.js";

const hasDist = fs.existsSync(path.resolve("web/dist/index.html"));
describe.skipIf(!hasDist)("request trace tab", () => {
  let browser: Browser, stop: () => Promise<void>, url = "", repo = "";
  beforeAll(async () => {
    repo = makeRepo({
      "app/__init__.py": "",
      "app/web.py": "from app.service import handle\nimport requests\n\n@app.get('/items')\ndef list_items():\n    r = handle(1)\n    requests.get('http://x')\n    fns[0](r)\n    return r\n",
      "app/service.py": "from app.util import clean\n\ndef handle(x):\n    return clean(x)\n",
      "app/util.py": "def clean(v):\n    return v\n",
    });
    const city = new LiveCity(new RepoAnalyzer(repo)); city.init();
    const s = await startServer(city, 4231); url = s.url; stop = () => s.close();
    browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  }, 60000);
  afterAll(async () => { await browser?.close(); await stop?.(); if (repo) rm(repo); });

  it("lists entry points, steps hop by hop with file:line, marks unknown and external hops, and clears", async () => {
    const page = await (await browser.newContext({ viewport: { width: 1000, height: 640 } })).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url);
    await page.waitForSelector("#loading", { state: "detached", timeout: 30000 });
    await page.click("button[data-tab=trace]");
    expect(await page.locator("#trace [data-e]").count()).toBeGreaterThan(0);
    await page.click("#trace [data-e]");
    await page.click("button[data-a=play]"); // pause: the first click started playback
    const rows = page.locator("#trace .hop");
    expect(await rows.count()).toBe(4); // handle, clean, requests.get, <computed> in source order
    const text = await rows.allInnerTexts();
    expect(text.join("\n")).toContain("handle");
    expect(text.join("\n")).toMatch(/web\.py:6/);
    expect(await page.locator("#trace .hop.unknown").count()).toBe(1);
    expect(await page.locator("#trace .hop.external").count()).toBe(1);
    await page.click("button[data-a=next]"); await page.click("button[data-a=next]");
    expect(await page.textContent("#trace .k:has-text('hop')")).toContain("hop 3 /");
    await page.click("button[data-a=stop]");
    expect(await page.locator("#trace .hop").count()).toBe(0);
    expect(errors).toEqual([]);
  }, 60000);
});
