import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { LiveCity } from "../src/live/live.js";
import { applyGraphDiff } from "../src/live/diff.js";
import { applyLayoutDiff } from "../src/layout/incremental.js";
import { buildTimeline } from "../src/history.js";
import { commitAll, initGit, makeRepo, rm } from "./helpers.js";

describe("time travel", () => {
  it("walks commits in a throwaway clone; back then forward diffs return exactly to the live city; source repo untouched", async () => {
    const repo = makeRepo({ "app/a.py": "def a():\n    return 1\n", "app/b.py": "def b():\n    return 2\n" });
    const cache = fs.mkdtempSync(path.join(os.tmpdir(), "cc-tl-"));
    try {
      initGit(repo); commitAll(repo, "c1", "alice", "2026-01-01T00:00:00Z");
      fs.writeFileSync(path.join(repo, "app/c.py"), "def c():\n    return 3\n".repeat(20)); commitAll(repo, "c2", "bob", "2026-01-02T00:00:00Z");
      fs.rmSync(path.join(repo, "app/a.py")); fs.writeFileSync(path.join(repo, "app/d.py"), "from app import c\n"); commitAll(repo, "c3", "alice", "2026-01-03T00:00:00Z");
      fs.appendFileSync(path.join(repo, "app/c.py"), "def e():\n    return 5\n".repeat(30)); commitAll(repo, "c4", "alice", "2026-01-04T00:00:00Z");
      const headBefore = fs.readFileSync(path.join(repo, ".git/HEAD"), "utf8"), listBefore = fs.readdirSync(path.join(repo, "app")).sort();
      const city = new LiveCity(new RepoAnalyzer(repo)); city.init();
      const tl = await buildTimeline({ root: repo, cacheDir: cache, cfg: city.cfg, liveGraph: city.graph, liveLayout: city.layout, steps: 10 });
      expect(tl.frames.map((f) => f.subject)).toEqual(["empty repository: before the first commit", "c1", "c2", "c3", "c4"]);
      expect(tl.frames.map((f) => f.files)).toEqual([0, 2, 3, 3, 3]);
      expect(tl.steps).toHaveLength(4);
      expect(tl.steps[0].fwd.files.added.sort()).toEqual(["app/a.py", "app/b.py"]); // the first commit rises out of an empty city
      expect(tl.steps[1].fwd.files.added).toEqual(["app/c.py"]); expect(tl.steps[2].fwd.files.removed).toEqual(["app/a.py"]); expect(tl.steps[2].fwd.files.added).toEqual(["app/d.py"]);
      // walk back to the first frame, then forward again
      let g = city.graph, l = city.layout;
      for (let i = tl.steps.length - 1; i >= 1; i--) { g = applyGraphDiff(g, tl.steps[i].back.graph); l = applyLayoutDiff(l, tl.steps[i].back.layout); }
      expect(g.nodes.filter((n) => n.kind === "file").map((n) => n.id).sort()).toEqual(["app/a.py", "app/b.py"]);
      expect(Object.values(l.entries).filter((e) => e.kind === "building")).toHaveLength(2);
      { const e = applyGraphDiff(g, tl.steps[0].back.graph); expect(e.nodes).toEqual([]); expect(Object.keys(applyLayoutDiff(l, tl.steps[0].back.layout).entries)).toEqual([]); }
      for (const s of tl.steps.slice(1)) { g = applyGraphDiff(g, s.fwd.graph); l = applyLayoutDiff(l, s.fwd.layout); }
      expect(g.nodes).toEqual(city.graph.nodes); expect(g.edges).toEqual(city.graph.edges);
      expect(l.entries).toEqual(city.layout.entries);
      // buildings that exist in several frames keep their position
      expect(tl.steps[1].fwd.layout.entriesUpsert["app/b.py"]).toBeUndefined();
      // the source repo was not modified, and the throwaway clone is gone
      expect(fs.readFileSync(path.join(repo, ".git/HEAD"), "utf8")).toBe(headBefore); expect(fs.readdirSync(path.join(repo, "app")).sort()).toEqual(listBefore);
      expect(fs.existsSync(path.join(cache, "timeline-clone"))).toBe(false);
    } finally { rm(repo); rm(cache); }
  }, 60000);
});
