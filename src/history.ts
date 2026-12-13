import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { SAFE_GIT, gitEnv } from "./gitsafe.js";
import { RepoAnalyzer } from "./analyzer/analyze.js";
import type { Config } from "./config.js";
import type { Graph } from "./types.js";
import type { Layout } from "./layout/layout.js";
import { diffLayouts, extendLayout } from "./layout/incremental.js";
import { diffGraphs, summarize } from "./live/diff.js";
import type { LiveUpdate } from "./live/live.js";

/**
 * Time travel: snapshots of the repo at sampled commits, joined by forward and backward diffs.
 * The source repo is never touched: a throwaway local clone inside the project's cache dir is checked out commit by commit
 * (hooks disabled, nothing from it is executed) and analyzed incrementally. Layouts are derived BACKWARD from the live layout,
 * so the last frame is exactly the city on screen and buildings keep their positions throughout.
 */
export interface Frame { sha: string; at: number; author: string; subject: string; files: number }
export interface Timeline { frames: Frame[]; steps: { fwd: LiveUpdate; back: LiveUpdate }[]; took: { ms: number } }

const git = (cwd: string, args: string[], maxBuffer = 64 * 1024 * 1024) =>
  execFileSync("git", [...SAFE_GIT, "-C", cwd, ...args], { maxBuffer, stdio: ["ignore", "pipe", "ignore"], env: gitEnv() }).toString("utf8");

export function sampleCommits(root: string, n: number): Omit<Frame, "files">[] {
  const out = git(root, ["log", "--first-parent", "--reverse", "--format=%H\x1f%at\x1f%an\x1f%s"]).trim();
  if (!out) return [];
  const all = out.split("\n").map((l) => { const [sha, at, author, subject] = l.split("\x1f"); return { sha, at: +at, author, subject }; });
  if (all.length <= n) return all;
  const idx = new Set<number>();
  for (let i = 0; i < n; i++) idx.add(Math.round((i * (all.length - 1)) / (n - 1)));
  return [...idx].sort((a, b) => a - b).map((i) => all[i]);
}

function fileSets(prev: Graph, next: Graph) {
  const code = (g: Graph) => new Map(g.nodes.filter((n) => n.kind === "file" && !n.archive).map((n) => [n.id, n.metrics.sloc ?? 0]));
  const a = code(prev), b = code(next);
  return {
    added: [...b.keys()].filter((k) => !a.has(k)), removed: [...a.keys()].filter((k) => !b.has(k)),
    changed: [...b.keys()].filter((k) => a.has(k) && a.get(k) !== b.get(k)),
  };
}

export async function buildTimeline(opts: {
  root: string; cacheDir: string; cfg: Config; liveGraph: Graph; liveLayout: Layout; steps?: number;
  onProgress?: (done: number, total: number, msg: string) => void; log?: (m: string) => void;
}): Promise<Timeline> {
  const t0 = Date.now(), log = opts.log ?? (() => {});
  const picks = sampleCommits(opts.root, Math.max(2, opts.steps ?? 24));
  if (picks.length < 2) throw new Error("need at least 2 commits for time travel");
  const clone = path.join(opts.cacheDir, "timeline-clone");
  if (!path.resolve(clone).startsWith(path.resolve(opts.cacheDir))) throw new Error("unsafe clone path");
  fs.rmSync(clone, { recursive: true, force: true });
  fs.mkdirSync(opts.cacheDir, { recursive: true });
  execFileSync("git", [...SAFE_GIT, "clone", "--quiet", "--local", "--no-hardlinks", "--template=", opts.root, clone], { stdio: "ignore" });
  const analyzer = new RepoAnalyzer(clone, { config: opts.cfg, log: () => {} });
  const graphs: Graph[] = [];
  for (let i = 0; i < picks.length; i++) {
    opts.onProgress?.(i, picks.length + 1, `analyzing commit ${i + 1}/${picks.length}`);
    git(clone, ["checkout", "--quiet", "--force", "--detach", picks[i].sha]);
    analyzer.refresh();
    const g = analyzer.build();
    g.meta.repo = opts.liveGraph.meta.repo; g.meta.root = opts.liveGraph.meta.root; g.meta.commit = picks[i].sha;
    graphs.push(g);
    await new Promise((r) => setImmediate(r)); // keep the server responsive between (synchronous) analyses
  }
  opts.onProgress?.(picks.length, picks.length + 1, "laying out");
  // the newest sampled commit is replaced by the live state so the last frame IS the city on screen
  const last = picks.length - 1;
  const liveIsHead = opts.liveGraph.meta.commit === picks[last].sha || git(opts.root, ["rev-parse", "HEAD"]).trim() === picks[last].sha;
  if (liveIsHead) graphs[last] = opts.liveGraph;
  const layouts: Layout[] = new Array(picks.length);
  layouts[last] = opts.liveLayout;
  const rs = opts.cfg.layout.roleScale;
  for (let i = last - 1; i >= 0; i--) layouts[i] = extendLayout(layouts[i + 1], graphs[i], { height: opts.cfg.height, roleScale: rs }).layout;
  const mk = (from: number, to: number, seq: number): LiveUpdate => {
    const A = graphs[from], B = graphs[to];
    const g = diffGraphs(A, B); g.meta = B.meta;
    return { type: "diff", seq, at: new Date(picks[to].at * 1000).toISOString(), files: fileSets(A, B), graph: g, layout: diffLayouts(layouts[from], layouts[to]), notes: summarize(A, B), took: { analyzeMs: 0 } };
  };
  const steps: Timeline["steps"] = [];
  for (let i = 0; i < last; i++) steps.push({ fwd: mk(i, i + 1, i + 1), back: mk(i + 1, i, i) });
  // frame 0 = the empty city before the first commit; stepping forward raises the first commit's files
  const emptyG: Graph = { ...graphs[0], nodes: [], edges: [], issues: [] };
  const emptyL: Layout = { ...layouts[0], entries: {}, stats: { buildings: 0, districts: 0, archiveLots: 0 } };
  const g0 = diffGraphs(emptyG, graphs[0]); g0.meta = graphs[0].meta;
  const at0 = new Date(picks[0].at * 1000).toISOString();
  const lay = (from: Layout, to: Layout) => diffLayouts(from, to);
  steps.unshift({
    fwd: { type: "diff", seq: 0, at: at0, files: fileSets(emptyG, graphs[0]), graph: g0, layout: lay(emptyL, layouts[0]), notes: summarize(emptyG, graphs[0]), took: { analyzeMs: 0 } },
    back: { type: "diff", seq: 0, at: at0, files: fileSets(graphs[0], emptyG), graph: diffGraphs(graphs[0], emptyG), layout: lay(layouts[0], emptyL), notes: summarize(graphs[0], emptyG), took: { analyzeMs: 0 } },
  });
  const frames: Frame[] = picks.map((p, i) => ({ ...p, files: graphs[i].nodes.filter((n) => n.kind === "file" && !n.archive).length }));
  frames.unshift({ sha: "", at: picks[0].at, author: "", subject: "empty repository: before the first commit", files: 0 });
  fs.rmSync(clone, { recursive: true, force: true });
  opts.onProgress?.(picks.length + 1, picks.length + 1, "done");
  log(`timeline: ${frames.length} frames in ${Date.now() - t0}ms`);
  return { frames, steps, took: { ms: Date.now() - t0 } };
}
