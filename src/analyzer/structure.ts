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
