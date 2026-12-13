import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { LiveCity } from "../src/live/live.js";
import { startServer } from "../src/server.js";
import { makeRepo, rm } from "./helpers.js";

const hasDist = fs.existsSync(path.resolve("web/dist/index.html"));
describe.skipIf(!hasDist)("accessibility, shortcuts, bookmarks", () => {
  let browser: Browser, stop: () => Promise<void>, url = "", repo = "";
  beforeAll(async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 6; i++) files[`pkg/m${i}/a${i}.py`] = "def f():\n    return 1\n".repeat(i + 2);
    repo = makeRepo(files);
    const city = new LiveCity(new RepoAnalyzer(repo)); city.init();
    const s = await startServer(city, 4194); url = s.url; stop = () => s.close();
    browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  }, 60000);
  afterAll(async () => { await browser?.close(); await stop?.(); if (repo) rm(repo); });

  it("color-blind palette changes risk colors, shortcuts toggle layers, bookmarks persist and fly back, reduced motion is honored", async () => {
    const ctx = await browser.newContext({ viewport: { width: 900, height: 560 }, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url);
    await page.waitForSelector("#loading", { state: "detached", timeout: 30000 });
    expect(await page.isChecked("#l-calm")).toBe(true); // prefers-reduced-motion respected by default
    // color-blind-safe toggle recolors the legend swatches (CSS variable) away from the default red/amber
    const before = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--high"));
    await page.evaluate(() => { const c = document.getElementById("l-cb") as HTMLInputElement; c.checked = true; c.dispatchEvent(new Event("change")); });
    const after = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--high"));
    expect(after.trim()).toBe("#ff3fa4"); expect(before.trim()).not.toBe(after.trim());
    // shortcuts
    await page.keyboard.press("?"); expect(await page.isVisible("#help")).toBe(true);
    await page.keyboard.press("Escape"); expect(await page.isVisible("#help")).toBe(false);
    await page.keyboard.press("h"); expect(await page.isChecked("#l-heat")).toBe(true);
    await page.keyboard.press("h"); expect(await page.isChecked("#l-heat")).toBe(false);
    // bookmarks: save, move the camera, press 1, camera returns (reduced motion => immediate)
    const cam0 = await page.evaluate(() => (window as any).__cityApi.camera.position.toArray());
    await page.keyboard.press("b");
    await page.evaluate(() => { const a = (window as any).__cityApi; a.camera.position.set(0, 300, 10); a.controls.update(); });
    await page.keyboard.press("1");
    await page.waitForFunction((c) => Math.abs((window as any).__cityApi.camera.position.x - c[0]) < 0.5, cam0, { timeout: 5000 });
    expect(await page.locator("#bms .bm").count()).toBe(1);
    await page.reload(); await page.waitForSelector("#loading", { state: "detached", timeout: 30000 });
    expect(await page.locator("#bms .bm").count()).toBe(1); // persisted in localStorage
    expect(await page.isChecked("#l-cb")).toBe(true);
    await page.keyboard.press("]"); const first = await page.textContent("#sr"); expect(first!.length).toBeGreaterThan(10);
    await page.keyboard.press("]"); expect(await page.textContent("#sr")).not.toBe(first); // moved to the next file
    await page.keyboard.press("n"); expect(await page.evaluate(() => document.body.dataset.mood)).toBe("dusk");
    await page.keyboard.press("n"); await page.keyboard.press("n"); expect(await page.evaluate(() => document.body.dataset.mood)).toBe("night");
    // high contrast + screen-reader announcement
    await page.keyboard.press("k"); expect(await page.evaluate(() => document.body.classList.contains("hc"))).toBe(true);
    await page.evaluate(() => (window as any).__cityApi.select("pkg/m1/a1.py"));
    expect((await page.textContent("#sr"))!.length).toBeGreaterThan(20);
    expect(await page.getAttribute("#c", "role")).toBe("img");
    await page.keyboard.press("k"); expect(await page.evaluate(() => document.body.classList.contains("hc"))).toBe(false);
    expect(errors).toEqual([]);
    await ctx.close();
  }, 90000);
});
