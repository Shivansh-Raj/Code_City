import type { Graph, GraphEdge, GraphNode, Issue } from "../types.js";

/** Incremental graph update pushed over WebSocket. Applying it to the previous graph yields exactly the next graph. */
export interface GraphDiff {
  nodesUpsert: GraphNode[]; nodesRemove: string[];
  edgesUpsert: GraphEdge[]; edgesRemove: string[];
  issuesUpsert: Issue[]; issuesRemove: string[];
  meta: Graph["meta"];
}
export const edgeKey = (e: { from: string; to: string; kind: string }) => `${e.from}\0${e.to}\0${e.kind}`;

function diffList<T>(prev: T[], next: T[], key: (t: T) => string): { upsert: T[]; remove: string[] } {
  const pm = new Map(prev.map((t) => [key(t), JSON.stringify(t)]));
  const upsert: T[] = [], seen = new Set<string>();
  for (const t of next) {
    const k = key(t); seen.add(k);
    if (pm.get(k) !== JSON.stringify(t)) upsert.push(t);
  }
  return { upsert, remove: [...pm.keys()].filter((k) => !seen.has(k)) };
}

export function diffGraphs(prev: Graph, next: Graph): GraphDiff {
  const n = diffList(prev.nodes, next.nodes, (x) => x.id);
  const e = diffList(prev.edges, next.edges, edgeKey);
  const i = diffList(prev.issues, next.issues, (x) => x.id);
  return { nodesUpsert: n.upsert, nodesRemove: n.remove, edgesUpsert: e.upsert, edgesRemove: e.remove, issuesUpsert: i.upsert, issuesRemove: i.remove, meta: next.meta };
}

function applyList<T>(prev: T[], upsert: T[], remove: string[], key: (t: T) => string, sortKey: (t: T) => string = key): T[] {
  const m = new Map(prev.map((t) => [key(t), t]));
  for (const r of remove) m.delete(r);
  for (const t of upsert) m.set(key(t), t);
  return [...m.values()].sort((a, b) => sortKey(a).localeCompare(sortKey(b))); // same ordering as the analyzer's output
}

/** Pure: returns the next graph. Nodes/edges/issues stay sorted like the analyzer's output. */
export function applyGraphDiff(g: Graph, d: GraphDiff): Graph {
  return {
    ...g, meta: d.meta,
    nodes: applyList(g.nodes, d.nodesUpsert, d.nodesRemove, (x) => x.id),
    edges: applyList(g.edges, d.edgesUpsert, d.edgesRemove, edgeKey, (e) => e.from + e.to + e.kind),
    issues: applyList(g.issues, d.issuesUpsert, d.issuesRemove, (x) => x.id),
  };
}

export interface ChangeNote { id: string; what: "added" | "removed" | "risk" | "issues"; from?: number; to?: number; level?: string; delta?: number }

/** Human-meaningful summary of what changed for files (drives toasts and animation choice). */
export function summarize(prev: Graph, next: Graph): ChangeNote[] {
  const pn = new Map(prev.nodes.map((n) => [n.id, n])), nn = new Map(next.nodes.map((n) => [n.id, n]));
  const pIssues = new Map<string, number>(), nIssues = new Map<string, number>();
  const fileOf = (g: Map<string, GraphNode>, id: string) => { const n = g.get(id); return n?.kind === "function" ? n.parent! : id; };
  for (const i of prev.issues) if (i.source !== "todo") pIssues.set(fileOf(pn, i.nodeId), (pIssues.get(fileOf(pn, i.nodeId)) ?? 0) + i.severity);
  for (const i of next.issues) if (i.source !== "todo") nIssues.set(fileOf(nn, i.nodeId), (nIssues.get(fileOf(nn, i.nodeId)) ?? 0) + i.severity);
  const out: ChangeNote[] = [];
  const isCode = (n: GraphNode) => n.kind === "file" && !n.archive;
  for (const [id, n] of nn) if (isCode(n) && !pn.has(id)) out.push({ id, what: "added" });
  for (const [id, n] of pn) if (isCode(n) && !nn.has(id)) out.push({ id, what: "removed" });
  for (const [id, n] of nn) {
    const o = pn.get(id);
    if (!o || !isCode(n)) continue;
    const a = o.risk?.score ?? 0, b = n.risk?.score ?? 0;
    if (Math.abs(b - a) >= 0.5 || o.risk?.level !== n.risk?.level) out.push({ id, what: "risk", from: a, to: b, level: n.risk?.level, delta: +(b - a).toFixed(1) });
    if ((nIssues.get(id) ?? 0) !== (pIssues.get(id) ?? 0)) out.push({ id, what: "issues", from: pIssues.get(id) ?? 0, to: nIssues.get(id) ?? 0 });
  }
  return out.sort((a, b) => (a.id + a.what < b.id + b.what ? -1 : 1));
}
