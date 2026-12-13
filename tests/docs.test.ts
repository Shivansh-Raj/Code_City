import { describe, expect, it } from "vitest";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { makeRepo, rm } from "./helpers.js";

describe("docs to code links", () => {
  it("links existing paths, flags missing ones, ignores ambiguous names and URLs", () => {
    const repo = makeRepo({
      "app/core.py": "x = 1\n", "app/util.py": "y = 1\n", "lib/util.py": "z = 1\n",
      "README.md": "See `app/core.py` and [util](app/util.py:3).\nMissing: `app/gone.py`.\nAmbiguous: `util.py`. Unique: `core.py`.\nhttps://example.test/app/other.py\n```\napp/ignored_in_fence.txt\n```\n",
      "docs/guide.md": "Relative: ../app/core.py is not resolved above root; `docs/guide.md` self.\n",
    });
    try {
      const a = new RepoAnalyzer(repo); a.refresh(); const g = a.build(); const d = g.meta.docs!;
      expect(d.links.filter((l) => l.doc === "README.md").map((l) => l.target).sort()).toEqual(["app/core.py", "app/core.py", "app/util.py"]);
      expect(d.broken.map((b) => b.ref)).toEqual(["app/gone.py"]);
      expect(g.nodes.find((n) => n.id === "app/core.py")!.metrics.docRefs).toBeGreaterThanOrEqual(2);
    } finally { rm(repo); }
  });
});
