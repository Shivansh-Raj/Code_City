import { afterAll, describe, expect, it } from "vitest";
import { analyzeRepo } from "../src/analyzer/analyze.js";
import { computeLayout } from "../src/layout/layout.js";
import { scanRuntime } from "../src/analyzer/runtime.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { makeRepo, rm } from "./helpers.js";

const dirs: string[] = [];
afterAll(() => dirs.forEach(rm));
const mk = (f: Record<string, string>) => { const d = makeRepo(f); dirs.push(d); return d; };

describe("runtime evidence", () => {
  it("matches literal evidence only and skips comments", () => {
    const hits = scanRuntime(`import subprocess\n# https://api.telegram.org/bot\nURL = "https://gmail.googleapis.com/gmail/v1"\nHOST = "localhost:11434"\nx = 1\n`);
    expect(hits.map((h) => [h.rule.id, h.line])).toEqual([["subprocess", 1], ["gmail", 3], ["ollama", 4]]);
  });
  it("creates inferred edges with evidence from product files, not from tests", () => {
    const g = analyzeRepo(mk({
      "app/net/client.py": 'import urllib.request\nURL = "https://api.telegram.org/bot"\n',
      "app/core.py": "x = 1\n",
      "tests/test_client.py": 'URL = "https://api.telegram.org/mock"\n',
    }));
    const e = g.edges.filter((x) => x.to === "system:telegram");
    expect(e.map((x) => x.from)).toEqual(["app/net/client.py"]);
    expect(e[0].confidence).toBe("inferred");
    expect(e[0].evidence[0].line).toBe(2);
    expect(g.nodes.find((n) => n.id === "system:telegram")?.extCategory).toBe("system");
  });
  it("draws no runtime edge when there is no evidence", () => {
    const g = analyzeRepo(mk({ "app/a.py": "x = 1\n", "app/b.py": "y = 2\n" }));
    expect(g.nodes.some((n) => n.id.startsWith("system:"))).toBe(false);
  });
});

describe("world: roads, bridges, outer island", () => {
  const files: Record<string, string> = {
    "app/api/a.py": "from app.db import d\nfrom app.util import u\nimport requests\n",
    "app/api/b.py": "from app.db import d\nimport json\n",
    "app/db/d.py": "import sqlite3\nimport requests\n",
    "app/db/__init__.py": "",
    "app/util/u.py": "x = 1\n",
    "app/util/__init__.py": "",
    "app/__init__.py": "",
    "tests/test_a.py": "from app.api import a\n",
  };
  for (let i = 0; i < 3; i++) files[`app/extra${i}/m.py`] = "x = 1\n";
  const root = mk(files);
  const g = analyzeRepo(root);
  const L = computeLayout(g, DEFAULT_CONFIG.height);
  it("aggregates file imports into directed roads between different services only", () => {
    const r = L.world.roads.find((x) => x.from === "app/api" && x.to === "app/db" && x.cls === "product");
    expect(r?.weight).toBe(2); // a.py and b.py each import d.py
    expect(L.world.roads.every((x) => x.from !== x.to)).toBe(true);
    expect(L.world.roads.find((x) => x.cls === "tests")).toBeTruthy(); // test->app road exists but is classed separately
  });
  it("aggregates bridges per service and external", () => {
    const b = L.world.bridges.find((x) => x.to === "ext:thirdparty:requests" && x.from === "app/api");
    expect(b?.weight).toBe(1);
    expect(L.world.bridges.find((x) => x.to === "system:sqlite")?.confidence).toBe("inferred");
  });
  it("puts the outer island beside the city without overlapping it, deterministically", () => {
    const cityRight = L.bounds.x + L.bounds.w;
    for (const e of Object.values(L.world.external)) expect(e.rect.x).toBeGreaterThan(cityRight);
    expect(Object.keys(L.world.external)).toContain("ext:thirdparty:requests");
    expect(JSON.stringify(computeLayout(analyzeRepo(root), DEFAULT_CONFIG.height).world)).toBe(JSON.stringify(L.world));
  });
  it("only lays out externals that are actually used", () => {
    const unused = Object.keys(L.world.external).filter((id) => !g.edges.some((e) => e.to === id));
    expect(unused).toEqual([]);
  });
});

describe("structural flags on the world", () => {
  it("marks cyclic roads and undeclared third-party chips", () => {
    const g = analyzeRepo(mk({
      "a/x.py": "from b import y\nimport requests\n", "b/y.py": "from a import x\n", "a/__init__.py": "", "b/__init__.py": "",
      "requirements.txt": "flask==1.0\n",
    }));
    const lay = computeLayout(g, DEFAULT_CONFIG.height);
    const w = lay.world;
    expect(w.roads.some((r) => r.cycle)).toBe(true);
    const req = Object.values(w.external).find((e) => e.name === "requests");
    expect(req?.undeclared).toBe(true);
  });
});
