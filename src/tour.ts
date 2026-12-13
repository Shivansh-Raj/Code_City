import type { Graph } from "./types.js";

/**
 * Guided tour: stops chosen from measured findings only (largest subsystem, riskiest file, most-imported file, API entry,
 * key-person file, import cycle, duplicate, uncommitted work, undeclared packages). Text is templated from graph values.
 */
export interface TourStop { id: string; title: string; text: string }
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const base = (p: string) => p.split("/").pop()!;

export function buildTour(g: Graph): TourStop[] {
  const stops: TourStop[] = [];
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const files = g.nodes.filter((n) => n.kind === "file" && !n.archive);
  const product = files.filter((n) => n.role === "product");
  const add = (id: string | undefined, title: string, text: string) => { if (id && byId.has(id) && !stops.some((s) => s.id === id)) stops.push({ id, title, text }); };

  const zones = g.meta.zones.filter((z) => z.role === "product").sort((a, b) => b.sloc - a.sloc);
  const dirs = g.nodes.filter((n) => n.kind === "dir" && n.role === "product" && n.parent !== null).sort((a, b) => (b.metrics.sloc ?? 0) - (a.metrics.sloc ?? 0));
  const bigDir = dirs[0];
  if (bigDir) add(bigDir.id, "Largest district", `${bigDir.path} is the biggest product directory: ${plural(bigDir.metrics.files ?? 0, "file")}, ${bigDir.metrics.sloc ?? 0} lines of code${zones.length > 1 ? ` (${plural(zones.length, "product zone")} in all)` : ""}.`);

  const risky = product.filter((n) => n.risk).sort((a, b) => b.risk!.score - a.risk!.score)[0];
  if (risky?.risk) add(risky.id, "Riskiest file", `${base(risky.path)} scores ${risky.risk.score} (${risky.risk.level}). ${risky.risk.factors.filter((f) => f.contribution >= 1).slice(0, 3).map((f) => f.name).join(", ")} drive the score.`);

  const hub = [...product].sort((a, b) => (b.metrics.fanIn ?? 0) - (a.metrics.fanIn ?? 0))[0];
  if (hub && (hub.metrics.fanIn ?? 0) >= 3) add(hub.id, "Most imported", `${base(hub.path)} is imported by ${plural(hub.metrics.fanIn ?? 0, "file")}; a change here ripples outward.`);

  const entry = (g.meta.api ?? []).find((e) => e.dir === "in" && (e.kind === "http" || e.kind === "rpc"));
  if (entry) add(entry.file, "API entry", `${base(entry.file)} exposes ${entry.method ?? ""} ${entry.path} (${entry.via}). The green halo on the roof marks files that serve routes.`);

  const kp = g.meta.people?.keyPerson[0];
  if (kp) add(kp.id, "Key-person risk", `${base(kp.id)}: ${Math.round(kp.share * 100)}% of its ${plural(kp.commits, "commit")} are by ${kp.owner}, and it is imported by ${plural(kp.fanIn, "file")}.`);

  const cyc = g.meta.quality?.cycles[0];
  if (cyc) add(cyc[0], "Import cycle", `${cyc.slice(0, 3).map(base).join(" ⇄ ")}${cyc.length > 3 ? " …" : ""} import each other (${plural(cyc.length, "file")} in the cycle).`);

  const dup = g.meta.quality?.dups[0];
  if (dup) add(dup.a, "Duplicated code", `${dup.lines} lines here repeat in ${dup.b}:${dup.bLine}.`);

  const und = g.meta.deps?.undeclared[0];
  if (und) add(und.files[0], "Undeclared package", `${und.name} is imported here but no manifest declares it${g.meta.deps!.undeclared.length > 1 ? ` (${g.meta.deps!.undeclared.length} such packages)` : ""}.`);

  const wt = g.meta.worktree;
  if (wt && wt.modified + wt.added > 0) {
    const ch = files.find((n) => n.metrics.changed);
    add(ch?.id, "Uncommitted work", `${plural(wt.modified, "file")} modified and ${plural(wt.added, "file")} new since the last commit; ${base(ch!.path)} is one of them.`);
  }
  return stops;
}
