import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { LiveCity } from "../src/live/live.js";
import { startServer } from "../src/server.js";
import { makeRepo, rm } from "./helpers.js";

const hasDist = fs.existsSync(path.resolve("web/dist/index.html"));
const files: Record<string, string> = { "tests/test_a.py": "from pkg import a\n" };
for (let i = 0; i < 8; i++) files[`pkg/m${i}/a${i}.py`] = "def f():\n    return 1\n".repeat(i + 2);

/** Renderer smoke test: real server + headless Chromium; the city must render with one building per code file. */
describe.skipIf(!hasDist)("renderer smoke", () => {
  let browser: Browser, close: () => Promise<void>, url = "", repo = "";
  let expected = 0;
  beforeAll(async () => {
    repo = makeRepo(files);
    const city = new LiveCity(new RepoAnalyzer(repo)); city.init();
    expected = city.graph.nodes.filter((n) => n.kind === "file" && !n.archive).length;
    const s = await startServer(city, 4199);
    url = s.url; close = () => s.close();
    browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  }, 60000);
  afterAll(async () => { await browser?.close(); await close?.(); if (repo) rm(repo); });

  it("renders a non-blank canvas with one building per code file and no page errors", async () => {
    const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url);
    await page.waitForFunction(() => (window as any).__city?.ready, null, { timeout: 30000 });
    await page.waitForSelector("#loading", { state: "detached", timeout: 15000 }); // overlay fades out after ready
    await page.waitForTimeout(500);
    const stats = await page.evaluate(() => (window as any).__city.stats);
    expect(stats.buildings).toBe(expected);
    const png = await page.screenshot();
    // blank would be a (near-)uniform image: compare compressed size against a tiny threshold
    expect(png.length).toBeGreaterThan(15000);
    expect(errors).toEqual([]);
    await page.close(); // software-rendered WebGL is CPU heavy: never leave pages running
  }, 60000);

  it("search finds a file, selecting it opens the detail panel with risk and an editor link; filters and view toggle work", async () => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url);
    await page.waitForSelector("#loading", { state: "detached", timeout: 30000 });
    await page.fill("#search", "a3");
    await page.waitForSelector("#results .row");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#detail", { state: "visible" });
    const html = await page.innerHTML("#detail");
    expect(html).toContain("pkg/m3/a3.py");
    expect(html).toContain("Risk");
    expect(html).toContain("vscode://file/");
    await page.evaluate(() => (window as any).__cityApi.filter({ risk: "high" })); // nothing is high in a tiny clean repo: must not crash
    await page.evaluate(() => (window as any).__cityApi.color("owner"));
    await page.evaluate(() => (window as any).__cityApi.layer("heat", true));
    expect(errors).toEqual([]);
    // service-level view is a separate, deterministic layout selected by ?view=service
    await page.goto(url + "/?view=service");
    await page.waitForFunction(() => (window as any).__city?.ready);
    expect(await page.evaluate(() => (window as any).__view)).toBe("service");
    const sb = await page.evaluate(() => (window as any).__city.stats.buildings);
    expect(sb).toBe(9); // 8 services (one file each in this fixture) + the tests zone building
    expect(errors).toEqual([]);
    await page.close();
  }, 90000);
});

describe.skipIf(!fs.existsSync(path.resolve("web/dist/index.html")))("empty repository", () => {
  it("renders without shader or page errors and explains the empty city", async () => {
    const { LiveCity } = await import("../src/live/live.js");
    const { RepoAnalyzer } = await import("../src/analyzer/analyze.js");
    const { startServer } = await import("../src/server.js");
    const { makeRepo, rm } = await import("./helpers.js");
    const { chromium } = await import("playwright");
    const repo = makeRepo({ "README.md": "hi\n" });
    const city = new LiveCity(new RepoAnalyzer(repo)); city.init();
    const s = await startServer(city, 4236);
    const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
    try {
      const page = await browser.newPage(); const errors: string[] = []; page.on("pageerror", (e) => errors.push(String(e)));
      await page.goto(s.url); await page.waitForSelector("#loading", { state: "detached", timeout: 30000 });
      expect(await page.textContent("body")).toContain("Nothing to draw yet");
      expect(errors).toEqual([]);
    } finally { await browser.close(); await s.close(); rm(repo); }
  }, 60000);
});
