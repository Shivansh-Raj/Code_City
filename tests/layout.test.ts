import { afterAll, describe, expect, it } from "vitest";
import { analyzeRepo } from "../src/analyzer/analyze.js";
import { computeLayout, heightSloc } from "../src/layout/layout.js";
import { squarify } from "../src/layout/treemap.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { makeRepo, rm } from "./helpers.js";

const dirs: string[] = [];
afterAll(() => dirs.forEach(rm));
const files: Record<string, string> = {};
for (let i = 0; i < 12; i++) files[`pkg/mod${i}/f${i}.py`] = "def a():\n    pass\n".repeat(i + 1);
for (let i = 0; i < 5; i++) files[`pkg/top${i}.py`] = "x = 1\n";
files["tests/test_a.py"] = "from pkg import top0\n";
files["data/a.txt"] = "x"; files["data/b.txt"] = "y"; files["data/c.json"] = "{}";
const mk = (extra: Record<string, string> = {}) => { const d = makeRepo({ ...files, ...extra }); dirs.push(d); return d; };
const overlap = (a: any, b: any) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.z < b.z + b.d - 1e-6 && b.z < a.z + a.d - 1e-6;

describe("treemap", () => {
  it("fills the rect exactly with proportional areas", () => {
    const res = squarify([5, 3, 2, 2, 1].map((w, i) => ({ weight: w, id: "i" + i, data: 0 })), { x: 0, z: 0, w: 13, d: 10 });
    const total = res.reduce((s, r) => s + r.rect.w * r.rect.d, 0);
    expect(total).toBeCloseTo(130, 6);
    expect(res.find((r) => r.item.id === "i0")!.rect.w * res.find((r) => r.item.id === "i0")!.rect.d).toBeCloseTo(50, 6);
  });
});

describe("layout", () => {
  const root = mk();
  const g = analyzeRepo(root);
  const L = computeLayout(g, DEFAULT_CONFIG.height);

  it("is byte-identical across runs", () => {
    expect(JSON.stringify(computeLayout(analyzeRepo(root), DEFAULT_CONFIG.height))).toBe(JSON.stringify(L));
  });
  it("places every code file and merges non-code files into one archive lot", () => {
    const code = g.nodes.filter((n) => n.kind === "file" && !n.archive);
    for (const f of code) expect(L.entries[f.id]?.kind).toBe("building");
    expect(L.entries["archive:data"].files).toBe(3);
    expect(L.stats.buildings).toBe(code.length);
  });
  it("has no overlapping buildings or lots", () => {
    const leaves = Object.values(L.entries).filter((e) => e.kind === "building" || e.kind === "archive");
    for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) expect(overlap(leaves[i].rect, leaves[j].rect)).toBe(false);
  });
  it("keeps children inside their district", () => {
    for (const n of g.nodes) {
      if ((n.kind !== "file" || n.archive) || !n.parent || n.parent === ".") continue;
      const c = L.entries[n.id].rect, p = L.entries[n.parent].rect;
      expect(c.x).toBeGreaterThanOrEqual(p.x - 1e-6); expect(c.z).toBeGreaterThanOrEqual(p.z - 1e-6);
      expect(c.x + c.w).toBeLessThanOrEqual(p.x + p.w + 1e-6); expect(c.z + c.d).toBeLessThanOrEqual(p.z + p.d + 1e-6);
    }
  });
  it("height scale is monotonic and clamped", () => {
    const h = DEFAULT_CONFIG.height;
    expect(heightSloc(0, h)).toBe(h.min);
    expect(heightSloc(100, h)).toBeLessThan(heightSloc(400, h));
    expect(heightSloc(1e9, h)).toBe(h.max);
  });
});
