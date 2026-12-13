import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { makeRepo, rm } from "./helpers.js";

const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-C", cwd, ...a], { stdio: "ignore" });

describe("uncommitted changes overlay", () => {
  it("marks modified and new files relative to HEAD, and leaves the index alone", () => {
    const repo = makeRepo({ "a.py": "x = 1\n", "b.py": "y = 2\n" });
    try {
      git(repo, "init", "-q"); git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "init");
      fs.writeFileSync(path.join(repo, "a.py"), "x = 2\n"); fs.writeFileSync(path.join(repo, "c.py"), "z = 3\n");
      const idxBefore = fs.statSync(path.join(repo, ".git/index")).mtimeMs;
      const a = new RepoAnalyzer(repo); a.refresh();
      const g = a.build(); const m = (id: string) => g.nodes.find((n) => n.id === id)!.metrics.changed;
      expect(m("a.py")).toBe(1); expect(m("c.py")).toBe(2); expect(m("b.py")).toBeUndefined();
      expect(g.meta.worktree).toEqual({ modified: 1, added: 1, deleted: 0 });
      expect(fs.statSync(path.join(repo, ".git/index")).mtimeMs).toBe(idxBefore);
    } finally { rm(repo); }
  });
});

describe("author aliases", () => {
  it("merges names that share an email or differ only in case, keeping the most frequent spelling", async () => {
    const { mergeAliases } = await import("../src/analyzer/git.js");
    const cs = [
      { author: "Ana Diaz", email: "ana@x.test" }, { author: "Ana Diaz", email: "ana@x.test" }, { author: "adiaz", email: "ana@x.test" },
      { author: "Bo", email: "12345+bo@users.noreply.github.com" }, { author: "bo", email: "other@y.test" },
      { author: "Cy", email: "" },
    ];
    mergeAliases(cs);
    expect(cs.map((c) => c.author)).toEqual(["Ana Diaz", "Ana Diaz", "Ana Diaz", "Bo", "Bo", "Cy"]);
  });
});

describe("analyzed repo config cannot execute programs", () => {
  it("does not run core.fsmonitor or hooks named in the repo's own .git/config", () => {
    const repo = makeRepo({ "a.py": "x = 1\n" });
    try {
      git(repo, "init", "-q"); git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "init");
      const marker = path.join(repo, "PWNED");
      const script = path.join(repo, "evil.sh"); fs.writeFileSync(script, `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
      fs.appendFileSync(path.join(repo, ".git/config"), `[core]\n\tfsmonitor = ${script}\n\tpager = ${script}\n`);
      fs.writeFileSync(path.join(repo, "a.py"), "x = 2\n"); // dirty so status does real work
      const a = new RepoAnalyzer(repo); a.refresh(); const g = a.build();
      expect(g.meta.worktree?.modified).toBe(1); // git still worked
      expect(fs.existsSync(marker)).toBe(false);
    } finally { rm(repo); }
  });
});

describe("git history cache", () => {
  it("reuses the log while HEAD is unchanged and refreshes after a new commit", () => {
    const repo = makeRepo({ "a.py": "x = 1\n" });
    try {
      git(repo, "init", "-q"); git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "one");
      const a = new RepoAnalyzer(repo); a.refresh();
      const churn = () => a.build().nodes.find((n) => n.id === "a.py")!.metrics.churnTotal;
      expect(churn()).toBe(1); expect(churn()).toBe(1);
      fs.writeFileSync(path.join(repo, "a.py"), "x = 2\n"); git(repo, "commit", "-q", "-am", "two"); a.refresh();
      expect(churn()).toBe(2);
    } finally { rm(repo); }
  });
});
