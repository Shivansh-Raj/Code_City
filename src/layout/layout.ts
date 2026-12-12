import type { Graph, GraphNode } from "../types.js";
import type { Config } from "../config.js";
import { Rect, squarify } from "./treemap.js";
import { computeWorld, type World } from "./world.js";

/**
 * Deterministic city layout (file-level view): zone -> directory districts -> file buildings.
 * Non-code files of a directory merge into ONE flat "archive lot" so hundreds of artifacts do not eat the map.
 * Output depends only on the graph's structure and metrics, never on time or randomness.
 */
export interface LayoutEntry {
  rect: Rect; // district bounds (dirs/zones) or building footprint (files, archive lots)
  depth: number;
  kind: "zone" | "district" | "building" | "archive";
  h?: number; // building height by sloc scale
  hComplexity?: number; // building height by complexity scale
  files?: number; // archive lots: number of files merged
}
export interface Layout {
  version: 1;
  view: "file";
  bounds: Rect;
  entries: Record<string, LayoutEntry>;
  world: World; // roads, bridges, outer island (externals) and anchors
  height: Config["height"];
  stats: { buildings: number; districts: number; archiveLots: number };
}

const PAD_ZONE = 3.2, PAD_DIR = 1.1, GAP = 0.9; // world units

export const heightSloc = (sloc: number, h: Config["height"]) => Math.min(h.max, Math.max(h.min, h.k * Math.sqrt(sloc)));
export const heightComplexity = (cx: number, h: Config["height"]) => Math.min(h.max, Math.max(h.min, h.k * 2.2 * Math.sqrt(cx * 6)));

interface TNode { id: string; kind: LayoutEntry["kind"]; children: TNode[]; w: number; files?: number; node?: GraphNode; pad: number }

const leafWeight = (n: GraphNode, scale: number) => scale * (16 + 4 * Math.sqrt(n.metrics.functions ?? 0) + 0.5 * Math.sqrt(n.metrics.sloc ?? 0));

function buildTree(g: Graph, roleScale: Record<string, number>): TNode {
  const sc = (role: string | null) => roleScale[role ?? "aux"] ?? 1;
  const byParent = new Map<string, GraphNode[]>();
  for (const n of g.nodes) if ((n.kind === "dir" || n.kind === "file") && n.parent) (byParent.get(n.parent) ?? byParent.set(n.parent, []).get(n.parent)!).push(n);
  const nodeRole = (id: string) => g.nodes.find((n) => n.id === id)?.role ?? null;
  const build = (dirId: string, depth: number): TNode => {
    const kids = (byParent.get(dirId) ?? []).slice().sort((a, b) => (a.id < b.id ? -1 : 1));
    const children: TNode[] = [];
    let archive = 0;
    for (const k of kids) {
      if (k.kind === "dir") { const t = build(k.id, depth + 1); if (t.w > 0) children.push(t); }
      else if (k.archive) archive++;
      else children.push({ id: k.id, kind: "building", children: [], w: leafWeight(k, sc(k.role)), node: k, pad: 0 });
    }
    if (archive) children.push({ id: `archive:${dirId}`, kind: "archive", children: [], w: sc(nodeRole(dirId)) * (5 + 1.2 * Math.sqrt(archive)), files: archive, pad: 0 });
    const pad = depth === 0 ? PAD_ZONE : PAD_DIR;
    const s = children.reduce((a, c) => a + c.w, 0);
    // inflate by the padding so children keep their intended footprint
    return { id: dirId, kind: depth === 0 ? "zone" : "district", children, pad, w: s > 0 ? (Math.sqrt(s) + 2 * pad) ** 2 : 0 };
  };
  // the repo root's direct files are grouped under a pseudo-zone "(root)"
  const root = build(".", -1);
  return root;
}

export function computeLayout(g: Graph, height: Config["height"], roleScale: Record<string, number> = { product: 1, tests: 0.5, aux: 0.35 }): Layout {
  const root = buildTree(g, roleScale);
  const entries: Record<string, LayoutEntry> = {};
  const stats = { buildings: 0, districts: 0, archiveLots: 0 };
  const side = Math.sqrt(root.w);
  const bounds: Rect = { x: 0, z: 0, w: side * 1.25, d: side / 1.25 };

  const place = (t: TNode, rect: Rect, depth: number) => {
    if (t.kind === "building" || t.kind === "archive") {
      const gap = Math.min(GAP, rect.w * 0.2, rect.d * 0.2);
      const r = { x: rect.x + gap, z: rect.z + gap, w: Math.max(0.5, rect.w - 2 * gap), d: Math.max(0.5, rect.d - 2 * gap) };
      const e: LayoutEntry = { rect: r, depth, kind: t.kind };
      if (t.kind === "building") {
        const m = t.node!.metrics;
        // zones drawn at reduced footprint scale s are drawn at uniform linear scale sqrt(s), so building proportions stay true
        const hs = Math.sqrt(roleScale[t.node!.role ?? "aux"] ?? 1);
        e.h = +(heightSloc(m.sloc ?? 0, height) * hs).toFixed(2);
        e.hComplexity = +(heightComplexity(m.complexity ?? 1, height) * hs).toFixed(2);
        stats.buildings++;
      } else { e.files = t.files; stats.archiveLots++; }
      entries[t.id] = e;
      return;
    }
    if (t.id !== ".") { entries[t.id] = { rect, depth, kind: t.kind }; stats.districts++; }
    const pad = Math.min(t.pad, rect.w * 0.2, rect.d * 0.2); // tiny districts must still have an interior
    const inner: Rect = { x: rect.x + pad, z: rect.z + pad, w: rect.w - 2 * pad, d: rect.d - 2 * pad };
    for (const { item, rect: r } of squarify(t.children.map((c) => ({ weight: c.w, id: c.id, data: c })), inner)) place(item.data, r, depth + 1);
  };
  // root has no padding of its own; zones are its direct children
  place({ ...root, pad: 0 }, bounds, -1);
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  for (const e of Object.values(entries)) e.rect = { x: r3(e.rect.x), z: r3(e.rect.z), w: r3(e.rect.w), d: r3(e.rect.d) };
  const world = computeWorld(g, entries, bounds);
  return { version: 1, view: "file", bounds, entries, world, height, stats };
}
