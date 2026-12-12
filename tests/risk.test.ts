import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { analyzeRepo } from "../src/analyzer/analyze.js";
import { DEFAULT_CONFIG, type Config } from "../src/config.js";
import { percentileRank } from "../src/risk.js";
import { commitAll, initGit, makeRepo, rm } from "./helpers.js";

const dirs: string[] = [];
const mk = (f: Record<string, string>) => { const d = makeRepo(f); dirs.push(d); return d; };
afterAll(() => dirs.forEach(rm));
const branchy = (n: number) => `def f(x):\n${Array.from({ length: n }, (_, i) => `    if x == ${i}:\n        return ${i}\n`).join("")}    return 0\n`;
const cfg = (over: Partial<Config["risk"]> = {}): Config => ({ ...DEFAULT_CONFIG, risk: { ...DEFAULT_CONFIG.risk, ...over } });
const file = (g: ReturnType<typeof analyzeRepo>, id: string) => g.nodes.find((n) => n.id === id)!;
const factor = (g: ReturnType<typeof analyzeRepo>, id: string, name: string) => file(g, id).risk!.factors.find((f) => f.name === name);

describe("percentileRank", () => {
  it("is 0 for the minimum, 1 for the maximum, 0 for degenerate groups", () => {
    expect(percentileRank([1, 2, 3, 4, 5], 1)).toBe(0);
    expect(percentileRank([1, 2, 3, 4, 5], 5)).toBe(1);
    expect(percentileRank([0, 0, 0], 0)).toBe(0);
    expect(percentileRank([7], 7)).toBe(0);
  });
});

describe("absolute factors", () => {
  it("score complexity by fixed thresholds, independent of neighbours", () => {
    const a = analyzeRepo(mk({ "app/x.py": branchy(11), "app/y.py": branchy(2) }));
    const b = analyzeRepo(mk({ "app/x.py": branchy(11), "app/y.py": branchy(30), "app/z.py": branchy(40) }));
    expect(factor(a, "app/x.py", "complexity")!.normalized).toBe(factor(b, "app/x.py", "complexity")!.normalized);
    expect(factor(a, "app/x.py", "complexity")!.normalized).toBeGreaterThan(0.5); // complexity 12 is "bad" regardless of others
  });
  it("floor: crossing an absolute limit reaches at least the watch band", () => {
    const g = analyzeRepo(mk({ "app/big.py": branchy(30) }));
    expect(file(g, "app/big.py").risk!.score).toBeGreaterThanOrEqual(DEFAULT_CONFIG.risk.bands.watch);
  });
  it("thresholds are configurable", () => {
    const strict = analyzeRepo(mk({ "app/x.py": branchy(4) }), { config: cfg({ thresholds: { ...DEFAULT_CONFIG.risk.thresholds, complexityOk: 1, complexityBad: 5 } }) });
    const lax = analyzeRepo(mk({ "app/x.py": branchy(4) }));
    expect(factor(strict, "app/x.py", "complexity")!.normalized).toBeGreaterThan(factor(lax, "app/x.py", "complexity")!.normalized);
  });
});

describe("weights and missing data", () => {
  it("drops factors without data and renormalizes; lists them", () => {
    const g = analyzeRepo(mk({ "app/x.py": branchy(3) })); // not a git repo
    const r = file(g, "app/x.py").risk!;
    expect(r.droppedFactors).toEqual(expect.arrayContaining(["churn", "authors", "lint", "failingTests"]));
    expect(r.factors.find((f) => f.name === "churn")).toBeUndefined();
    const total = r.factors.reduce((s, f) => s + f.contribution, 0);
    expect(total).toBeLessThanOrEqual(100.01);
  });
  it("changing weights changes the score and contributions", () => {
    const base = analyzeRepo(mk({ "app/x.py": branchy(8) }));
    const heavy = analyzeRepo(mk({ "app/x.py": branchy(8) }), { config: cfg({ weights: { ...DEFAULT_CONFIG.risk.weights, complexity: 2 } }) });
    expect(factor(heavy, "app/x.py", "complexity")!.contribution).toBeGreaterThan(factor(base, "app/x.py", "complexity")!.contribution);
  });
});

describe("git churn", () => {
  const repo = mk({ "app/hot.py": "x = 1\n", "app/cold.py": "y = 1\n" });
  initGit(repo);
  commitAll(repo, "init", "alice", "2026-01-01T00:00:00Z");
  for (let i = 0; i < 6; i++) { fs.appendFileSync(path.join(repo, "app/hot.py"), `x${i} = ${i}\n`); commitAll(repo, `c${i}`, i % 2 ? "bob" : "alice", `2026-03-0${i + 1}T00:00:00Z`); }
  const g = analyzeRepo(repo);
  it("counts commits, authors and anchors the window at the newest commit", () => {
    expect(file(g, "app/hot.py").metrics.churnTotal).toBe(7);
    expect(file(g, "app/hot.py").metrics.churn30d).toBe(6); // 6 commits in March; the January one is outside 30d of Mar 6
    expect(file(g, "app/hot.py").metrics.authors).toBe(2);
    expect(file(g, "app/cold.py").metrics.churn30d).toBe(0);
    expect(file(g, "app/hot.py").owners![0].commits).toBeGreaterThanOrEqual(3);
  });
  it("the hot file scores higher on churn than the cold one", () => {
    expect(factor(g, "app/hot.py", "churn")!.normalized).toBeGreaterThan(factor(g, "app/cold.py", "churn")!.normalized);
  });
});

describe("healthy repo stays calm", () => {
  // 40 small, simple, tested modules with a little uniform churn: nothing should be high or critical, and nearly all healthy.
  const files: Record<string, string> = {};
  for (let i = 0; i < 40; i++) {
    files[`svc/mod${i}.py`] = `def run${i}(x):\n    return x + ${i}\n\n\ndef helper${i}(y):\n    if y:\n        return y\n    return 0\n`;
    files[`tests/test_mod${i}.py`] = `from svc.mod${i} import run${i}\n\n\ndef test_run():\n    assert run${i}(1) == ${i + 1}\n`;
  }
  const repo = mk(files);
  initGit(repo);
  commitAll(repo, "init", "alice", "2026-01-01T00:00:00Z");
  for (let i = 0; i < 40; i += 4) { fs.appendFileSync(path.join(repo, `svc/mod${i}.py`), "\n# tweak\n"); commitAll(repo, `t${i}`, "alice", `2026-01-${String(i / 4 + 2).padStart(2, "0")}T00:00:00Z`); }
  const g = analyzeRepo(repo);
  const code = g.nodes.filter((n) => n.kind === "file" && n.risk);
  it("has no high/critical files", () => {
    expect(code.filter((n) => n.risk!.level === "high" || n.risk!.level === "critical")).toEqual([]);
  });
  it("is at least 95% healthy and the repo/service rollups are healthy", () => {
    expect(code.filter((n) => n.risk!.level === "healthy").length / code.length).toBeGreaterThanOrEqual(0.95);
    expect(g.nodes.find((n) => n.id === ".")!.risk!.level).toBe("healthy");
    expect(g.nodes.find((n) => n.id === "svc")!.risk!.level).toBe("healthy");
  });
  it("damps churn: a lone file with 1-2 commits is not a churn hotspot", () => {
    const top = code.map((n) => factor(g, n.id, "churn")?.normalized ?? 0).reduce((a, b) => Math.max(a, b), 0);
    expect(top).toBeLessThanOrEqual(2 / DEFAULT_CONFIG.risk.thresholds.churnFloor + 1e-9); // damped to raw/floor
  });
});

describe("rollups", () => {
  it("exclude tests/aux from the repo (product) score", () => {
    const g = analyzeRepo(mk({ "app/ok.py": "x = 1\n", "tests/test_bad.py": branchy(40), "app/pad.py": "y = 2\n" }));
    expect(g.nodes.find((n) => n.id === ".")!.risk!.score).toBeLessThan(DEFAULT_CONFIG.risk.bands.watch);
    expect(file(g, "tests/test_bad.py").risk!.score).toBeGreaterThanOrEqual(DEFAULT_CONFIG.risk.bands.watch);
  });
  it("emits function-level complexity issues", () => {
    const g = analyzeRepo(mk({ "app/x.py": branchy(12) }));
    expect(g.issues.some((i) => i.source === "complexity" && i.nodeId === "app/x.py#f")).toBe(true);
  });
});
