import type { Graph } from "./types.js";

export interface Blast { direct: string[]; transitive: string[]; depth: number; product: number; tests: number; other: number }
const cache = new WeakMap<Graph, Map<string, string[]>>();
/** importer lists: file -> files that import it (static import edges only). */
function importers(g: Graph): Map<string, string[]> {
  let m = cache.get(g);
  if (m) return m;
  m = new Map();
  for (const e of g.edges) if (e.kind === "import") (m.get(e.to) ?? m.set(e.to, []).get(e.to)!).push(e.from);
  cache.set(g, m);
  return m;
}
/** Everything that would be affected if `id` changed: its importers, their importers, and so on (breadth-first, cycle safe). Static imports only. */
export function blastRadius(g: Graph, id: string): Blast {
  const inn = importers(g), seen = new Set<string>([id]), direct = [...new Set(inn.get(id) ?? [])].filter((x) => x !== id);
  let frontier = direct.filter((x) => { if (seen.has(x)) return false; seen.add(x); return true; });
  const all = [...frontier];
  let depth = frontier.length ? 1 : 0;
  while (frontier.length) {
    const next: string[] = [];
    for (const f of frontier) for (const p of inn.get(f) ?? []) if (!seen.has(p)) { seen.add(p); next.push(p); all.push(p); }
    if (next.length) depth++;
    frontier = next;
  }
  const role = new Map(g.nodes.filter((n) => n.kind === "file").map((n) => [n.id, n.role]));
  let product = 0, tests = 0, other = 0;
  for (const f of all) { const r = role.get(f); if (r === "product") product++; else if (r === "tests") tests++; else other++; }
  return { direct, transitive: all.filter((x) => !direct.includes(x)), depth, product, tests, other };
}
