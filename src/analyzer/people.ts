import type { Graph } from "../types.js";

/** History and people: per-author footprint, key-person (bus-factor) files and hotspots (change frequency x complexity). */
export interface PeopleReport {
  authors: { name: string; commits: number; filesOwned: number; slocOwned: number }[]; // "owned" = top author of a product file with >= 60% of its commits
  keyPerson: { id: string; owner: string; share: number; commits: number; fanIn: number; complexity: number }[]; // single-owner files that matter
  hotspots: { id: string; churn: number; complexity: number; score: number }[];
  notes: string[];
}

export function analyzePeople(g: Graph): PeopleReport | null {
  const files = g.nodes.filter((n) => n.kind === "file" && !n.archive && n.role === "product" && n.metrics.churnTotal !== undefined);
  if (!files.length || !g.meta.git) return null;
  const maxChurn = files.reduce((m, n) => Math.max(m, n.metrics.churnTotal ?? 0), 1), maxCx = files.reduce((m, n) => Math.max(m, n.metrics.complexity ?? 0), 1);
  const byAuthor = new Map<string, { commits: number; filesOwned: number; slocOwned: number }>();
  const keyPerson: PeopleReport["keyPerson"] = [], hotspots: PeopleReport["hotspots"] = [];
  for (const n of files) {
    const total = n.metrics.churnTotal ?? 0, top = n.owners?.[0];
    for (const o of n.owners ?? []) { const a = byAuthor.get(o.name) ?? { commits: 0, filesOwned: 0, slocOwned: 0 }; a.commits += o.commits; byAuthor.set(o.name, a); }
    const share = top && total ? top.commits / total : 0;
    n.metrics.topOwnerShare = +share.toFixed(2);
    if (top && share >= 0.6) { const a = byAuthor.get(top.name)!; a.filesOwned++; a.slocOwned += n.metrics.sloc ?? 0; }
    const hs = ((n.metrics.churnTotal ?? 0) / maxChurn) * ((n.metrics.complexity ?? 0) / maxCx);
    n.metrics.hotspot = +hs.toFixed(3);
    if (total >= 3 && hs > 0) hotspots.push({ id: n.id, churn: total, complexity: n.metrics.complexity ?? 0, score: +hs.toFixed(3) });
    // key-person: one author wrote (almost) everything AND the file is important (widely imported, or complex), and it is not trivial
    if (top && share >= 0.9 && total >= 3 && ((n.metrics.fanIn ?? 0) >= 10 || (n.metrics.complexity ?? 0) >= 15) && (n.metrics.sloc ?? 0) >= 40)
      keyPerson.push({ id: n.id, owner: top.name, share: +share.toFixed(2), commits: total, fanIn: n.metrics.fanIn ?? 0, complexity: n.metrics.complexity ?? 0 });
  }
  const authors = [...byAuthor].map(([name, a]) => ({ name, ...a })).sort((a, b) => b.commits - a.commits || a.name.localeCompare(b.name));
  return {
    authors, keyPerson: keyPerson.sort((a, b) => b.fanIn + b.complexity - (a.fanIn + a.complexity) || a.id.localeCompare(b.id)).slice(0, 25),
    hotspots: hotspots.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, 15),
    notes: ["commit counts follow `git log --no-renames`; author = commit author name (not deduplicated across aliases)", "key-person = top author has >= 90% of >= 3 commits and the file has fan-in >= 10 or complexity >= 15"],
  };
}
