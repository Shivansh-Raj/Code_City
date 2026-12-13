import { describe, expect, it } from "vitest";
import { findCycles, findDuplicates, windowHashes } from "../src/analyzer/structure.js";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { makeRepo, rm } from "./helpers.js";

describe("structural quality", () => {
  it("tarjan finds cycles and self-imports, not DAG edges; deep chains do not overflow", () => {
    expect(findCycles(["a", "b", "c", "d"], [["a", "b"], ["b", "c"], ["c", "a"], ["c", "d"]])).toEqual([["a", "b", "c"]]);
    expect(findCycles(["a"], [["a", "a"]])).toEqual([["a"]]);
    const N = 30000, nodes = Array.from({ length: N }, (_, i) => `n${i}`);
    expect(findCycles(nodes, nodes.slice(1).map((n, i) => [`n${i}`, n] as [string, string]))).toEqual([]);
  });

  it("duplicates are whitespace-insensitive and ignore imports/comments; short coincidences are not reported", () => {
    const body = Array.from({ length: 12 }, (_, i) => `    value_${i} = compute(${i}) + offset_${i}`).join("\n");
    const A = `import os\n# c\ndef f():\n${body}\n`, B = `from x import y\ndef g():\n${body.replace(/ = /g, "  =  ")}\n`;
    const dups = findDuplicates(new Map([["a.py", windowHashes(A)], ["b.py", windowHashes(B)]]));
    expect(dups).toHaveLength(1);
    expect(dups[0]).toMatchObject({ a: "a.py", b: "b.py" }); expect(dups[0].lines).toBeGreaterThanOrEqual(10);
    expect(findDuplicates(new Map([["a.py", windowHashes("x = 1\ny = 2\n")], ["b.py", windowHashes("x = 1\ny = 2\n")]]))).toEqual([]);
  });

  it("graph: cycle members, orphans (not __init__/entry points) and hubs are reported for product code", () => {
    const files: Record<string, string> = {
      "pkg/__init__.py": "", "pkg/a.py": "from pkg import b\ndef a(): return 1\n", "pkg/b.py": "from pkg import a\ndef b(): return 2\n",
      "pkg/lonely.py": "def lonely():\n    return 3\n", "pkg/cli.py": "import argparse\ndef m():\n    p = argparse.ArgumentParser()\n    s = p.add_subparsers()\n    s.add_parser('go')\n",
    };
    for (let i = 0; i < 13; i++) files[`pkg/u${i}.py`] = "from pkg import a\ndef f(): return 0\n";
    const repo = makeRepo(files);
    try {
      const an = new RepoAnalyzer(repo); an.refresh();
      const g = an.build(), q = g.meta.quality!;
      expect(q.cycles).toEqual([["pkg/a.py", "pkg/b.py"]]);
      expect(g.nodes.find((n) => n.id === "pkg/a.py")!.metrics.cycle).toBe(1);
      expect(q.orphans).toContain("pkg/lonely.py"); expect(q.orphans).not.toContain("pkg/__init__.py"); expect(q.orphans).not.toContain("pkg/cli.py");
      expect(q.hubs[0].id).toBe("pkg/a.py");
    } finally { rm(repo); }
  });
});

describe("dead functions and god files", () => {
  it("flags function names never referenced elsewhere, not used ones", async () => {
    const { RepoAnalyzer } = await import("../src/analyzer/analyze.js");
    const { makeRepo, rm } = await import("./helpers.js");
    const repo = makeRepo({ "pkg/a.py": "def used_helper():\n    return 1\n\ndef lonely_helper():\n    return 2\n\n@register\ndef plugin_hook():\n    return 3\n\nclass Box:\n    def unused_method(self):\n        return 4\n", "pkg/b.py": "from pkg.a import used_helper\nprint(used_helper())\n", "pkg/__init__.py": "" });
    try {
      const a = new RepoAnalyzer(repo); a.refresh();
      const q = a.build().meta.quality!;
      expect(q.dead!.map((d) => d.name)).toEqual(["lonely_helper"]);
    } finally { rm(repo); }
  });
});

describe("test links", () => {
  it("records how many test files import a product file", async () => {
    const { RepoAnalyzer } = await import("../src/analyzer/analyze.js");
    const { makeRepo, rm } = await import("./helpers.js");
    const repo = makeRepo({ "pkg/a.py": "def f():\n    return 1\n", "pkg/b.py": "def g():\n    return 2\n", "pkg/__init__.py": "", "tests/test_a.py": "from pkg.a import f\ndef test_f():\n    assert f() == 1\n" });
    try {
      const a = new RepoAnalyzer(repo); a.refresh(); const g = a.build();
      const m = (id: string) => g.nodes.find((n) => n.id === id)!.metrics.testedBy;
      expect(m("pkg/a.py")).toBe(1); expect(m("pkg/b.py")).toBe(0);
    } finally { rm(repo); }
  });
});
