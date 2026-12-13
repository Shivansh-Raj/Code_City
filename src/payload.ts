import type { Graph } from "./types.js";

/** Above this many nodes the served graph keeps only each file's most complex functions (the full graph stays server-side and in exports). */
export const PAYLOAD_NODE_LIMIT = 60_000;
const KEEP_PER_FILE = 6;

/** Smaller graph for the browser on very large repos: every file/dir/external stays; function nodes are capped per file (complexity first, issue-bearing kept). */
export function slimGraph(g: Graph): Graph {
  if (g.nodes.length <= PAYLOAD_NODE_LIMIT) return g;
  const withIssue = new Set(g.issues.map((i) => i.nodeId));
  const byFile = new Map<string, number>();
  const fns = g.nodes.filter((n) => n.kind === "function").sort((a, b) => (b.metrics.complexity ?? 0) - (a.metrics.complexity ?? 0));
  const keep = new Set<string>();
  for (const f of fns) {
    const c = byFile.get(f.parent ?? "") ?? 0;
    if (c < KEEP_PER_FILE || withIssue.has(f.id)) { keep.add(f.id); byFile.set(f.parent ?? "", c + 1); }
  }
  const nodes = g.nodes.filter((n) => n.kind !== "function" || keep.has(n.id));
  const dropped = g.nodes.length - nodes.length;
  return { ...g, nodes, meta: { ...g.meta, notes: [...g.meta.notes, `browser payload trimmed: ${dropped} function nodes omitted (kept the ${KEEP_PER_FILE} most complex per file); file metrics are unaffected`] } };
}
