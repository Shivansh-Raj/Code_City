import { afterAll, describe, expect, it } from "vitest";
import { analyzeRepo, classifyZones, isTestFile } from "../src/analyzer/analyze.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { globToRegExp } from "../src/analyzer/walk.js";
import { makeRepo, rm } from "./helpers.js";

const dirs: string[] = [];
const repo = (f: Record<string, string>) => { const d = makeRepo(f); dirs.push(d); return d; };
afterAll(() => dirs.forEach(rm));

const FIXTURE = {
  "app/__init__.py": "",
  "app/core.py": "import os\nimport requests\nfrom app import util\nfrom . import helpers\n\ndef f(a):\n    if a and a > 1:  # TODO: simplify\n        for i in range(a):\n            pass\n    return [x for x in range(3) if x]\n\nclass K:\n    def m(self):\n        try:\n            pass\n        except ValueError:\n            pass\n",
  "app/util.py": "def u():\n    return 1\n",
  "app/helpers.py": "from app.util import u\nfrom app.missing import nothing\n",
  "app/web/__init__.py": "",
  "app/web/api.py": "from app.core import f\n",
  "app/broken.py": "def oops(:\n",
  "tests/test_core.py": "from app.core import f\n",
  "node_modules/x/index.js": "console.log(1)",
  "README.md": "# hi\n",
  "web/app.ts": "import { a } from './lib';\nimport React from 'react';\nexport function go() { if (a) { return 1 } return 2 }\n",
  "web/lib.ts": "export const a = 1;\n",
};

describe("analyzer", () => {
  const g = analyzeRepo(repo(FIXTURE));
  const node = (id: string) => g.nodes.find((n) => n.id === id)!;
  const edge = (from: string, to: string) => g.edges.find((e) => e.from === from && e.to === to);

  it("ignores node_modules and keeps non-code files as archive", () => {
    expect(g.nodes.find((n) => n.path.includes("node_modules"))).toBeUndefined();
    expect(node("README.md").archive).toBe(true);
  });

  it("resolves absolute, relative and from-package imports to files", () => {
    expect(edge("app/core.py", "app/util.py")).toBeTruthy();
    expect(edge("app/core.py", "app/helpers.py")).toBeTruthy();
    expect(edge("app/web/api.py", "app/core.py")).toBeTruthy();
    expect(edge("tests/test_core.py", "app/core.py")?.kind).toBe("import");
  });

  it("classifies external imports as stdlib vs third-party", () => {
    expect(g.nodes.find((n) => n.id === "ext:stdlib:os")).toBeTruthy();
    expect(g.nodes.find((n) => n.id === "ext:thirdparty:requests")).toBeTruthy();
  });

  it("reports broken internal imports as issues, not external packages", () => {
    expect(g.issues.some((i) => i.source === "broken-import" && i.nodeId === "app/helpers.py")).toBe(true);
    expect(g.nodes.find((n) => n.id === "ext:thirdparty:app")).toBeUndefined();
  });

  it("computes McCabe complexity per function", () => {
    // 1 + if + and + for + comprehension(1) + comprehension-if(1) = 6
    expect(node("app/core.py#f").metrics.complexity).toBe(6);
    expect(node("app/core.py#K.m").metrics.complexity).toBe(2);
    expect(node("app/core.py").metrics.complexity).toBe(6);
  });

  it("computes fan-in/out and marker issues", () => {
    expect(node("app/core.py").metrics.fanIn).toBe(2); // api.py + test_core.py
    expect(g.issues.some((i) => i.source === "todo" && i.nodeId === "app/core.py" && i.line === 7)).toBe(true);
  });

  it("logs unparsable files and continues", () => {
    expect(g.meta.unparsable.map((u) => u.path)).toContain("app/broken.py");
    expect(g.issues.some((i) => i.source === "parse-error" && i.nodeId === "app/broken.py")).toBe(true);
    expect(node("app/util.py").quality).toBe("exact");
  });

  it("uses the approximate fallback for other languages and labels it", () => {
    expect(node("web/app.ts").quality).toBe("approximate");
    expect(edge("web/app.ts", "web/lib.ts")).toBeTruthy();
    expect(g.nodes.find((n) => n.id === "ext:thirdparty:react")).toBeTruthy();
  });

  it("rolls up metrics to directories", () => {
    expect(node("app").metrics.codeFiles).toBe(7);
    expect(node(".").metrics.files).toBeGreaterThan(8);
  });

  it("is deterministic (same nodes/edges across runs)", () => {
    const d = repo(FIXTURE);
    const a = analyzeRepo(d), b = analyzeRepo(d);
    expect(JSON.stringify([a.nodes, a.edges, a.issues])).toBe(JSON.stringify([b.nodes, b.edges, b.issues]));
  });

  it("defaults to file-level view when fewer than 20 services", () => {
    expect(g.meta.defaultView).toBe("file");
  });
});

describe("zones", () => {
  it("separates tests, aux and product; small code dirs become aux", () => {
    const roles = classifyZones(new Map([["pra", 10000], ["tests", 20000], ["audit", 9000], ["extra", 500], ["other", 4000]]), DEFAULT_CONFIG);
    expect(roles.get("pra")).toBe("product");
    expect(roles.get("tests")).toBe("tests");
    expect(roles.get("audit")).toBe("aux");
    expect(roles.get("extra")).toBe("aux");
    expect(roles.get("other")).toBe("product");
  });
  it("honours explicit config", () => {
    expect(classifyZones(new Map([["x", 5]]), { ...DEFAULT_CONFIG, zoneRoles: { x: "tests" } }).get("x")).toBe("tests");
  });
});

describe("glob", () => {
  it("matches ** and * patterns", () => {
    expect(globToRegExp("**/node_modules/**").test("a/node_modules/b/c.js")).toBe(true);
    expect(globToRegExp("**/*.min.js").test("x.min.js")).toBe(true);
    expect(globToRegExp("src/*.ts").test("src/a/b.ts")).toBe(false);
  });
});

describe("zones with their own manifest", () => {
  it("keeps a small top-level service product when it has a manifest", async () => {
    const { manifestTops } = await import("../src/analyzer/analyze.js");
    expect([...manifestTops(["web/package.json", "worker/app/x.py", "gw/cmd/Dockerfile", "a/b/c/go.mod", "go.mod"])].sort()).toEqual(["gw", "web"]);
    const roles = classifyZones(new Map([["big", 10000], ["web", 300], ["misc2", 300]]), DEFAULT_CONFIG, new Set(["web"]));
    expect(roles.get("web")).toBe("product"); expect(roles.get("misc2")).toBe("aux");
  });
});

describe("symlinks", () => {
  it("are not followed, so files outside the repo are never read", async () => {
    const fs = await import("node:fs"); const path = await import("node:path");
    const { RepoAnalyzer } = await import("../src/analyzer/analyze.js");
    const { makeRepo, rm } = await import("./helpers.js");
    const repo = makeRepo({ "a.py": "x = 1\n" });
    try {
      fs.symlinkSync("/etc/passwd", path.join(repo, "pw.py")); fs.symlinkSync(repo, path.join(repo, "loop"));
      const a = new RepoAnalyzer(repo); a.refresh();
      expect(a.build().nodes.filter((n) => n.kind === "file").map((n) => n.id)).toEqual(["a.py"]);
    } finally { rm(repo); }
  });
});

describe("flat repositories", () => {
  it("treats root-level code as product when it dominates, and as aux when it is a small helper", () => {
    expect(classifyZones(new Map([["(root)", 5000]]), DEFAULT_CONFIG).get("(root)")).toBe("product");
    expect(classifyZones(new Map([["(root)", 100], ["pkg", 5000]]), DEFAULT_CONFIG).get("(root)")).toBe("aux");
    expect(classifyZones(new Map([["(root)", 0], ["pkg", 5000]]), DEFAULT_CONFIG).get("(root)")).toBe("aux");
  });
});

describe("flat repo root tests", () => {
  it("marks root-level test files as tests, not product", () => {
    const g = analyzeRepo(repo({
      "core.py": "def f(a):\n    return a\n".repeat(20),
      "test_core.py": "from core import f\n\ndef test_f():\n    assert f(1) == 1\n",
      "util.py": "def g():\n    return 2\n".repeat(20),
    }));
    const role = (id: string) => g.nodes.find((n) => n.id === id)!.role;
    expect(role("test_core.py")).toBe("tests");
    expect(role("core.py")).toBe("product");
  });

  it("marks tests nested inside product packages as tests", () => {
    const g = analyzeRepo(repo({
      "pkg/__init__.py": "",
      "pkg/core.py": "def f():\n    return 1\n".repeat(40),
      "pkg/tests/test_core.py": "from pkg.core import f\n\ndef test_f():\n    assert f()\n",
      "pkg/util_test.py": "def test_u():\n    pass\n",
    }));
    const role = (id: string) => g.nodes.find((n) => n.id === id)!.role;
    expect(role("pkg/tests/test_core.py")).toBe("tests");
    expect(role("pkg/util_test.py")).toBe("tests");
    expect(role("pkg/core.py")).toBe("product");
    expect(g.meta.services).not.toContain("pkg/tests");
  });
});

describe("isTestFile", () => {
  it("matches test naming conventions and not lookalikes", () => {
    for (const p of ["test_a.py", "pkg/a_test.go", "pkg/tests/x.py", "src/__tests__/a.ts", "a/b.spec.tsx", "conftest.py", "web/x.test.js", "a/user_spec.rb", "src/FooTest.java", "App/BarTests.cs"]) expect(isTestFile(p), p).toBe(true);
    for (const p of ["latest.py", "pkg/attest.py", "contest/a.py", "src/protest.ts", "pkg/testing_utils.py", "a/b.spectrum.ts", "src/Latest.java", "a/Contest.cs"]) expect(isTestFile(p), p).toBe(false);
  });
});
