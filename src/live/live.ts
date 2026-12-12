import { EventEmitter } from "node:events";
import chokidar, { type FSWatcher } from "chokidar";
import path from "node:path";
import { RepoAnalyzer } from "../analyzer/analyze.js";
import { makeIgnore } from "../analyzer/walk.js";
import type { Config } from "../config.js";
import type { Graph } from "../types.js";
import { computeLayout, type Layout } from "../layout/layout.js";
import { extendLayout, type LayoutDiff } from "../layout/incremental.js";
import { diffGraphs, summarize, type ChangeNote, type GraphDiff } from "./diff.js";

export interface LiveUpdate {
  type: "diff"; seq: number; at: string;
  files: { added: string[]; changed: string[]; removed: string[] };
  graph: GraphDiff; layout: LayoutDiff; notes: ChangeNote[]; took: { analyzeMs: number };
}

/**
 * Owns the live state of a repo: analyzer cache, graph, layout, sequence number.
 * `update()` re-parses only changed files, diffs the graph and extends the layout stably. A chokidar watcher calls it (debounced).
 */
export class LiveCity extends EventEmitter {
  seq = 0;
  graph!: Graph;
  layout!: Layout;
  private watcher: FSWatcher | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private pending = false;

  constructor(readonly analyzer: RepoAnalyzer, private debounceMs = 350, private log: (m: string) => void = () => {}) { super(); }

  get cfg(): Config { return this.analyzer.cfg; }

  init() {
    this.analyzer.refresh();
    this.graph = this.analyzer.build();
    this.graph.meta.seq = this.seq;
    this.layout = computeLayout(this.graph, this.cfg.height, this.cfg.layout.roleScale);
  }

  /** Re-analyze what changed; returns null when nothing relevant changed. */
  update(): LiveUpdate | null {
    const t0 = Date.now();
    const files = this.analyzer.refresh();
    if (!files.added.length && !files.changed.length && !files.removed.length) return null;
    const next = this.analyzer.build();
    const graph = diffGraphs(this.graph, next);
    const notes = summarize(this.graph, next);
    const { layout, diff } = extendLayout(this.layout, next, { height: this.cfg.height, roleScale: this.cfg.layout.roleScale });
    this.seq++;
    next.meta.seq = this.seq; graph.meta = next.meta;
    this.graph = next; this.layout = layout;
    const upd: LiveUpdate = { type: "diff", seq: this.seq, at: new Date().toISOString(), files, graph, layout: diff, notes, took: { analyzeMs: Date.now() - t0 } };
    this.emit("update", upd);
    return upd;
  }

  start() {
    const ignored = makeIgnore(this.cfg.ignore);
    const root = this.analyzer.root;
    this.watcher = chokidar.watch(root, {
      ignoreInitial: true, persistent: true,
      ignored: (p: string) => { const rel = path.relative(root, p).split(path.sep).join("/"); return rel.startsWith(".git/") || rel === ".git" || (!!rel && (ignored(rel) || ignored(rel + "/x"))); },
      awaitWriteFinish: { stabilityThreshold: 120, pollInterval: 40 },
    });
    this.watcher.on("all", () => this.schedule());
    return new Promise<void>((resolve) => this.watcher!.on("ready", () => resolve()));
  }

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), this.debounceMs);
  }

  private run() {
    if (this.running) { this.pending = true; return; }
    this.running = true;
    try { this.update(); } catch (e) { this.log(`live update failed: ${(e as Error).message}`); this.emit("error", e); }
    this.running = false;
    if (this.pending) { this.pending = false; this.schedule(); }
  }

  async stop() { if (this.timer) clearTimeout(this.timer); await this.watcher?.close(); }
}
