import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { summarizeNode } from "../src/summary.js";
import { commitAll, initGit, makeRepo, rm } from "./helpers.js";

const branchy = (n: number) => "def f(x):\n" + Array.from({ length: n }, (_, i) => `    if x == ${i}:\n        return ${i}\n`).join("") + "    return -1\n";
describe("plain-language summaries", () => {
  it("only state measured facts; numbers in the text match the graph; no-data clauses are omitted", () => {
    const files: Record<string, string> = { "app/core.py": branchy(20), "app/lonely.py": "def l():\n    return 1\n" };
    for (let i = 0; i < 11; i++) files[`app/u${i}.py`] = "from app import core\n";
    const repo = makeRepo(files);
    try {
      initGit(repo); commitAll(repo, "init", "alice", "2026-01-01T00:00:00Z");
      for (let d = 2; d <= 4; d++) { fs.appendFileSync(path.join(repo, "app/core.py"), `# c${d}\n`); commitAll(repo, `c${d}`, "alice", `2026-01-0${d}T00:00:00Z`); }
      const a = new RepoAnalyzer(repo); a.refresh(); const g = a.build();
      const core = g.nodes.find((n) => n.id === "app/core.py")!;
      const t = summarizeNode(g, core).join(" ");
      expect(t).toContain(`cyclomatic complexity ${core.metrics.complexity}`);
      expect(t).toContain("imported by 11 files, the most imported product file");
      expect(t).toContain("4 commits touched it"); expect(t).toContain("100% by alice");
      expect(t).toContain("Key-person risk");
      expect(t).toContain(`Risk score ${Math.round(core.risk!.score * 10) / 10}`);
      expect(summarizeNode(g, g.nodes.find((n) => n.id === "app/lonely.py")!).join(" ")).toContain("No other file in the repo imports it");
      const dir = summarizeNode(g, g.nodes.find((n) => n.id === "app" && n.kind === "dir")!).join(" ");
      expect(dir).toContain("13 code files"); expect(dir).toContain("riskiest file is core.py"); expect(dir).toContain("100% of the commit activity here is by alice");
      // no git history -> no commit sentences at all
      const repo2 = makeRepo({ "x/a.py": "def a():\n    return 1\n" });
      try { const b = new RepoAnalyzer(repo2); b.refresh(); const g2 = b.build(); expect(summarizeNode(g2, g2.nodes.find((n) => n.id === "x/a.py")!).join(" ")).not.toMatch(/commit/); } finally { rm(repo2); }
    } finally { rm(repo); }
  });
});
