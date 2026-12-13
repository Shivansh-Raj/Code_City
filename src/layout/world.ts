import type { Graph, GraphNode } from "../types.js";
import type { LayoutEntry } from "./layout.js";
import type { Rect } from "./treemap.js";

/** Aggregated connections between districts ("roads") and from districts to external things ("bridges"). */
export interface Road {
  from: string; to: string; // service ids (dir paths) in the file-level view
  weight: number; // distinct importing file->file pairs
  cls: "product" | "tests" | "aux"; // role of the importing side; tests/aux roads are hidden by default (clutter)
  cycle?: boolean; // some file pair on this road sits in one import cycle
  confidence: "detected"; // import edges are exact; labeled `import` coupling, not runtime calls
}
export interface Bridge {
  from: string; to: string; // service id -> external node id
  weight: number; // distinct importing files
  category: "stdlib" | "thirdparty" | "system";
  confidence: "detected" | "inferred";
  kind: string;
  evidence: { file: string; line: number; text?: string }[];
}
export interface ExternalEntry { rect: Rect; group: "system" | "thirdparty" | "stdlib"; h: number; usage: number; name: string; undeclared?: boolean }
export interface World {
  bounds: Rect; // everything: city + outer island
  anchors: Record<string, { x: number; z: number; y: number }>; // service id -> road endpoint
  external: Record<string, ExternalEntry>;
  islands: { group: ExternalEntry["group"]; rect: Rect }[];
  roads: Road[];
  bridges: Bridge[];
}

const CHIP = 3.2, CHIP_GAP = 1.3, ISLAND_PAD = 2.2, ISLAND_GAP = 18, GROUP_GAP = 4;
const COLS: Record<ExternalEntry["group"], number> = { system: 3, thirdparty: 4, stdlib: 6 };

/** Deterministic: anchors are SLOC-agnostic centroids of building footprints; externals sorted by usage then id. */
export function computeWorld(g: Graph, entries: Record<string, LayoutEntry>, city: Rect, extra: GraphNode[] = [], pinned?: World): World {
  const node = new Map([...g.nodes, ...extra].map((n) => [n.id, n]));
  // anchors
  const acc = new Map<string, { x: number; z: number; n: number; h: number }>();
  for (const [id, e] of Object.entries(entries)) {
    if (e.kind !== "building") continue;
    const n = node.get(id)!;
    if (!n.service) continue;
    const a = acc.get(n.service) ?? acc.set(n.service, { x: 0, z: 0, n: 0, h: 0 }).get(n.service)!;
    a.x += e.rect.x + e.rect.w / 2; a.z += e.rect.z + e.rect.d / 2; a.n++; a.h = Math.max(a.h, e.h ?? 0);
  }
  const anchors: World["anchors"] = {};
  for (const [s, a] of [...acc].sort((x, y) => (x[0] < y[0] ? -1 : 1))) anchors[s] = { x: +(a.x / a.n).toFixed(2), z: +(a.z / a.n).toFixed(2), y: +(a.h + 1).toFixed(2) };

  // roads: aggregate file->file import edges between different services
  const roadMap = new Map<string, Road>();
  const bridgeMap = new Map<string, Bridge & { files: Set<string> }>();
  const usage = new Map<string, Set<string>>();
  for (const e of g.edges) {
    const from = node.get(e.from), to = node.get(e.to);
    if (!from || !to || from.kind !== "file") continue;
    if (to.kind === "file" && e.kind === "import") {
      if (!from.service || !to.service || from.service === to.service) continue;
      const key = `${from.service}\0${to.service}\0${from.role}`;
      const r = roadMap.get(key) ?? roadMap.set(key, { from: from.service, to: to.service, weight: 0, cls: (from.role ?? "aux") as Road["cls"], confidence: "detected" }).get(key)!;
      r.weight++;
      if (from.metrics.cycle && from.metrics.cycle === to.metrics.cycle) r.cycle = true;
    } else if (to.kind === "external") {
      (usage.get(to.id) ?? usage.set(to.id, new Set()).get(to.id)!).add(from.id);
      if (!from.service) continue;
      const key = `${from.service}\0${to.id}`;
      const b = bridgeMap.get(key) ?? bridgeMap.set(key, { from: from.service, to: to.id, weight: 0, category: to.extCategory ?? "thirdparty", confidence: e.confidence, kind: e.kind, evidence: [], files: new Set() }).get(key)!;
      if (!b.files.has(from.id)) { b.files.add(from.id); b.weight++; }
      if (b.evidence.length < 6) b.evidence.push(...e.evidence.slice(0, 2));
    }
  }
  const roads = [...roadMap.values()].sort((a, b) => b.weight - a.weight || (a.from + a.to < b.from + b.to ? -1 : 1));
  const bridges = [...bridgeMap.values()].map(({ files, ...b }) => b).sort((a, b) => b.weight - a.weight || (a.from + a.to < b.from + b.to ? -1 : 1));

  // outer island: external nodes in three groups, stacked along z, east of the city
  if (pinned) return pinWorld(g, city, anchors, roads, bridges, usage, pinned);
  const external: World["external"] = {};
  const islands: World["islands"] = [];
  const x0 = city.x + city.w + ISLAND_GAP;
  let z = city.z;
  let maxX = x0;
  for (const group of ["system", "thirdparty", "stdlib"] as const) {
    const items = g.nodes.filter((n): n is GraphNode => n.kind === "external" && (n.extCategory ?? "thirdparty") === group)
      .filter((n) => (usage.get(n.id)?.size ?? 0) > 0)
      .sort((a, b) => (usage.get(b.id)!.size - usage.get(a.id)!.size) || (a.id < b.id ? -1 : 1));
    if (!items.length) continue;
    const cols = COLS[group], rows = Math.ceil(items.length / cols);
    const w = cols * CHIP + (cols - 1) * CHIP_GAP + 2 * ISLAND_PAD, d = rows * CHIP + (rows - 1) * CHIP_GAP + 2 * ISLAND_PAD;
    islands.push({ group, rect: { x: x0, z, w, d } });
    items.forEach((n, i) => {
      const u = usage.get(n.id)!.size;
      external[n.id] = { rect: { x: x0 + ISLAND_PAD + (i % cols) * (CHIP + CHIP_GAP), z: z + ISLAND_PAD + Math.floor(i / cols) * (CHIP + CHIP_GAP), w: CHIP, d: CHIP },
        group, h: +(0.8 + 1.1 * Math.log2(1 + u)).toFixed(2), usage: u, name: n.name };
    });
    z += d + GROUP_GAP; maxX = Math.max(maxX, x0 + w);
  }
  const bounds: Rect = { x: city.x, z: city.z, w: maxX - city.x, d: Math.max(city.d, z - GROUP_GAP - city.z) };
  return flagUndeclared(g, { bounds, anchors, external, islands, roads, bridges });
}

/** Keep every existing island chip where it was; new externals go into a "new arrivals" strip east of the island. */
function pinWorld(g: Graph, city: Rect, anchors: World["anchors"], roads: Road[], bridges: Bridge[], usage: Map<string, Set<string>>, prev: World): World {
  const external: World["external"] = {};
  const nodeById = new Map(g.nodes.map((n) => [n.id, n]));
  for (const [id, e] of Object.entries(prev.external)) {
    const u = usage.get(id)?.size ?? 0;
    if (u > 0 && nodeById.has(id)) external[id] = { ...e, usage: u, h: +(0.8 + 1.1 * Math.log2(1 + u)).toFixed(2), name: nodeById.get(id)!.name };
  }
  const islands = prev.islands.map((i) => ({ ...i }));
  const right = Math.max(city.x + city.w, ...islands.map((i) => i.rect.x + i.rect.w), ...Object.values(prev.external).map((e) => e.rect.x + e.rect.w));
  const fresh = [...usage.keys()].filter((id) => !external[id] && nodeById.get(id)?.kind === "external").sort();
  const arrivals = prev.islands.find((i) => (i as any).arrivals);
  const x0 = arrivals ? arrivals.rect.x : right + 6;
  const placed = Object.values(prev.external).filter((e) => e.rect.x >= x0 - 0.01).length;
  fresh.forEach((id, k) => {
    const n = nodeById.get(id)!, group = (n.extCategory ?? "thirdparty") as ExternalEntry["group"], u = usage.get(id)!.size, i = placed + k;
    external[id] = { rect: { x: x0 + ISLAND_PAD + (i % 3) * (CHIP + CHIP_GAP), z: city.z + ISLAND_PAD + Math.floor(i / 3) * (CHIP + CHIP_GAP), w: CHIP, d: CHIP }, group, h: +(0.8 + 1.1 * Math.log2(1 + u)).toFixed(2), usage: u, name: n.name };
  });
  if (fresh.length || arrivals) {
    const total = placed + fresh.length, rows = Math.ceil(total / 3);
    const plate = { group: "thirdparty" as const, arrivals: true, rect: { x: x0, z: city.z, w: 3 * CHIP + 2 * CHIP_GAP + 2 * ISLAND_PAD, d: rows * CHIP + (rows - 1) * CHIP_GAP + 2 * ISLAND_PAD } };
    const idx = islands.findIndex((i) => (i as any).arrivals);
    if (idx >= 0) islands[idx] = plate as any; else islands.push(plate as any);
  }
  const worldRight = Math.max(...islands.map((i) => i.rect.x + i.rect.w), city.x + city.w);
  const bottom = Math.max(city.z + city.d, ...islands.map((i) => i.rect.z + i.rect.d));
  return flagUndeclared(g, { bounds: { x: city.x, z: city.z, w: worldRight - city.x, d: bottom - city.z }, anchors, external, islands, roads, bridges });
}

/** Third-party chips for packages imported but absent from every manifest (from meta.deps; static, so "no declaration found"). */
function flagUndeclared(g: Graph, w: World): World {
  const und = new Set((g.meta.deps?.undeclared ?? []).map((u) => u.name.toLowerCase()));
  if (!und.size) return w;
  for (const e of Object.values(w.external)) if (e.group === "thirdparty" && und.has(e.name.toLowerCase())) e.undeclared = true;
  return w;
}
