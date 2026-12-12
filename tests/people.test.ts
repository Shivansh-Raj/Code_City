import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { commitAll, initGit, makeRepo, rm } from "./helpers.js";

const branchy = (n: number) => "def f(x):\n" + Array.from({ length: n }, (_, i) => `    if x == ${i}:\n        return ${i}\n`).join("") + "    return -1\n";

describe("people and hotspots", () => {
  it("single-author important files are key-person; churn x complexity ranks hotspots; ownership footprint per author", () => {
    const files: Record<string, string> = { "app/core.py": branchy(20), "app/calm.py": "def g():\n    return 1\n".repeat(30), "app/shared.py": branchy(2).repeat(25) };
    for (let i = 0; i < 12; i++) files[`app/u${i}.py`] = "from app import core\n";
    const repo = makeRepo(files);
    try {
      initGit(repo); commitAll(repo, "init", "alice", "2026-01-01T00:00:00Z");
      for (let d = 2; d <= 6; d++) { fs.appendFileSync(path.join(repo, "app/core.py"), `# change ${d}\n`); commitAll(repo, `c${d}`, "alice", `2026-01-0${d}T00:00:00Z`); }
      fs.appendFileSync(path.join(repo, "app/shared.py"), "# bob\n"); commitAll(repo, "bob", "bob", "2026-01-07T00:00:00Z");
      const a = new RepoAnalyzer(repo); a.refresh();
      const p = a.build().meta.people!;
      expect(p.hotspots[0].id).toBe("app/core.py");
      expect(p.keyPerson.map((k) => k.id)).toContain("app/core.py");
      expect(p.keyPerson.find((k) => k.id === "app/core.py")).toMatchObject({ owner: "alice", share: 1 });
      expect(p.keyPerson.map((k) => k.id)).not.toContain("app/calm.py"); // single author but unimportant
      expect(p.authors.find((x) => x.name === "alice")!.filesOwned).toBeGreaterThan(10);
    } finally { rm(repo); }
  });

  it("no git history -> no people report (nothing invented)", () => {
    const repo = makeRepo({ "a.py": "x = 1\n" });
    try { const a = new RepoAnalyzer(repo); a.refresh(); expect(a.build().meta.people).toBeUndefined(); } finally { rm(repo); }
  });
});
