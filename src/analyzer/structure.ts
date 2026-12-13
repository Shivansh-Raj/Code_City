import type { GraphEdge, GraphNode } from "../types.js";
import type { Endpoint } from "./api.js";
import { findDeadFunctions, findGods } from "./dead.js";
/** Structural quality: import cycles (Tarjan SCC), unreferenced files, hubs and duplicated blocks. Pure functions over analyzer output. */
export interface DupPair { a: string; b: string; aLine: number; bLine: number; lines: number }
export interface QualityReport { cycles: string[][]; orphans: string[]; hubs: { id: string; fanIn: number; fanOut: number }[]; dups: DupPair[]; dead?: { id: string; name: string; file: string; line: number }[]; gods?: { id: string; reasons: string[] }[]; notes: string[] }

/** Strongly connected components with more than one node (or a self-import). Iterative Tarjan: safe on deep graphs. */
export function findCycles(nodes: string[], edges: [string, string][]): string[][] {
  const adj = new Map<string, string[]>();
  for (const n of nodes) adj.set(n, []);
  for (const [a, b] of edges) if (adj.has(a) && adj.has(b)) adj.get(a)!.push(b);
  const index = new Map<string, number>(), low = new Map<string, number>(), onStack = new Set<string>(), stack: string[] = [], out: string[][] = [];
  let idx = 0;
  for (const root of nodes) {
    if (index.has(root)) continue;
    const work: { v: string; i: number }[] = [{ v: root, i: 0 }];
    index.set(root, idx); low.set(root, idx); idx++; stack.push(root); onStack.add(root);
    while (work.length) {
      const fr = work[work.length - 1], nbrs = adj.get(fr.v)!;
      if (fr.i < nbrs.length) {
        const w = nbrs[fr.i++];
        if (!index.has(w)) { index.set(w, idx); low.set(w, idx); idx++; stack.push(w); onStack.add(w); work.push({ v: w, i: 0 }); }
        else if (onStack.has(w)) low.set(fr.v, Math.min(low.get(fr.v)!, index.get(w)!));
      } else {
        work.pop();
        if (work.length) { const p = work[work.length - 1].v; low.set(p, Math.min(low.get(p)!, low.get(fr.v)!)); }
        if (low.get(fr.v) === index.get(fr.v)) {
          const comp: string[] = []; let w: string;
          do { w = stack.pop()!; onStack.delete(w); comp.push(w); } while (w !== fr.v);
          if (comp.length > 1 || adj.get(fr.v)!.includes(fr.v)) out.push(comp.sort());
        }
      }
    }
  }
  return out.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

const TRIVIAL = /^(?:import\b|from\b.+\bimport\b|[\W_]*|(?:else|try|finally|pass|return|break|continue|end|\)|\]|\}|\{)[\W]*)$/;
const WINDOW = 6;
/** hashes of every WINDOW-line run of normalized, non-trivial lines (whitespace-insensitive) */
export function windowHashes(text: string): { h: number; line: number }[] {
  const norm: { s: string; line: number }[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const s = raw.replace(/\s+/g, " ").trim();
    if (s.length < 4 || s.startsWith("#") || s.startsWith("//") || s.startsWith("*") || s.startsWith("\"\"\"") || TRIVIAL.test(s)) return;
    norm.push({ s, line: i + 1 });
  });
  const out: { h: number; line: number }[] = [];
  for (let i = 0; i + WINDOW <= norm.length; i++) {
    let h = 2166136261;
    for (let k = 0; k < WINDOW; k++) for (let c = 0; c < norm[i + k].s.length; c++) { h ^= norm[i + k].s.charCodeAt(c); h = Math.imul(h, 16777619); }
    out.push({ h: h >>> 0, line: norm[i].line });
  }
  return out;
}

/** Duplicated runs shared by two places (different files, or far apart in one file). Lines = covered line span estimate. */
export function findDuplicates(perFile: Map<string, { h: number; line: number }[]>, minWindows = 2, cap = 200): DupPair[] {
  const seen = new Map<number, { f: string; line: number }[]>();
  for (const [f, ws] of perFile) for (const w of ws) { const a = seen.get(w.h); if (a) { if (a.length < 6) a.push({ f, line: w.line }); } else seen.set(w.h, [{ f, line: w.line }]); }
  const pairs = new Map<string, { a: string; b: string; aLine: number; bLine: number; n: number }>();
  for (const occ of seen.values()) {
    if (occ.length < 2) continue;
    for (let i = 0; i < occ.length; i++) for (let j = i + 1; j < occ.length; j++) {
      const A = occ[i], B = occ[j];
      if (A.f === B.f && Math.abs(A.line - B.line) < WINDOW * 2) continue; // overlapping self-match
      const [x, y] = A.f <= B.f ? [A, B] : [B, A], key = `${x.f}\0${y.f}`;
      const p = pairs.get(key) ?? { a: x.f, b: y.f, aLine: x.line, bLine: y.line, n: 0 };
      p.n++; if (x.line < p.aLine) { p.aLine = x.line; p.bLine = y.line; }
      pairs.set(key, p);
    }
  }
  return [...pairs.values()].filter((p) => p.n >= minWindows).map((p) => ({ a: p.a, b: p.b, aLine: p.aLine, bLine: p.bLine, lines: p.n + WINDOW - 1 }))
    .sort((p, q) => q.lines - p.lines || p.a.localeCompare(q.a)).slice(0, cap);
}

/** Fan-in/out, then cycles, orphans, hubs, duplicates, dead names and large files over the assembled graph (mutates node metrics). */
export function computeStructure(nodes: Map<string, GraphNode>, edges: Map<string, GraphEdge>, parsed: { rel: string; windows?: { h: number; line: number }[]; idents?: Record<string, number> }[], apiAll: Endpoint[]): QualityReport {
  // ---- fan-in / fan-out ----------------------------------------------------------------
  const fanIn = new Map<string, Set<string>>(), fanOut = new Map<string, Set<string>>(), ext = new Map<string, Set<string>>();
  for (const e of edges.values()) {
    if (e.kind === "import") {
      (fanOut.get(e.from) ?? fanOut.set(e.from, new Set()).get(e.from)!).add(e.to);
      (fanIn.get(e.to) ?? fanIn.set(e.to, new Set()).get(e.to)!).add(e.from);
    } else if (nodes.get(e.to)?.kind === "external") (ext.get(e.from) ?? ext.set(e.from, new Set()).get(e.from)!).add(e.to);
  }
  for (const n of nodes.values()) if (n.kind === "file" && !n.archive) {
    n.metrics.fanIn = fanIn.get(n.id)?.size ?? 0; n.metrics.fanOut = fanOut.get(n.id)?.size ?? 0; n.metrics.extFanOut = ext.get(n.id)?.size ?? 0;
  }

  // ---- structural quality: cycles, unreferenced files, hubs, duplicates (product code) ---------------------------
  const productFiles = [...nodes.values()].filter((n) => n.kind === "file" && !n.archive && n.role === "product");
  const productIds = new Set(productFiles.map((n) => n.id));
  const cycles = findCycles(productFiles.map((n) => n.id), [...edges.values()].filter((e) => e.kind === "import" && productIds.has(e.from) && productIds.has(e.to)).map((e) => [e.from, e.to]));
  cycles.forEach((c, i) => c.forEach((id) => { nodes.get(id)!.metrics.cycle = i + 1; }));
  const entryFiles = new Set(apiAll.filter((e) => e.dir === "in" && e.kind === "cli").map((e) => e.file));
  const orphans = productFiles.filter((n) => (n.metrics.fanIn ?? 0) === 0 && !/(^|\/)(__init__|__main__|conftest|setup|manage|wsgi|asgi)\.py$|(^|\/)index\.(ts|js|tsx|jsx|mjs)$/.test(n.id) && !entryFiles.has(n.id) && (n.metrics.sloc ?? 0) > 0).map((n) => n.id);
  orphans.forEach((id) => { nodes.get(id)!.metrics.orphan = 1; });
  const hubs = productFiles.map((n) => ({ id: n.id, fanIn: n.metrics.fanIn ?? 0, fanOut: n.metrics.fanOut ?? 0 })).filter((h) => h.fanIn + h.fanOut >= 12).sort((a, b) => b.fanIn + b.fanOut - (a.fanIn + a.fanOut) || a.id.localeCompare(b.id)).slice(0, 25);
  const wins = new Map<string, { h: number; line: number }[]>();
  for (const p of parsed) if (p.windows && productIds.has(p.rel)) wins.set(p.rel, p.windows);
  const dups = findDuplicates(wins);
  const dupLines = new Map<string, number>();
  for (const d of dups) { dupLines.set(d.a, (dupLines.get(d.a) ?? 0) + d.lines); dupLines.set(d.b, (dupLines.get(d.b) ?? 0) + d.lines); }
  for (const [id, n] of dupLines) { const f = nodes.get(id)!; f.metrics.dupLines = Math.min(n, f.metrics.sloc ?? n); }
  const dead = findDeadFunctions([...nodes.values()].filter((n) => n.kind === "function" && n.role === "product"), parsed, apiAll);
  for (const d of dead) { nodes.get(d.id)!.metrics.dead = 1; const f = nodes.get(d.file)!; f.metrics.deadFns = (f.metrics.deadFns ?? 0) + 1; }
  const gods = findGods(productFiles);
  gods.forEach((g) => { nodes.get(g.id)!.metrics.god = 1; });
  return { cycles, orphans, hubs, dups, dead: dead.slice(0, 300), gods, notes: ["orphan = no static importer found; entry points, scripts and plugins loaded dynamically also look like this", `duplicates = runs of >= 2 overlapping ${6}-line windows (whitespace-insensitive)`] };
}
