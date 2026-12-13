import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { LiveCity } from "../src/live/live.js";
import { startServer } from "../src/server.js";
import { makeRepo, rm } from "./helpers.js";

const hasDist = fs.existsSync(path.resolve("web/dist/index.html"));
const files: Record<string, string> = {};
for (let i = 0; i < 6; i++) files[`pkg/m${i}/a${i}.py`] = "def f():\n    return 1\n".repeat(i + 2);

/** Live updates in a real browser: edits animate in place, the camera is never reset. */
describe.skipIf(!hasDist)("live updates in the browser", () => {
  let browser: Browser, stop: () => Promise<void>, url = "", repo = "", city: LiveCity;
  beforeAll(async () => {
    repo = makeRepo(files);
    city = new LiveCity(new RepoAnalyzer(repo)); city.init(); city.start();
    const s = await startServer(city, 4198);
    url = s.url; stop = async () => { city.stop(); await s.close(); };
    browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  }, 60000);
  afterAll(async () => { await browser?.close(); await stop?.(); if (repo) rm(repo); });

  it("new file rises, edit grows a building, delete crumbles it; camera untouched", async () => {
    const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url);
    await page.waitForSelector("#loading", { state: "detached", timeout: 30000 });
    await page.waitForFunction(() => document.getElementById("live")?.textContent?.includes("live"));
    const cam0 = await page.evaluate(() => (window as any).__cityApi.camera.position.toArray());
    const b0 = await page.evaluate(() => (window as any).__city.stats.buildings);
    const h0 = await page.evaluate(() => (window as any).__cityApi.slot("pkg/m1/a1.py").tgtH);

    fs.writeFileSync(path.join(repo, "pkg/m1/new.py"), "def g():\n    return 2\n".repeat(30));
    fs.appendFileSync(path.join(repo, "pkg/m1/a1.py"), "def h():\n    return 3\n".repeat(200));
    fs.rmSync(path.join(repo, "pkg/m2/a2.py"));

    await page.waitForFunction(() => (window as any).__cityApi.slot("pkg/m1/new.py"), null, { timeout: 20000 });
    await page.waitForFunction(() => (window as any).__cityApi.slot("pkg/m2/a2.py") === null, null, { timeout: 20000 });
    const h1 = await page.evaluate(() => (window as any).__cityApi.slot("pkg/m1/a1.py").tgtH);
    expect(h1).toBeGreaterThan(h0);
    expect(await page.evaluate(() => (window as any).__city.stats.buildings)).toBe(b0); // +1 new, -1 deleted
    expect(await page.locator(".toast").count()).toBeGreaterThan(0);
    const cam1 = await page.evaluate(() => (window as any).__cityApi.camera.position.toArray());
    expect(cam1).toEqual(cam0);
    expect(errors).toEqual([]);
    await page.close();
  }, 90000);

  it("service view reloads itself after a change (no incremental animation there)", async () => {
    const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url + "?view=service");
    await page.waitForSelector("#loading", { state: "detached", timeout: 30000 });
    await page.waitForFunction(() => document.getElementById("live")?.textContent?.includes("reloads on change"), null, { timeout: 15000 });
    await page.evaluate(() => { (window as any).__marker = 1; });
    fs.writeFileSync(path.join(repo, "pkg/m3/svc_new.py"), "def k():\n    return 4\n".repeat(40));
    await page.waitForFunction(() => (window as any).__marker === undefined, null, { timeout: 20000 }); // page was reloaded
    await page.waitForSelector("#loading", { state: "detached", timeout: 30000 });
    expect(errors).toEqual([]);
    await page.close();
  }, 90000);

  it("repo-controlled names never become markup (toasts, tooltips, detail)", async () => {
    const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url);
    await page.waitForSelector("#loading", { state: "detached", timeout: 30000 });
    await page.waitForFunction(() => document.getElementById("live")?.textContent?.includes("live"));
    const evil = "<img src=x onerror=window.__pwn=1>.py";
    fs.writeFileSync(path.join(repo, "pkg/m4", evil), "def g():\n    return 1\n".repeat(20));
    await page.waitForFunction((id) => (window as any).__cityApi.slot(id), "pkg/m4/" + evil, { timeout: 20000 });
    await page.evaluate((id) => (window as any).__cityApi.select(id), "pkg/m4/" + evil);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as any).__pwn)).toBeUndefined();
    expect(await page.locator(".toast img, #detail img, #tip img").count()).toBe(0);
    expect((await page.locator(".toast").allTextContents()).join(" ")).toContain("<img");
    expect(errors).toEqual([]);
    await page.close();
  }, 90000);
});
