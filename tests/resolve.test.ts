import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveTarget } from "../src/resolve.js";
import { makeRepo, rm } from "./helpers.js";

describe("resolveTarget", () => {
  it("accepts a path, finds a bare name locally, clones owner/name via the injected cloner, and rejects junk", () => {
    const repo = makeRepo({ "a.py": "x=1\n" }), parent = path.dirname(repo), name = path.basename(repo);
    const cloneDir = fs.mkdtempSync(path.join(parent, "cl-"));
    try {
      expect(resolveTarget(repo, { cloneDir }).how).toBe("path");
      expect(resolveTarget(name, { cloneDir, cwd: "/", searchDirs: [parent] })).toMatchObject({ how: "local-name", root: repo });
      expect(() => resolveTarget("definitely-not-here-xyz", { cloneDir, cwd: "/", searchDirs: [parent] })).toThrow(/could not find/);
      const calls: string[] = [];
      const r = resolveTarget("https://github.com/o/proj", { cloneDir, clone: (u, d) => { calls.push(u); fs.mkdirSync(d); } });
      expect(r.how).toBe("cloned"); expect(calls).toEqual(["https://github.com/o/proj.git"]);
      expect(resolveTarget("o/proj", { cloneDir, clone: () => { throw new Error("should reuse"); } }).how).toBe("existing-clone");
      expect(() => resolveTarget("a/b/c/d", { cloneDir })).toThrow(/neither/);
    } finally { rm(repo); rm(cloneDir); }
  });
});
