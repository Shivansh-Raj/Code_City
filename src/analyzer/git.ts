import { execFileSync } from "node:child_process";
import type { Graph } from "../types.js";

export interface FileGit { commits: number; recent: number; authors: Map<string, number>; last: number; added: number; deleted: number }
export interface GitInfo { available: boolean; refTime: number; files: Map<string, FileGit>; commitCount: number; reason?: string }

/**
 * Parse `git log --numstat` once for the whole repo. Time windows are anchored at the newest commit (not the wall clock)
 * so results are deterministic and meaningful for repos that have not been touched recently. Renames are not followed
 * (history of a renamed file starts at the rename); this is a documented limitation.
 */
export function readGit(root: string, windowDays: number, maxCommits = 20000): GitInfo {
  let out: string;
  try {
    out = execFileSync("git", ["-C", root, "log", `-n${maxCommits}`, "--no-renames", "--format=COMMIT\x1f%an\x1f%at", "--numstat"], {
      maxBuffer: 512 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
    }).toString("utf8");
  } catch (e) {
    return { available: false, refTime: 0, files: new Map(), commitCount: 0, reason: "not a git repository or git unavailable" };
  }
  const commits: { author: string; at: number; files: [string, number, number][] }[] = [];
  let cur: (typeof commits)[number] | null = null;
  for (const line of out.split("\n")) {
    if (line.startsWith("COMMIT\x1f")) {
      const [, author, at] = line.split("\x1f");
      cur = { author, at: Number(at), files: [] }; commits.push(cur);
    } else if (line && cur) {
      const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
      if (m) cur.files.push([m[3], m[1] === "-" ? 0 : +m[1], m[2] === "-" ? 0 : +m[2]]);
    }
  }
  const refTime = commits.reduce((mx, c) => Math.max(mx, c.at), 0);
  const cutoff = refTime - windowDays * 86400;
  const files = new Map<string, FileGit>();
  for (const c of commits) for (const [p, a, d] of c.files) {
    let f = files.get(p);
    if (!f) { f = { commits: 0, recent: 0, authors: new Map(), last: 0, added: 0, deleted: 0 }; files.set(p, f); }
    f.commits++; if (c.at >= cutoff) f.recent++;
    f.authors.set(c.author, (f.authors.get(c.author) ?? 0) + 1);
    f.last = Math.max(f.last, c.at); f.added += a; f.deleted += d;
  }
  return { available: commits.length > 0, refTime, files, commitCount: commits.length };
}

/** Attach churn/authors to file nodes. Untracked or never-committed files get zeros (they are new work). */
export function applyWorktree(graph: Graph, wt: Map<string, "modified" | "new" | "deleted"> | null): void {
  if (!wt) return;
  let modified = 0, added = 0, deleted = 0;
  for (const n of graph.nodes) {
    if (n.kind !== "file") continue;
    const k = wt.get(n.path); if (!k || k === "deleted") continue;
    n.metrics.changed = k === "new" ? 2 : 1; if (k === "new") added++; else modified++;
  }
  for (const k of wt.values()) if (k === "deleted") deleted++;
  graph.meta.worktree = { modified, added, deleted };
}

export function applyGit(graph: Graph, info: GitInfo): void {
  graph.meta.toolReports.git = info.available ? "used" : "none";
  if (info.available) graph.meta.git = { commits: info.commitCount, refTime: info.refTime };
  if (!info.available) { graph.meta.notes.push(`git history unavailable (${info.reason ?? "no commits"}): churn and authors factors have no data`); return; }
  graph.meta.notes.push(`git: ${info.commitCount} commits analyzed; churn window anchored at newest commit ${new Date(info.refTime * 1000).toISOString().slice(0, 10)}`);
  for (const n of graph.nodes) {
    if (n.kind !== "file" || n.archive) continue;
    const g = info.files.get(n.path);
    n.metrics.churnTotal = g?.commits ?? 0;
    n.metrics.churn30d = g?.recent ?? 0;
    n.metrics.authors = g?.authors.size ?? 0;
    n.metrics.linesChanged = (g?.added ?? 0) + (g?.deleted ?? 0);
    if (g) {
      n.metrics.lastCommit = new Date(g.last * 1000).toISOString();
      n.owners = [...g.authors].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 3).map(([name, commits]) => ({ name, commits }));
    }
  }
}

/** Uncommitted changes (read-only `git status`, no index refresh): modified / new / deleted files relative to HEAD. */
export function readWorktree(root: string): Map<string, "modified" | "new" | "deleted"> | null {
  let out: string;
  try {
    out = execFileSync("git", ["--no-optional-locks", "-C", root, "status", "--porcelain=v1", "-z", "-uall"], { maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).toString("utf8");
  } catch { return null; }
  const res = new Map<string, "modified" | "new" | "deleted">();
  const parts = out.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i]; if (e.length < 4) continue;
    const x = e[0], y = e[1], file = e.slice(3);
    if (x === "R" || x === "C") i++; // rename/copy: next field is the source path
    res.set(file, x === "?" || x === "A" || x === "R" || x === "C" ? "new" : x === "D" || y === "D" ? "deleted" : "modified");
  }
  return res;
}
