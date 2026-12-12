import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { analyzeRepo } from "../src/analyzer/analyze.js";
import { computeLayout } from "../src/layout/layout.js";
import { DEFAULT_CONFIG } from "../src/config.js";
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
    const graph = analyzeRepo(repo);
    const layout = computeLayout(graph, DEFAULT_CONFIG.height, DEFAULT_CONFIG.layout.roleScale);
    expected = graph.nodes.filter((n) => n.kind === "file" && !n.archive).length;
    const s = await startServer({ graph, layout }, 4199);
    url = s.url; close = () => s.app.close();
    browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  }, 60000);
  afterAll(async () => { await browser?.close(); await close?.(); if (repo) rm(repo); });

  it("renders a non-blank canvas with one building per code file and no page errors", async () => {
    const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url);
    await page.waitForFunction(() => (window as any).__city?.ready, null, { timeout: 30000 });
    await page.waitForTimeout(800);
    const stats = await page.evaluate(() => (window as any).__city.stats);
    expect(stats.buildings).toBe(expected);
    const png = await page.screenshot();
    // blank would be a (near-)uniform image: compare compressed size against a tiny threshold
    expect(png.length).toBeGreaterThan(15000);
    expect(errors).toEqual([]);
  }, 60000);
});
