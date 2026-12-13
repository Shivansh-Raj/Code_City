import { execFileSync } from "node:child_process";
import { SAFE_GIT, gitEnv } from "../gitsafe.js";
import type { Graph } from "../types.js";

export interface FileGit { commits: number; recent: number; authors: Map<string, number>; last: number; added: number; deleted: number }
export interface GitInfo { available: boolean; refTime: number; files: Map<string, FileGit>; commitCount: number; reason?: string }

/**
 * Parse `git log --numstat` once for the whole repo. Time windows are anchored at the newest commit (not the wall clock)
 * so results are deterministic and meaningful for repos that have not been touched recently. Renames are not followed
 * (history of a renamed file starts at the rename); this is a documented limitation.
 */
const gitCache = new Map<string, { key: string; info: GitInfo }>();
/** History only changes when HEAD moves, so live updates (file edits) reuse the parsed log instead of re-reading every commit. */
export function readGit(root: string, windowDays: number, maxCommits = 20000): GitInfo {
  let head = "";
  try { head = execFileSync("git", [...SAFE_GIT, "-C", root, "rev-parse", "HEAD"], { stdio: ["ignore", "pipe", "ignore"], env: gitEnv() }).toString().trim(); } catch { /* no commits or not a repo */ }
  const key = `${head}|${windowDays}|${maxCommits}`;
  const hit = head ? gitCache.get(root) : undefined;
  if (hit && hit.key === key) return hit.info;
  const info = readGitUncached(root, windowDays, maxCommits);
  if (head) gitCache.set(root, { key, info });
  return info;
}

function readGitUncached(root: string, windowDays: number, maxCommits: number): GitInfo {
  let out: string;
  try {
    out = execFileSync("git", [...SAFE_GIT, "-C", root, "log", `-n${maxCommits}`, "--no-renames", "--format=COMMIT\x1f%aN\x1f%at\x1f%aE", "--numstat"], {
      maxBuffer: 512 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"], env: gitEnv(),
    }).toString("utf8");
  } catch (e) {
    return { available: false, refTime: 0, files: new Map(), commitCount: 0, reason: "not a git repository or git unavailable" };
  }
  const commits: { author: string; at: number; email: string; files: [string, number, number][] }[] = [];
  let cur: (typeof commits)[number] | null = null;
  for (const line of out.split("\n")) {
    if (line.startsWith("COMMIT\x1f")) {
      const [, author, at, email = ""] = line.split("\x1f");
      cur = { author, at: Number(at), email: email.toLowerCase().replace(/^\d+\+/, ""), files: [] }; commits.push(cur);
    } else if (line && cur) {
      const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
      if (m) cur.files.push([m[3], m[1] === "-" ? 0 : +m[1], m[2] === "-" ? 0 : +m[2]]);
    }
  }
  mergeAliases(commits);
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
    out = execFileSync("git", [...SAFE_GIT, "--no-optional-locks", "-C", root, "status", "--porcelain=v1", "-z", "-uall"], { maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"], env: gitEnv() }).toString("utf8");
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

/**
 * One person often commits under several names (laptop vs web UI, renamed accounts). `%aN` already applies .mailmap; on top of that,
 * names sharing an email (GitHub noreply numeric prefix stripped) or differing only in case/spacing are merged into the most frequent spelling.
 * Emails are used only for this grouping and are never stored in the graph.
 */
export function mergeAliases(commits: { author: string; email: string }[]): void {
  const key = (c: { author: string; email: string }) => (c.email && !/^(noreply|none|unknown)@/.test(c.email) ? "e:" + c.email : "n:" + c.author.toLowerCase().replace(/\s+/g, " ").trim());
  const groups = new Map<string, Map<string, number>>();
  for (const c of commits) { const g = groups.get(key(c)) ?? groups.set(key(c), new Map()).get(key(c))!; g.set(c.author, (g.get(c.author) ?? 0) + 1); }
  const canon = new Map<string, string>();
  for (const [k, names] of groups) canon.set(k, [...names].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0]);
  // second pass: names equal ignoring case/spacing across different emails are the same person too
  const byName = new Map<string, string>();
  for (const name of canon.values()) { const n = name.toLowerCase().replace(/\s+/g, " ").trim(); if (!byName.has(n)) byName.set(n, name); }
  for (const c of commits) { const name = canon.get(key(c))!; c.author = byName.get(name.toLowerCase().replace(/\s+/g, " ").trim()) ?? name; }
}
