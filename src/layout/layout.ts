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
  overflow?: boolean; // placed outside its own district because that district had no free space left (live updates)
}
export interface Layout {
  version: 1;
  view: "file";
  bounds: Rect;
  entries: Record<string, LayoutEntry>;
  world: World; // roads, bridges, outer island (externals) and anchors
  height: Config["height"];
  /** service-level view: one building per service (zones for tests/aux are one building each) */
  serviceView?: { bounds: Rect; entries: Record<string, LayoutEntry>; world: World; stats: Layout["stats"]; nodes: GraphNode[] };
  stats: { buildings: number; districts: number; archiveLots: number };
}

export const PAD_ZONE = 3.2, PAD_DIR = 1.1, GAP = 0.9; // world units
export const SLACK = 0.12; // fraction of free area reserved per directory for future files

export const leafWeightOf = (n: GraphNode, scale: number) => leafWeight(n, scale);
export const heightSloc = (sloc: number, h: Config["height"]) => Math.min(h.max, Math.max(h.min, h.k * Math.sqrt(sloc)));
export const heightComplexity = (cx: number, h: Config["height"]) => Math.min(h.max, Math.max(h.min, h.k * 2.2 * Math.sqrt(cx * 6)));

interface TNode { id: string; kind: LayoutEntry["kind"] | "slack"; children: TNode[]; w: number; files?: number; node?: GraphNode; pad: number }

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
    // reserve free space so files added later fit without moving anything (see incremental.ts); not rendered
    const sub = children.reduce((a, c) => a + c.w, 0);
    const leaves = children.filter((c) => c.kind === "building");
    const room = leaves.length ? Math.max(SLACK * sub, 1.2 * (leaves.reduce((a, c) => a + c.w, 0) / leaves.length)) : SLACK * sub; // at least one more average file
    if (sub > 0) children.push({ id: `slack:${dirId}`, kind: "slack", children: [], w: room, pad: 0 });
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
    if (t.kind === "slack") return;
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
  return { version: 1, view: "file", bounds, entries, world, height, stats, serviceView: computeServiceView(g, height, roleScale) };
}

/** Aggregate a service's own files (files whose `service` is this id) into a synthetic building node. */
function serviceNode(g: Graph, sid: string, bands: { watch: number; high: number; critical: number }): GraphNode | null {
  const files = g.nodes.filter((n) => n.kind === "file" && !n.archive && n.service === sid && n.metrics.sloc !== undefined);
  if (!files.length) return null;
  const sum = (k: string) => files.reduce((s, f) => s + ((f.metrics[k] as number) ?? 0), 0);
  const first = files[0];
  const owners = new Map<string, number>();
  for (const f of files) for (const o of f.owners ?? []) owners.set(o.name, (owners.get(o.name) ?? 0) + o.commits);
  let w = 0, ws = 0, max = 0, worst = "";
  for (const f of files) if (f.risk) { const x = Math.max(1, f.metrics.sloc ?? 1); w += x; ws += x * f.risk.score; if (f.risk.score > max) { max = f.risk.score; worst = f.id; } }
  const score = w ? +(0.6 * (ws / w) + 0.4 * max).toFixed(1) : 0;
  const level = score >= bands.critical ? "critical" : score >= bands.high ? "high" : score >= bands.watch ? "watch" : "healthy";
  return {
    id: `service:${sid}`, kind: "dir", name: sid, path: sid, parent: null, zone: first.zone, role: first.role, lang: null, service: sid, isService: true, quality: "none",
    metrics: { sloc: sum("sloc"), loc: sum("loc"), functions: sum("functions"), codeFiles: files.length, files: files.length, markers: sum("markers"), churnTotal: sum("churnTotal"), churn30d: sum("churn30d"),
      complexity: Math.max(...files.map((f) => f.metrics.complexity ?? 0)), fanIn: sum("fanIn"), fanOut: sum("fanOut"),
      lastCommit: files.map((f) => String(f.metrics.lastCommit ?? "")).sort().pop() || undefined },
    owners: [...owners].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, commits]) => ({ name, commits })),
    risk: w ? { score, level, droppedFactors: [], factors: [{ name: "worst file", raw: worst, normalized: max / 100, weight: 0.4, contribution: +(0.4 * max).toFixed(2) }, { name: "SLOC-weighted mean", raw: +(ws / w).toFixed(1), normalized: ws / w / 100, weight: 0.6, contribution: +(0.6 * (ws / w)).toFixed(2) }] } : undefined,
  };
}

export const SERVICE_HEIGHT_K = 0.42;

/** Service-level layout: each service is one building (windows = functions, height = sqrt(SLOC)); zones group them. */
export function computeServiceView(g: Graph, height: Config["height"], roleScale: Record<string, number>): NonNullable<Layout["serviceView"]> {
  const bands = g.meta.risk?.bands ?? { watch: 35, high: 60, critical: 80 };
  const sids = new Set<string>(g.meta.services);
  for (const n of g.nodes) if (n.kind === "dir" && n.isService && n.role !== "product") sids.add(n.id);
  const nodes = [...sids].sort().map((s) => serviceNode(g, s, bands)).filter((n): n is GraphNode => !!n);
  const byZone = new Map<string, GraphNode[]>();
  for (const n of nodes) (byZone.get(n.zone!) ?? byZone.set(n.zone!, []).get(n.zone!)!).push(n);
  const sc = (r: string | null) => roleScale[r ?? "aux"] ?? 1;
  const zoneTrees: TNode[] = [...byZone].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([zone, list]) => {
    const kids: TNode[] = list.map((n) => ({ id: n.id, kind: "building" as const, children: [], pad: 0, node: n, w: sc(n.role) * (24 + 7 * Math.sqrt(n.metrics.functions ?? 0) + 1.2 * Math.sqrt(n.metrics.sloc ?? 0)) }));
    const s = kids.reduce((a, c) => a + c.w, 0);
    return { id: zone, kind: "zone" as const, children: kids, pad: PAD_ZONE, w: (Math.sqrt(s) + 2 * PAD_ZONE) ** 2 };
  });
  const total = zoneTrees.reduce((a, c) => a + c.w, 0);
  const side = Math.sqrt(total);
  const bounds: Rect = { x: 0, z: 0, w: side * 1.25, d: side / 1.25 };
  const entries: Record<string, LayoutEntry> = {};
  const stats = { buildings: 0, districts: 0, archiveLots: 0 };
  const place = (t: TNode, rect: Rect, depth: number) => {
    if (t.kind === "building") {
      const gap = Math.min(GAP * 1.5, rect.w * 0.2, rect.d * 0.2), m = t.node!.metrics, hs = Math.sqrt(sc(t.node!.role));
      entries[t.id] = { rect: { x: rect.x + gap, z: rect.z + gap, w: rect.w - 2 * gap, d: rect.d - 2 * gap }, depth, kind: "building",
        h: +(Math.min(height.max, Math.max(height.min, SERVICE_HEIGHT_K * Math.sqrt(m.sloc ?? 0))) * hs).toFixed(2),
        hComplexity: +(Math.min(height.max, Math.max(height.min, height.k * 2.2 * Math.sqrt((m.complexity ?? 1) * 6))) * hs).toFixed(2) };
      stats.buildings++; return;
    }
    entries[t.id] = { rect, depth, kind: "zone" }; stats.districts++;
    const pad = Math.min(t.pad, rect.w * 0.2, rect.d * 0.2);
    const inner = { x: rect.x + pad, z: rect.z + pad, w: rect.w - 2 * pad, d: rect.d - 2 * pad };
    for (const { item, rect: r } of squarify(t.children.map((c) => ({ weight: c.w, id: c.id, data: c })), inner)) place(item.data, r, depth + 1);
  };
  for (const { item, rect } of squarify(zoneTrees.map((c) => ({ weight: c.w, id: c.id, data: c })), bounds)) place(item.data, rect, 0);
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  for (const e of Object.values(entries)) e.rect = { x: r3(e.rect.x), z: r3(e.rect.z), w: r3(e.rect.w), d: r3(e.rect.d) };
  return { bounds, entries, world: computeWorld(g, entries, bounds, nodes), stats, nodes };
}
