import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { LiveCity } from "../src/live/live.js";
import { startServer } from "../src/server.js";
import { commitAll, initGit, makeRepo, rm } from "./helpers.js";

const hasDist = fs.existsSync(path.resolve("web/dist/index.html"));
describe.skipIf(!hasDist)("time travel in the browser", () => {
  let browser: Browser, stop: () => Promise<void>, url = "", repo = "";
  beforeAll(async () => {
    repo = makeRepo({ "pkg/a/a.py": "def a():\n    return 1\n", "pkg/b/b.py": "def b():\n    return 2\n" });
    initGit(repo); commitAll(repo, "c1", "alice", "2026-01-01T00:00:00Z");
    fs.writeFileSync(path.join(repo, "pkg/a/c.py"), "def c():\n    return 3\n".repeat(10)); commitAll(repo, "c2", "bob", "2026-01-02T00:00:00Z");
    fs.writeFileSync(path.join(repo, "pkg/b/d.py"), "def d():\n    return 4\n".repeat(10)); commitAll(repo, "c3", "alice", "2026-01-03T00:00:00Z");
    const city = new LiveCity(new RepoAnalyzer(repo)); city.init();
    const s = await startServer(city, 4195);
    url = s.url; stop = () => s.close();
    browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  }, 60000);
  afterAll(async () => { await browser?.close(); await stop?.(); if (repo) rm(repo); });

  it("scrubbing back removes later files from the city, 'now' restores them, camera untouched, no page errors", async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 560 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url);
    await page.waitForSelector("#loading", { state: "detached", timeout: 30000 });
    const cam0 = await page.evaluate(() => (window as any).__cityApi.camera.position.toArray());
    expect(await page.evaluate(() => (window as any).__city.stats.buildings)).toBe(4);
    await page.click("#ttbtn");
    await page.waitForFunction(() => !(document.getElementById("ttslider") as HTMLInputElement).disabled, null, { timeout: 40000 });
    await page.evaluate(() => (window as any).__timeTravel.goto(1));
    await page.waitForFunction(() => (window as any).__timeTravel.index() === 1, null, { timeout: 15000 });
    expect(await page.evaluate(() => (window as any).__city.stats.buildings)).toBe(2);
    expect(await page.textContent("#ttlabel")).toContain("c1");
    expect(await page.textContent("#ttlabel")).toMatch(/vs now: 2 files added since/);
    await page.waitForFunction(() => (window as any).__cityApi.slot("pkg/a/c.py") === null, null, { timeout: 8000 }); // crumbled away
    // frame 0 is the empty city before the first commit
    await page.evaluate(() => (window as any).__timeTravel.goto(0));
    await page.waitForFunction(() => (window as any).__timeTravel.index() === 0, null, { timeout: 15000 });
    await page.waitForFunction(() => (window as any).__city.stats.buildings === 0, null, { timeout: 8000 });
    expect(await page.textContent("#ttlabel")).toContain("before the first commit");
    await page.click("#ttnow");
    await page.waitForFunction(() => (window as any).__timeTravel.index() === 3, null, { timeout: 15000 });
    expect(await page.evaluate(() => (window as any).__city.stats.buildings)).toBe(4);
    expect(await page.evaluate(() => !!(window as any).__cityApi.slot("pkg/b/d.py"))).toBe(true);
    expect(await page.evaluate(() => (window as any).__cityApi.camera.position.toArray())).toEqual(cam0);
    expect(errors).toEqual([]);
    await page.close();
  }, 120000);
});
