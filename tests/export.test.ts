import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { chromium } from "playwright";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { LiveCity } from "../src/live/live.js";
import { buildStaticHtml } from "../src/export.js";
import { makeRepo, rm } from "./helpers.js";

const dist = path.resolve("web/dist");
describe.skipIf(!fs.existsSync(path.join(dist, "index.html")))("static export", () => {
  it("is one self-contained HTML file that renders without a server, hides the absolute path, and has no external asset refs", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 6; i++) files[`pkg/m${i}/a${i}.py`] = "def f():\n    return 1\n".repeat(i + 2);
    const repo = makeRepo(files);
    try {
      const city = new LiveCity(new RepoAnalyzer(repo)); city.init();
      const html = buildStaticHtml(city.graph, city.layout, dist);
      expect(html).not.toMatch(/src="\/assets|href="\/assets/);
      expect(html).not.toContain(repo); // absolute path replaced by the folder name
      const out = path.join(repo, "..", `cc-export-${path.basename(repo)}.html`);
      fs.writeFileSync(out, html);
      const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
      try {
        const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        await page.goto("file://" + out);
        await page.waitForFunction(() => (window as any).__city?.ready, null, { timeout: 40000 });
        expect(await page.evaluate(() => (window as any).__city.stats.buildings)).toBe(6);
        expect(await page.textContent("#live")).toContain("static");
        expect(errors).toEqual([]);
        await page.close();
      } finally { await browser.close(); fs.rmSync(out, { force: true }); }
    } finally { rm(repo); }
  }, 90000);
});
