import type { Graph, GraphNode } from "./types.js";

/**
 * Plain-language summary of a file or directory, generated ONLY from measured values (templates, no model, no guessing).
 * Every clause maps to a metric in the graph; clauses with no data are omitted.
 */
const n1 = (x: number) => (Math.round(x * 10) / 10).toString();
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const ordinal = (r: number) => (r === 1 ? "the most" : `the ${r}${["th", "st", "nd", "rd"][r % 100 > 10 && r % 100 < 14 ? 0 : Math.min(r % 10, 4) % 4] ?? "th"}-most`);

export function summarizeNode(g: Graph, n: GraphNode): string[] {
  const out: string[] = [];
  const product = g.nodes.filter((x) => x.kind === "file" && !x.archive && x.role === "product");
  const name = n.path.split("/").pop()!;
  if (n.kind === "file" && !n.archive) {
    const m = n.metrics;
    out.push(`${name} is a ${n.lang ?? "source"} file with ${m.sloc ?? 0} lines of code and ${plural(m.functions ?? 0, "function")}${(m.complexity ?? 0) > 0 ? `; its most complex function has cyclomatic complexity ${m.complexity}` : ""}.`);
    const fanIn = m.fanIn ?? 0;
    if (n.role === "product" && fanIn > 0) {
      const rank = 1 + product.filter((x) => (x.metrics.fanIn ?? 0) > fanIn).length;
      out.push(`It is imported by ${plural(fanIn, "file")}${rank <= 5 ? `, ${ordinal(rank)} imported product file in the repo` : ""}${(m.fanOut ?? 0) ? ` and itself imports ${plural(m.fanOut ?? 0, "repo file")}` : ""}.`);
    } else if (n.role === "product" && fanIn === 0) out.push("No other file in the repo imports it (it may be an entry point or loaded dynamically).");
    if (g.meta.git && m.churnTotal !== undefined) {
      const who = n.owners?.[0];
      out.push(`${plural(m.churnTotal, "commit")} touched it${(m.churn30d ?? 0) ? ` (${m.churn30d} in the 30 days before the newest commit)` : ""}${who ? `, ${Math.round((who.commits / Math.max(1, m.churnTotal)) * 100)}% by ${who.name}` : ""}.`);
      if (who && (n.metrics.topOwnerShare ?? 0) >= 0.9 && (fanIn >= 10 || (m.complexity ?? 0) >= 15) && m.churnTotal >= 3) out.push(`Key-person risk: almost all of its history is by one author, and it matters (${fanIn >= 10 ? `${fanIn} importers` : `complexity ${m.complexity}`}).`);
    }
    if (n.risk) {
      const top = n.risk.factors.filter((f) => f.weight > 0 && f.contribution >= 1).slice(0, 3).map((f) => `${f.name} (${n1(f.contribution)})`);
      out.push(`Risk score ${n1(n.risk.score)} (${n.risk.level})${top.length ? `, driven by ${top.join(", ")}` : ""}.`);
    }
    const iss = g.issues.filter((i) => i.nodeId === n.id && i.source !== "todo");
    const funcIss = g.issues.filter((i) => g.nodes.find((x) => x.id === i.nodeId)?.parent === n.id && i.source === "complexity");
    if (iss.length || funcIss.length) out.push(`Flagged: ${[...iss, ...funcIss].length} issue(s), e.g. ${[...iss, ...funcIss][0].message.replace(/value not stored/, "value withheld")}.`);
    if ((m.cycle ?? 0) > 0) out.push("It takes part in an import cycle.");
    if ((m.dupLines ?? 0) >= 10) out.push(`About ${m.dupLines} of its lines appear duplicated elsewhere.`);
    return out;
  }
  if (n.kind === "dir" || n.kind === "repo") {
    const prefix = n.kind === "repo" ? "" : n.path + "/";
    const files = product.filter((x) => x.path.startsWith(prefix));
    const all = g.nodes.filter((x) => x.kind === "file" && !x.archive && x.path.startsWith(prefix));
    const m = n.metrics;
    out.push(`${n.kind === "repo" ? "The repository" : name} holds ${plural(all.length, "code file")} and ${m.sloc ?? 0} lines of code${n.role ? ` in the ${n.role} zone` : ""}.`);
    if (files.length && files.length !== product.length) {
      const total = product.reduce((s, x) => s + (x.metrics.sloc ?? 0), 0), mine = files.reduce((s, x) => s + (x.metrics.sloc ?? 0), 0);
      if (total) out.push(`That is ${Math.round((mine / total) * 100)}% of all product code.`);
    }
    if (n.risk) {
      const worst = (files.length ? files : all).filter((x) => x.risk).sort((a, b) => b.risk!.score - a.risk!.score)[0];
      const high = (files.length ? files : all).filter((x) => x.risk && (x.risk.level === "high" || x.risk.level === "critical")).length;
      out.push(`Rolled-up risk is ${n1(n.risk.score)} (${n.risk.level})${worst ? `; the riskiest file is ${worst.path.split("/").pop()} (${n1(worst.risk!.score)})` : ""}${high ? `; ${plural(high, "file")} rated high or critical` : ""}.`);
    }
    if (g.meta.git && files.length) {
      const by = new Map<string, number>();
      for (const f of files) for (const o of f.owners ?? []) by.set(o.name, (by.get(o.name) ?? 0) + o.commits);
      const tot = [...by.values()].reduce((a, b) => a + b, 0), top = [...by].sort((a, b) => b[1] - a[1])[0];
      if (top && tot) out.push(`${Math.round((top[1] / tot) * 100)}% of the commit activity here is by ${top[0]}${by.size > 1 ? ` (${by.size} authors in all)` : ""}.`);
    }
    const ids = new Set(all.map((x) => x.id));
    const inbound = new Set<string>(), outbound = new Set<string>();
    for (const e of g.edges) if (e.kind === "import") {
      const dirOf = (f: string) => f.split("/").slice(0, -1).slice(0, 2).join("/") || "(root)"; // directory (two levels) of a file
      if (!ids.has(e.to) && ids.has(e.from)) outbound.add(dirOf(e.to));
      if (ids.has(e.to) && !ids.has(e.from)) inbound.add(dirOf(e.from));
    }
    if (inbound.size || outbound.size) out.push(`Outside code imports into it from ${plural(inbound.size, "directory")} and it imports from ${plural(outbound.size, "other directory")}.`.replace("directorys", "directories").replace("directorys", "directories"));
    const cyc = new Set(all.filter((x) => (x.metrics.cycle ?? 0) > 0).map((x) => x.metrics.cycle));
    if (cyc.size) out.push(`${plural(cyc.size, "import cycle")} involve files here.`);
  }
  return out;
}
