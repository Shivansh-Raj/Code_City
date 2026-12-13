import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { SAFE_GIT } from "../gitsafe.js";

/** Convert a glob (`**`, `*`, `?`) to a RegExp over `/`-separated relative paths. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") { i++; re += "(?:.*/)?"; } else re += ".*";
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + re + "$");
}

export function makeIgnore(globs: string[]): (rel: string) => boolean {
  const res = globs.map(globToRegExp);
  return (rel) => res.some((r) => r.test(rel));
}

export interface WalkResult {
  files: string[]; // relative, sorted, `/` separated
  usedGit: boolean;
}

/** List candidate files. Uses git (tracked + untracked-not-ignored) so .gitignore is honored; falls back to a manual walk. */
export function listFiles(root: string, ignoreGlobs: string[]): WalkResult {
  const ignored = makeIgnore(ignoreGlobs);
  const keepLock = (f: string) => /(^|\/)(package-lock\.json|[^/]*\.lock\.txt)$/.test(f) && !/(^|\/)(node_modules|vendor|dist|build)\//.test(f);
  let files: string[] = [];
  let usedGit = false;
  if (fs.existsSync(path.join(root, ".git"))) {
    try {
      const out = execFileSync("git", [...SAFE_GIT, "-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
        maxBuffer: 256 * 1024 * 1024,
      }).toString("utf8");
      files = out.split("\0").filter(Boolean);
      usedGit = true;
    } catch { /* fall through to manual walk */ }
  }
  if (!usedGit) {
    const walk = (dir: string) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, ent.name);
        const rel = path.relative(root, abs).split(path.sep).join("/");
        if (ent.isDirectory() ? ignored(rel) || ignored(rel + "/x") : ignored(rel) && !keepLock(rel)) continue;
        if (ent.isDirectory()) walk(abs);
        else if (ent.isFile()) files.push(rel);
      }
    };
    walk(root);
  }
  // lock files we read for dependency versions stay visible (as archive lots) even though the default ignore hides them as noise
  // symlinks are never followed: one pointing outside the repo (e.g. to /etc/passwd or ~/.ssh) would be read and analyzed as if it were the repo's own file
  const isRealFile = (f: string) => { try { return !fs.lstatSync(path.join(root, f)).isSymbolicLink(); } catch { return false; } };
  files = files.filter((f) => (!ignored(f) || keepLock(f)) && isRealFile(f));
  files = [...new Set(files)].sort();
  return { files, usedGit };
}
