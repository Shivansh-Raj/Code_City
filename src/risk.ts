import type { Config } from "./config.js";
import type { Graph, GraphNode, Issue, Risk, RiskFactor } from "./types.js";

/**
 * Risk score (0-100) per code file, then rolled up. Fully documented in README ("Risk formula").
 *
 *   score = max( 100 * sum(w_i * n_i) / sum(w_i over factors WITH data),  40 * max(n_complexity, n_size, n_failingTests) )
 *
 * - Absolute factors (complexity, size, debt markers, authors, failing tests): fixed configurable thresholds, so a healthy
 *   repo can be calm: being in the top 10% of a tidy repo is not by itself risky.
 * - Relative factors (churn, coupling): percentile rank within the file's zone role, damped by raw/floor so tiny
 *   absolute values never look risky.
 * - Factors with no data (lint, failing tests, coverage when no tool output is present) are dropped and the remaining weights
 *   renormalized; the dropped names are listed in `risk.droppedFactors`.
 * - The hard-threshold floor guarantees a file that crosses an absolute limit at least reaches the "watch" band.
 */

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const ramp = (v: number, ok: number, bad: number) => clamp01((v - ok) / (bad - ok));

/** fraction of values strictly below v (0 for the minimum, approaches 1 for the maximum) */
export function percentileRank(sortedAsc: number[], v: number): number {
  if (sortedAsc.length <= 1) return 0;
  let lo = 0, hi = sortedAsc.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sortedAsc[mid] < v) lo = mid + 1; else hi = mid; }
  return lo / (sortedAsc.length - 1);
}

export function levelOf(score: number, bands: Config["risk"]["bands"]): Risk["level"] {
  return score >= bands.critical ? "critical" : score >= bands.high ? "high" : score >= bands.watch ? "watch" : "healthy";
}

export function applyRisk(graph: Graph, cfg: Config): void {
  const { weights, thresholds: T, bands } = cfg.risk;
  const files = graph.nodes.filter((n) => n.kind === "file" && !n.archive && n.metrics.sloc !== undefined);
  const hasGit = graph.meta.toolReports.git === "used";
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  // which product files are imported by at least one file in a tests-role zone (static evidence of a test; NOT coverage)
  const testedBy = new Map<string, number>();
  for (const e of graph.edges) {
    if (e.kind !== "import") continue;
    if (byId.get(e.from)?.role === "tests") testedBy.set(e.to, (testedBy.get(e.to) ?? 0) + 1);
  }
  graph.meta.toolReports.testLinks = "used";

  // percentile groups per role
  const groups = new Map<string, { churn: number[]; coupling: number[] }>();
  for (const f of files) {
    const g = groups.get(f.role ?? "aux") ?? groups.set(f.role ?? "aux", { churn: [], coupling: [] }).get(f.role ?? "aux")!;
    g.churn.push(f.metrics.churn30d ?? 0);
    g.coupling.push((f.metrics.fanIn ?? 0) + (f.metrics.fanOut ?? 0));
  }
  for (const g of groups.values()) { g.churn.sort((a, b) => a - b); g.coupling.sort((a, b) => a - b); }

  const dropped = new Set<string>(["lint", "failingTests"]); // no tool output is ingested in this version
  if (!hasGit) { dropped.add("churn"); dropped.add("authors"); }
  const droppedFinal = new Set(dropped);

  for (const f of files) {
    const m = f.metrics, g = groups.get(f.role ?? "aux")!;
    const factors: RiskFactor[] = [];
    const add = (name: string, raw: number | string | null, n: number) => {
      if (dropped.has(name) || weights[name] === undefined) return;
      factors.push({ name, raw, normalized: +n.toFixed(3), weight: weights[name], contribution: 0 });
    };
    add("complexity", m.complexity ?? 0, ramp(m.complexity ?? 0, T.complexityOk, T.complexityBad));
    add("size", m.sloc ?? 0, ramp(m.sloc ?? 0, T.slocOk, T.slocBad));
    const churn = m.churn30d ?? 0, coupling = (m.fanIn ?? 0) + (m.fanOut ?? 0);
    add("churn", churn, percentileRank(g.churn, churn) * clamp01(churn / T.churnFloor));
    add("coupling", coupling, percentileRank(g.coupling, coupling) * clamp01(coupling / T.couplingFloor));
    add("authors", m.authors ?? 0, clamp01(((m.authors ?? 1) - 1) / 4));
    add("debt", m.markers ?? 0, clamp01((m.markers ?? 0) / 5));
    if (f.role === "product") {
      const tests = testedBy.get(f.id) ?? 0;
      f.metrics.testedBy = tests; // static evidence only (a test file imports it); not coverage
      add("testGap", tests, tests > 0 ? 0 : clamp01((m.sloc ?? 0) / T.trivialSloc));
    }
    const wsum = factors.reduce((s, x) => s + x.weight, 0) || 1;
    for (const x of factors) x.contribution = +((100 * x.weight * x.normalized) / wsum).toFixed(2);
    const mean = factors.reduce((s, x) => s + x.contribution, 0);
    const absMax = Math.max(0, ...factors.filter((x) => x.name === "complexity" || x.name === "size" || x.name === "failingTests").map((x) => x.normalized));
    const floor = (bands.watch + 5) * absMax;
    const secretFloor = (m.secrets ?? 0) > 0 ? bands.high + 5 : 0; // a hard-coded secret-looking value is high risk on its own
    const score = +Math.min(100, Math.max(mean, floor, secretFloor)).toFixed(1);
    f.risk = { score, level: levelOf(score, bands), factors: factors.sort((a, b) => b.contribution - a.contribution), droppedFactors: [...droppedFinal] };
    if (secretFloor > Math.max(mean, floor)) f.risk.factors.unshift({ name: "secret-looking value", raw: `${m.secrets} line(s)`, normalized: 1, weight: 0, contribution: +(secretFloor - Math.max(mean, floor)).toFixed(2) });
    else if (floor > mean) f.risk.factors.unshift({ name: "hard-threshold floor", raw: "absolute limit crossed", normalized: absMax, weight: 0, contribution: +(floor - mean).toFixed(2) });
  }

  // function-level complexity issues (drive window damage in the renderer)
  const issues: Issue[] = graph.issues;
  for (const n of graph.nodes) {
    if (n.kind !== "function") continue;
    const cx = n.metrics.complexity ?? 0;
    if (cx <= T.functionComplexityIssue) continue;
    const severity = cx > 40 ? 5 : cx > 25 ? 4 : cx > 15 ? 3 : 2;
    issues.push({ id: `complexity:${n.id}`, nodeId: n.id, line: n.line, severity: severity as Issue["severity"], source: "complexity", message: `cyclomatic complexity ${cx}` });
  }
  graph.issues = issues.sort((a, b) => (a.id < b.id ? -1 : 1));

  rollupRisk(graph, files, bands);
  graph.meta.risk = { weightsUsed: Object.fromEntries(Object.entries(weights).filter(([k]) => !droppedFinal.has(k))), droppedFactors: [...droppedFinal], bands };
}

/** dir/zone/repo risk = 0.6 * SLOC-weighted mean of file scores + 0.4 * max file score. The repo root counts product files only. */
function rollupRisk(graph: Graph, files: GraphNode[], bands: Config["risk"]["bands"]) {
  const parentOf = new Map(graph.nodes.map((n) => [n.id, n.parent]));
  const acc = new Map<string, { w: number; ws: number; max: number; worst: string; n: number }>();
  const push = (id: string, f: GraphNode) => {
    const a = acc.get(id) ?? acc.set(id, { w: 0, ws: 0, max: 0, worst: "", n: 0 }).get(id)!;
    const w = Math.max(1, f.metrics.sloc ?? 1), s = f.risk!.score;
    a.w += w; a.ws += w * s; a.n++;
    if (s > a.max) { a.max = s; a.worst = f.id; }
  };
  for (const f of files) {
    if (!f.risk) continue;
    let d = f.parent;
    while (d) { push(d, f); d = parentOf.get(d) ?? null; }
  }
  for (const f of files) if (f.risk && f.role === "product") push("__product__", f);
  const apply = (n: GraphNode, a: { w: number; ws: number; max: number; worst: string }) => {
    const score = +(0.6 * (a.ws / a.w) + 0.4 * a.max).toFixed(1);
    n.risk = { score, level: levelOf(score, bands), droppedFactors: [], factors: [{ name: "worst file", raw: a.worst, normalized: a.max / 100, weight: 0.4, contribution: +(0.4 * a.max).toFixed(2) },
      { name: "SLOC-weighted mean", raw: +(a.ws / a.w).toFixed(1), normalized: a.ws / a.w / 100, weight: 0.6, contribution: +(0.6 * (a.ws / a.w)).toFixed(2) }] };
  };
  for (const n of graph.nodes) {
    if (n.kind !== "dir" && n.kind !== "repo") continue;
    const a = n.kind === "repo" ? acc.get("__product__") : acc.get(n.id);
    if (a) apply(n, a);
  }
}
