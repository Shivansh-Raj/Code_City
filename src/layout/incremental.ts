import type { Graph } from "../types.js";
import type { Config } from "../config.js";
import { GAP, PAD_DIR, PAD_ZONE, computeServiceView, heightComplexity, heightSloc, leafWeightOf, type Layout, type LayoutEntry } from "./layout.js";
import { computeWorld, type World } from "./world.js";
import type { Rect } from "./treemap.js";

/**
 * Stable incremental layout: existing districts and buildings NEVER move or resize in footprint.
 *  - new files are placed into free space (the per-directory slack reserved by computeLayout) of their directory;
 *  - new directories become districts placed in free space of their parent;
 *  - deleted files lose their entry (their space stays free);
 *  - heights follow the current metrics (the only thing that changes for existing buildings).
 * If no free space remains, the new item goes to an overflow strip below the city and is flagged `overflow`.
 */
export interface LayoutDiff { entriesUpsert: Record<string, LayoutEntry>; entriesRemove: string[]; world: World; stats: Layout["stats"]; bounds: Rect }

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : ".");
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const overlaps = (a: Rect, b: Rect, m = 0.15) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.z < b.z + b.d + m && b.z < a.z + a.d + m;

export function extendLayout(prev: Layout, g: Graph, cfg: { height: Config["height"]; roleScale: Record<string, number> }): { layout: Layout; diff: LayoutDiff } {
  const entries: Record<string, LayoutEntry> = JSON.parse(JSON.stringify(prev.entries));
  const nodeById = new Map(g.nodes.map((n) => [n.id, n]));
  const hs = (role: string | null) => Math.sqrt(cfg.roleScale[role ?? "aux"] ?? 1);
  const bounds = prev.bounds;
  const parentOf = (id: string, e: LayoutEntry) => (e.kind === "archive" ? id.slice("archive:".length) : e.kind === "building" ? dirOf(nodeById.get(id)?.path ?? id) : dirOf(id));
  const parents = new Map<string, string>();
  for (const [id, e] of Object.entries(entries)) parents.set(id, parentOf(id, e));

  // 1. removals
  const codeFiles = new Map(g.nodes.filter((n) => n.kind === "file" && !n.archive).map((n) => [n.id, n]));
  for (const [id, e] of Object.entries(entries)) if (e.kind === "building" && !codeFiles.has(id)) { delete entries[id]; parents.delete(id); }

  // 2. footprint scale learned from the existing layout (area per unit of weight)
  const ratios: number[] = [];
  for (const [id, e] of Object.entries(entries)) {
    const n = nodeById.get(id);
    if (e.kind !== "building" || !n) continue;
    ratios.push(((e.rect.w + 2 * GAP) * (e.rect.d + 2 * GAP)) / leafWeightOf(n, cfg.roleScale[n.role ?? "aux"] ?? 1));
  }
  ratios.sort((a, b) => a - b);
  const kScale = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 1.2;

  // 3. free-space search inside a parent's inner rectangle
  let overflowX = bounds.x, overflowZ = bounds.z + bounds.d + 6;
  const innerOf = (dir: string): Rect => {
    if (dir === ".") return bounds;
    const e = entries[dir], pad = Math.min(e.kind === "zone" ? PAD_ZONE : PAD_DIR, e.rect.w * 0.2, e.rect.d * 0.2);
    return { x: e.rect.x + pad, z: e.rect.z + pad, w: e.rect.w - 2 * pad, d: e.rect.d - 2 * pad };
  };
  // everything inside `dir` (any depth) blocks space: ancestors' free space must not overlap descendants' buildings
  const isWithin = (id: string, dir: string) => { let p = parents.get(id); while (p !== undefined) { if (p === dir) return true; if (p === ".") return false; p = parents.get(p); } return false; };
  const findFree = (dir: string, w: number, d: number): Rect | null => {
    const inner = innerOf(dir);
    const occ: Rect[] = [];
    for (const [id, e] of Object.entries(entries)) if (isWithin(id, dir)) occ.push(e.kind === "building" || e.kind === "archive" ? { x: e.rect.x - GAP, z: e.rect.z - GAP, w: e.rect.w + 2 * GAP, d: e.rect.d + 2 * GAP } : e.rect);
    for (let z = inner.z; z + d <= inner.z + inner.d + 1e-6; z += 0.5)
      for (let x = inner.x; x + w <= inner.x + inner.w + 1e-6; x += 0.5) {
        const r = { x, z, w, d };
        if (!occ.some((o) => overlaps(r, o, 0.01))) return r;
      }
    return null;
  };
  const depthOf = (dir: string) => (dir === "." ? -1 : entries[dir].depth);
  /** Try the directory itself, then each ancestor's free space (nearest first), shrinking the footprint down to 50%; last resort: strip below the city. */
  const placeLeaf = (id: string, dir: string, weight: number): { rect: Rect; overflow: boolean } => {
    let side = Math.sqrt(weight * kScale);
    for (let d = dir; ; d = dirOf(d)) {
      for (const f of [1, 0.85, 0.72, 0.6, 0.5]) {
        const s = Math.max(3.2, side * f), r = findFree(d, s, s);
        if (r) return { rect: { x: r.x + GAP, z: r.z + GAP, w: s - 2 * GAP, d: s - 2 * GAP }, overflow: d !== dir };
      }
      if (d === ".") break;
    }
    side = Math.max(3.2, side * 0.6);
    const r = { x: overflowX + GAP, z: overflowZ + GAP, w: side - 2 * GAP, d: side - 2 * GAP };
    overflowX += side + 1; if (overflowX > bounds.x + bounds.w) { overflowX = bounds.x; overflowZ += side + 1; }
    return { rect: r, overflow: true };
  };
  const ensureDir = (dir: string) => {
    if (dir === "." || entries[dir]) return;
    const parent = dirOf(dir);
    ensureDir(parent);
    const size = parent === "." ? 14 : 10;
    const r = findFree(parent, size, size) ?? (() => { const o = { x: overflowX, z: overflowZ, w: size, d: size }; overflowX += size + 1; return o; })();
    entries[dir] = { rect: r, depth: parent === "." ? 0 : depthOf(parent) + 1, kind: parent === "." ? "zone" : "district" };
    parents.set(dir, parent);
  };

  // 4. additions (sorted: deterministic), then height updates
  const added: string[] = [];
  for (const id of [...codeFiles.keys()].sort()) {
    if (entries[id]) continue;
    const n = codeFiles.get(id)!, dir = dirOf(n.path);
    ensureDir(dir);
    const { rect, overflow } = placeLeaf(id, dir, leafWeightOf(n, cfg.roleScale[n.role ?? "aux"] ?? 1));
    entries[id] = { rect, depth: depthOf(dir) + 1, kind: "building", ...(overflow ? { overflow: true } : {}) };
    parents.set(id, dir); added.push(id);
  }
  for (const [id, e] of Object.entries(entries)) {
    if (e.kind !== "building") continue;
    const n = nodeById.get(id)!, k = hs(n.role);
    e.h = +(heightSloc(n.metrics.sloc ?? 0, cfg.height) * k).toFixed(2);
    e.hComplexity = +(heightComplexity(n.metrics.complexity ?? 1, cfg.height) * k).toFixed(2);
  }
  // archive lots: keep counts current, drop empty lots, add lots for directories that gained non-code files
  const archiveCount = new Map<string, number>();
  for (const n of g.nodes) if (n.kind === "file" && n.archive) archiveCount.set(n.parent!, (archiveCount.get(n.parent!) ?? 0) + 1);
  for (const [id, e] of Object.entries(entries)) if (e.kind === "archive") { const c = archiveCount.get(id.slice(8)) ?? 0; if (!c) { delete entries[id]; parents.delete(id); } else e.files = c; }
  for (const [dir, c] of [...archiveCount].sort()) {
    const id = `archive:${dir}`;
    if (entries[id] || (dir !== "." && !entries[dir])) continue;
    const role = nodeById.get(dir)?.role ?? "aux";
    entries[id] = { rect: placeLeaf(id, dir, (cfg.roleScale[role] ?? 1) * (5 + 1.2 * Math.sqrt(c))).rect, depth: depthOf(dir) + 1, kind: "archive", files: c };
    parents.set(id, dir);
  }
  for (const e of Object.values(entries)) e.rect = { x: r3(e.rect.x), z: r3(e.rect.z), w: r3(e.rect.w), d: r3(e.rect.d) };

  // 5. derived data
  const world = computeWorld(g, entries, bounds, [], prev.world);
  const stats = { buildings: 0, districts: 0, archiveLots: 0 };
  for (const e of Object.values(entries)) { if (e.kind === "building") stats.buildings++; else if (e.kind === "archive") stats.archiveLots++; else stats.districts++; }
  const layout: Layout = { ...prev, entries, world, stats, serviceView: computeServiceView(g, cfg.height, cfg.roleScale) };

  const upsert: Record<string, LayoutEntry> = {};
  for (const [id, e] of Object.entries(entries)) if (JSON.stringify(prev.entries[id]) !== JSON.stringify(e)) upsert[id] = e;
  const remove = Object.keys(prev.entries).filter((id) => !entries[id]);
  void added;
  return { layout, diff: { entriesUpsert: upsert, entriesRemove: remove, world, stats, bounds } };
}

/** Difference between two layouts of the same city (forward or backward in time): changed/new entries and removed ids. */
export function diffLayouts(a: Layout, b: Layout): LayoutDiff {
  const entriesUpsert: Record<string, LayoutEntry> = {}, entriesRemove: string[] = [];
  for (const [id, e] of Object.entries(b.entries)) {
    const o = a.entries[id];
    if (!o || o.kind !== e.kind || o.h !== e.h || o.hComplexity !== e.hComplexity || o.rect.x !== e.rect.x || o.rect.z !== e.rect.z || o.rect.w !== e.rect.w || o.rect.d !== e.rect.d) entriesUpsert[id] = e;
  }
  for (const id of Object.keys(a.entries)) if (!b.entries[id]) entriesRemove.push(id);
  return { entriesUpsert, entriesRemove, world: b.world, stats: b.stats, bounds: b.bounds };
}

/** Apply a LayoutDiff to a layout (pure). */
export function applyLayoutDiff(l: Layout, d: LayoutDiff): Layout {
  const entries = { ...l.entries };
  for (const id of d.entriesRemove) delete entries[id];
  Object.assign(entries, d.entriesUpsert);
  return { ...l, entries, world: d.world, stats: d.stats, bounds: d.bounds };
}
