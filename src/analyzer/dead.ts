import type { GraphNode } from "../types.js";
import type { Endpoint } from "./api.js";

const IDENT = /[A-Za-z_][A-Za-z0-9_]{3,}/g;
/** Identifier occurrence counts (names of 4+ chars) in one file; used to see whether a function name is ever mentioned elsewhere. */
export function countIdents(text: string): Record<string, number> {
  const out: Record<string, number> = Object.create(null);
  for (const m of text.matchAll(IDENT)) out[m[0]] = (out[m[0]] ?? 0) + 1;
  return out;
}

const SKIP_NAME = /^(__\w+__|test_?\w*|main|setUp|tearDown|setup|teardown|run|handler|default|constructor|render|get|set|init|new|default_?\w*)$/i;
export interface DeadFn { id: string; name: string; file: string; line: number }

/** Functions whose name appears exactly once in the whole repo (its own definition). Static and inferred: dynamic dispatch, reflection, decorators and public API are not seen. */
export function findDeadFunctions(fns: GraphNode[], parsed: { rel: string; idents?: Record<string, number> }[], api: Endpoint[]): DeadFn[] {
  const total = new Map<string, number>();
  const want = new Set(fns.filter((f) => (!f.name.includes(".") || f.lang === "python") && !((f.metrics.method || f.metrics.exported) && f.lang !== "python")).map((f) => f.name.split(".").pop()!).filter((n) => n.length >= 4 && /^[A-Za-z_]\w*$/.test(n) && !SKIP_NAME.test(n)));
  if (!want.size) return [];
  for (const p of parsed) if (p.idents) for (const n of want) { const c = p.idents[n]; if (c) total.set(n, (total.get(n) ?? 0) + c); }
  const routeLines = new Set(api.filter((e) => e.dir === "in").map((e) => `${e.file}`));
  const out: DeadFn[] = [];
  for (const f of fns) {
    const n = f.name.split(".").pop()!;
    if ((f.name.includes(".") && f.lang !== "python") || ((f.metrics.method || f.metrics.exported) && f.lang !== "python") || !want.has(n) || (total.get(n) ?? 0) > 1 || f.line === undefined) continue;
    if (f.metrics.decorated) continue; // registered by a decorator (route, fixture, command, task): called by a framework, not by name
    if (/^(on|handle|visit|test)[A-Z_]/.test(n) || routeLines.has(f.path)) continue; // handlers wired by decorators/frameworks
    out.push({ id: f.id, name: f.name, file: f.path, line: f.line });
  }
  return out;
}

/** Files that are very large or do too much, measured (not guessed): >= 600 SLOC, or >= 40 functions, or complexity sum >= 250. */
export function findGods(files: GraphNode[]): { id: string; reasons: string[] }[] {
  const out: { id: string; reasons: string[] }[] = [];
  for (const f of files) {
    const m = f.metrics, r: string[] = [];
    if ((m.sloc ?? 0) >= 600) r.push(`${m.sloc} SLOC`);
    if ((m.functions ?? 0) >= 40) r.push(`${m.functions} functions`);
    if ((m.complexitySum ?? 0) >= 250) r.push(`complexity sum ${m.complexitySum}`);
    if (r.length) out.push({ id: f.id, reasons: r });
  }
  return out.sort((a, b) => b.reasons.length - a.reasons.length || a.id.localeCompare(b.id));
}
