import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { Config, configHash, loadConfig } from "../config.js";
import type { Graph, GraphEdge, GraphNode, Issue, Metrics, ZoneRole } from "../types.js";
import { listFiles } from "./walk.js";
import { analyzeApprox, langOf } from "./lang.js";
import { applyGit, applyWorktree, readGit, readWorktree } from "./git.js";
import { applyRisk } from "../risk.js";
import { RUNTIME_RULES, scanRuntime, type RuntimeHit } from "./runtime.js";
import { redact, scanSecrets, SECRET_SCAN_FILE, type SecretHit } from "./secrets.js";
import { findCycles, findDuplicates, windowHashes, type QualityReport } from "./structure.js";
import { analyzePeople } from "./people.js";
import { scanInfra } from "./infra.js";
import { scanEnv } from "./env.js";
import { scanData } from "./sql.js";
import { countIdents, findDeadFunctions, findGods } from "./dead.js";
import { scanApi, type Endpoint } from "./api.js";
import { analyzeTree, treeSitterReady } from "./treesitter.js";
import { buildImportCtx, resolveImport } from "./imports.js";
import { analyzeDeps, type ExternalUse } from "./deps.js";
import { PyModuleIndex, resolvePyImport, runPyAst, type PyFile } from "./python.js";

export const ANALYZER_VERSION = "0.1.0";
const TEST_DIR_RE = /^(tests?|__tests__|specs?|e2e)$/i;

export interface AnalyzeOptions {
  config?: Config;
  log?: (m: string) => void;
}

const topOf = (p: string) => (p.includes("/") ? p.split("/")[0] : "(root)");
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : ".");

function git(root: string, args: string[]): string | null {
  try { return execFileSync("git", ["-C", root, ...args], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return null; }
}

/** Decide each top-level directory's role. Product = largest non-test, non-aux code dirs. */
export function classifyZones(slocByTop: Map<string, number>, cfg: Config): Map<string, ZoneRole> {
  const roles = new Map<string, ZoneRole>();
  const candidates: [string, number][] = [];
  for (const [top, sloc] of slocByTop) {
    if (cfg.zoneRoles[top]) roles.set(top, cfg.zoneRoles[top]);
    else if (top === "(root)") roles.set(top, "aux");
    else if (TEST_DIR_RE.test(top)) roles.set(top, "tests");
    else if (cfg.auxNames.includes(top.toLowerCase())) roles.set(top, "aux");
    else candidates.push([top, sloc]);
  }
  const max = Math.max(0, ...candidates.map((c) => c[1]));
  for (const [top, sloc] of candidates) roles.set(top, sloc >= 0.25 * max && sloc > 0 ? "product" : "aux");
  return roles;
}

/** Pick service directories (dir paths) among code files. Returns [serviceDirs, coreDirs]. */
export function detectServices(
  codeFiles: string[], roles: Map<string, ZoneRole>, cfg: Config,
): { services: string[]; } {
  const set = new Set<string>();
  const productTops = [...roles].filter(([, r]) => r === "product").map(([t]) => t).sort();
  const codeDirsUnder = (prefix: string) => {
    const kids = new Map<string, number>();
    for (const f of codeFiles) {
      if (!f.startsWith(prefix + "/")) continue;
      const rest = f.slice(prefix.length + 1);
      if (rest.includes("/")) kids.set(rest.split("/")[0], (kids.get(rest.split("/")[0]) ?? 0) + 1);
    }
    return [...kids.keys()].sort();
  };
  if (cfg.serviceRoots.length) {
    for (const r of cfg.serviceRoots) for (const k of codeDirsUnder(r.replace(/\/$/, ""))) set.add(`${r.replace(/\/$/, "")}/${k}`);
  } else if (productTops.length === 1) {
    const top = productTops[0];
    const kids = codeDirsUnder(top);
    const looksLikeContainer = ["packages", "apps", "services"].includes(top);
    for (const k of kids) set.add(`${top}/${k}`);
    // root-level code files of the product package form a "core" service (the top dir itself)
    if (!looksLikeContainer && codeFiles.some((f) => dirOf(f) === top)) set.add(top);
  } else {
    for (const t of productTops) set.add(t);
  }
  return { services: [...set].sort() };
}

/** One analyzed file; cached between incremental refreshes (keyed by relative path, invalidated by mtime+size). */
export interface Parsed {
  rel: string; lang: string | null; archive: boolean; bytes: number; mtimeMs: number; loc?: number; sloc?: number;
  quality: "exact" | "approximate" | "none"; py?: PyFile; approx?: ReturnType<typeof analyzeApprox>; tree?: { functions: { name: string; qualname: string; line: number; endLine: number; complexity: number }[]; classes: number };
  markers: { line: number; text: string }[]; runtime: RuntimeHit[]; api?: Endpoint[]; secrets?: SecretHit[]; windows?: { h: number; line: number }[]; idents?: Record<string, number>; unparsable?: string;
}

/**
 * Incremental analyzer. `refresh()` re-lists files and re-parses ONLY new/changed ones (by mtime+size), dropping deleted ones;
 * `build()` assembles the graph from the cache (no file reads, no parsing). `analyzeRepo` is the one-shot convenience.
 */
export class RepoAnalyzer {
  readonly root: string;
  readonly cfg: Config;
  private log: (m: string) => void;
  private cache = new Map<string, Parsed>();
  private stdlib = new Set<string>();
  private pyAvailable = true;
  private pyReason: string | undefined;
  private usedGit = false;

  constructor(rootInput: string, opts: AnalyzeOptions = {}) {
    this.log = opts.log ?? (() => {});
    this.root = path.resolve(rootInput);
    this.cfg = opts.config ?? loadConfig(this.root, this.log);
  }

  refresh(): { added: string[]; changed: string[]; removed: string[] } {
    const { root, cfg } = this;
    const { files, usedGit } = listFiles(root, cfg.ignore);
    this.usedGit = usedGit;
    this.log(`found ${files.length} files (${usedGit ? "git-aware" : "manual walk"})`);
    const present = new Set(files);
    const removed = [...this.cache.keys()].filter((f) => !present.has(f));
    for (const r of removed) this.cache.delete(r);
    const added: string[] = [], changed: string[] = [], stats = new Map<string, fs.Stats>();
    for (const rel of files) {
      let st: fs.Stats;
      try { st = fs.statSync(path.join(root, rel)); } catch { continue; }
      const c = this.cache.get(rel);
      if (!c) added.push(rel); else if (c.mtimeMs !== st.mtimeMs || c.bytes !== st.size) changed.push(rel); else continue;
      stats.set(rel, st);
    }
    const dirty = [...added, ...changed];
    const pyDirty = dirty.filter((f) => f.endsWith(".py"));
    let py: ReturnType<typeof runPyAst> | null = null;
    if (pyDirty.length && (this.pyAvailable || this.cache.size === 0)) {
      py = runPyAst(pyDirty.map((f) => path.join(root, f)));
      this.pyAvailable = py.available; this.pyReason = py.reason;
      py.stdlib.forEach((x) => this.stdlib.add(x));
    }
    for (const rel of dirty) {
      const abs = path.join(root, rel), st = stats.get(rel)!;
      const lang = langOf(rel);
      const p: Parsed = { rel, lang, archive: !lang, bytes: st.size, mtimeMs: st.mtimeMs, quality: "none", markers: [], runtime: [] };
      let text: string | null = null;
      const readText = () => (text ??= fs.readFileSync(abs, "utf8"));
      try {
        if (lang && st.size > cfg.maxFileBytes) {
          p.archive = true; p.lang = null; p.unparsable = `skipped: ${st.size} bytes exceeds maxFileBytes`;
        } else if (lang === "python" && this.pyAvailable && py) {
          const f = py.files.get(abs);
          if (f) {
            p.py = f; p.loc = f.loc; p.sloc = f.sloc; p.markers = f.markers; p.quality = "exact";
            if (f.error) { p.quality = "none"; p.unparsable = f.error; }
          }
        } else if (lang) {
          const t = treeSitterReady() ? analyzeTree(readText(), lang, rel) : null;
          if (t) { p.approx = t; p.tree = { functions: t.functions, classes: t.classes }; p.quality = t.syntaxErrors ? "approximate" : "exact"; }
          else { p.approx = analyzeApprox(readText(), lang); p.quality = "approximate"; }
          p.loc = p.approx.loc; p.sloc = p.approx.sloc; p.markers = p.approx.markers;
        }
        if (!p.archive) { p.runtime = scanRuntime(readText()); p.api = scanApi(readText(), rel, lang); }
        else if (/\.(proto|graphql|gql)$/.test(rel) && st.size <= 500_000) p.api = scanApi(readText(), rel, lang);
        if ((!p.archive || SECRET_SCAN_FILE.test(rel)) && st.size <= 1_000_000) p.secrets = scanSecrets(readText());
        if (!p.archive && lang && st.size <= 400_000) { p.windows = windowHashes(readText()); p.idents = countIdents(readText()); }
      } catch (e) { p.unparsable = `read failed: ${(e as Error).message}`; }
      this.cache.set(rel, p);
    }
    return { added, changed, removed };
  }

  build(): Graph {
    const { root, cfg } = this;
    const usedGit = this.usedGit;
    const parsed = [...this.cache.values()].sort((a, b) => (a.rel < b.rel ? -1 : 1));
    const files = parsed.map((p) => p.rel);
    const py = { stdlib: this.stdlib, available: this.pyAvailable, reason: this.pyReason };
    const notes: string[] = [];
    const unparsable: Graph["meta"]["unparsable"] = parsed.filter((p) => p.unparsable).map((p) => ({ path: p.rel, reason: p.unparsable! }));
    const issues: Issue[] = [];
    const nodes = new Map<string, GraphNode>();
    const edges = new Map<string, GraphEdge>();
    if (!py.available) notes.push(`python3 helper unavailable (${py.reason}); .py files analyzed with regex fallback (approximate)`);
    void files; void usedGit;

  // ---- zones, services -----------------------------------------------------------------
  const slocByTop = new Map<string, number>();
  for (const p of parsed) if (!p.archive) slocByTop.set(topOf(p.rel), (slocByTop.get(topOf(p.rel)) ?? 0) + (p.sloc ?? 0));
  for (const p of parsed) if (!slocByTop.has(topOf(p.rel))) slocByTop.set(topOf(p.rel), 0);
  const roles = classifyZones(slocByTop, cfg);
  const codeFiles = parsed.filter((p) => !p.archive).map((p) => p.rel);
  const { services } = detectServices(codeFiles, roles, cfg);
  const serviceSet = new Set(services);
  // non-product zones are one "service" each for the service-level view (not counted toward serviceCount)
  const zoneServices = [...roles].filter(([, r]) => r !== "product").map(([t]) => t).filter((t) => t !== "(root)");
  const serviceOf = (rel: string): string | null => {
    let d = dirOf(rel);
    while (d !== ".") { if (serviceSet.has(d)) return d; d = dirOf(d); }
    const t = topOf(rel);
    return roles.get(t) !== "product" && zoneServices.includes(t) ? t : null;
  };

  // ---- nodes ---------------------------------------------------------------------------
  const repoName = path.basename(root);
  nodes.set(".", { id: ".", kind: "repo", name: repoName, path: ".", parent: null, zone: null, role: null, lang: null, quality: "none", metrics: {} });
  const ensureDir = (d: string) => {
    if (nodes.has(d)) return;
    const parent = dirOf(d);
    if (parent !== "." ) ensureDir(parent);
    const top = topOf(d + "/x");
    nodes.set(d, {
      id: d, kind: "dir", name: d.split("/").pop()!, path: d, parent, zone: top, role: roles.get(top) ?? "aux",
      lang: null, quality: "none", metrics: {}, isService: serviceSet.has(d) || (!d.includes("/") && zoneServices.includes(d)),
      service: serviceOf(d + "/x"),
    });
  };

  for (const p of parsed) {
    const d = dirOf(p.rel);
    if (d !== ".") ensureDir(d);
    const top = topOf(p.rel);
    const m: Metrics = { bytes: p.bytes, files: 1 };
    if (!p.archive && p.loc !== undefined) { m.loc = p.loc; m.sloc = p.sloc; m.markers = p.markers.length; }
    nodes.set(p.rel, {
      id: p.rel, kind: "file", name: p.rel.split("/").pop()!, path: p.rel, parent: d, zone: top, role: roles.get(top) ?? "aux",
      lang: p.lang, archive: p.archive || undefined, service: serviceOf(p.rel), quality: p.quality, metrics: m,
    });
    // markers -> issues
    p.markers.forEach((mk, i) => issues.push({ id: `todo:${p.rel}:${mk.line}:${i}`, nodeId: p.rel, line: mk.line, severity: 1, source: "todo", message: redact(mk.text) }));
    if (p.secrets?.length) {
      m.secrets = p.secrets.length;
      p.secrets.forEach((sc, i) => issues.push({ id: `secret:${p.rel}:${sc.line}:${i}`, nodeId: p.rel, line: sc.line, severity: 5, source: "secret", message: `secret-looking value (${sc.kind}); value not stored` }));
    }
    if (p.py) {
      if (p.py.error) {
        issues.push({ id: `parse:${p.rel}`, nodeId: p.rel, severity: 3, source: "parse-error", message: p.py.error });
      } else {
        const seen = new Map<string, number>();
        let cSum = 0, cMax = 0;
        for (const f of p.py.functions) {
          let id = `${p.rel}#${f.qualname}`;
          const n = (seen.get(id) ?? 0) + 1; seen.set(id, n); if (n > 1) id += `~${n}`;
          nodes.set(id, { id, kind: "function", name: f.name, path: p.rel, parent: p.rel, zone: top, role: roles.get(top) ?? "aux",
            lang: "python", service: serviceOf(p.rel), quality: "exact", line: f.line, endLine: f.endLine,
            metrics: { loc: f.endLine - f.line + 1, complexity: f.complexity } });
          cSum += f.complexity; cMax = Math.max(cMax, f.complexity);
        }
        m.functions = p.py.functions.length; m.classes = p.py.classes.length;
        m.complexity = cMax; m.complexitySum = cSum; m.complexityMean = p.py.functions.length ? +(cSum / p.py.functions.length).toFixed(2) : 0;
      }
    } else if (p.tree) {
      const seen = new Map<string, number>();
      let cSum = 0, cMax = 0;
      for (const f of p.tree.functions) {
        let id = `${p.rel}#${f.qualname}`;
        const n = (seen.get(id) ?? 0) + 1; seen.set(id, n); if (n > 1) id += `~${n}`;
        nodes.set(id, { id, kind: "function", name: f.name, path: p.rel, parent: p.rel, zone: top, role: roles.get(top) ?? "aux",
          lang: p.lang, service: serviceOf(p.rel), quality: p.quality, line: f.line, endLine: f.endLine, metrics: { loc: f.endLine - f.line + 1, complexity: f.complexity } });
        cSum += f.complexity; cMax = Math.max(cMax, f.complexity);
      }
      m.functions = p.tree.functions.length; m.classes = p.tree.classes;
      m.complexity = cMax; m.complexitySum = cSum; m.complexityMean = p.tree.functions.length ? +(cSum / p.tree.functions.length).toFixed(2) : 0;
    } else if (p.approx) {
      m.complexity = p.approx.complexity; m.functions = 0;
    }
    if (p.quality === "none" && p.lang && !p.py?.error && !unparsable.find((u) => u.path === p.rel)) unparsable.push({ path: p.rel, reason: "not analyzed" });
  }

  // ---- edges: Python imports -----------------------------------------------------------
  const idx = new PyModuleIndex(files.filter((f) => f.endsWith(".py")));
  const addEdge = (from: string, to: string, kind: GraphEdge["kind"], line: number, text: string, confidence: GraphEdge["confidence"] = "detected") => {
    const key = `${from}\0${to}\0${kind}`;
    let e = edges.get(key);
    if (!e) { e = { from, to, kind, weight: 0, confidence, evidence: [] }; edges.set(key, e); }
    e.weight++;
    if (e.evidence.length < 10) e.evidence.push({ file: from, line, text });
  };
  const ensureExternal = (name: string, cat: "stdlib" | "thirdparty") => {
    const id = `ext:${cat}:${name}`;
    if (!nodes.has(id)) nodes.set(id, { id, kind: "external", name, path: id, parent: null, zone: null, role: null, lang: null, quality: "exact", extCategory: cat, metrics: {} });
    return id;
  };
  for (const p of parsed) {
    if (!p.py || p.py.error) continue;
    for (const imp of p.py.imports) {
      const r = resolvePyImport(p.rel, imp, idx);
      const text = (imp.level ? ".".repeat(imp.level) : "") + imp.module + (imp.names.length ? ` (${imp.names.slice(0, 4).join(", ")})` : "");
      for (const t of r.internal) addEdge(p.rel, t, "import", imp.line, text);
      if (r.external) {
        const std = py.stdlib.has(r.external);
        addEdge(p.rel, ensureExternal(r.external, std ? "stdlib" : "thirdparty"), "external", imp.line, text);
      } else if (r.brokenInternal || r.unresolvedRelative) {
        issues.push({ id: `broken-import:${p.rel}:${imp.line}`, nodeId: p.rel, line: imp.line, severity: 3, source: "broken-import",
          message: `import "${text}" does not resolve to any file in the repo` });
      }
      if (r.unresolvedRelative) {
        notes.push(`unresolved relative import in ${p.rel}:${imp.line}`);
      }
    }
  }
  const goMods: { dir: string; module: string }[] = [];
  for (const f of files) if (path.basename(f) === "go.mod") { try { const m = /^module\s+(\S+)/m.exec(fs.readFileSync(path.join(root, f), "utf8")); if (m) goMods.push({ dir: dirOf(f) === "." ? "" : dirOf(f), module: m[1] }); } catch { /* unreadable go.mod: imports stay external */ } }
  const importCtx = buildImportCtx(codeFiles, goMods);
  for (const p of parsed) {
    if (!p.approx || !p.lang) continue;
    for (const imp of p.approx.imports) {
      if (imp.module.startsWith(".") && (p.lang === "javascript" || p.lang === "typescript")) {
        const target = path.posix.normalize(path.posix.join(dirOf(p.rel), imp.module));
        const stem = target.replace(/\.(?:[cm]?js|jsx)$/, ""); // ESM TypeScript writes "./x.js" for x.ts
        const hit = [target, ...["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"].map((e) => `${stem}.${e}`), ...["ts", "tsx", "js", "jsx"].map((e) => `${target}/index.${e}`)].find((c) => nodes.get(c)?.kind === "file");
        if (hit) { addEdge(p.rel, hit, "import", imp.line, imp.module); continue; }
        continue; // unresolved relative import: not an external package
      }
      const r = resolveImport(p.lang, p.rel, imp.module, importCtx);
      if (!r) continue;
      if ("files" in r) for (const f of r.files) { if (f !== p.rel && nodes.get(f)?.kind === "file") addEdge(p.rel, f, "import", imp.line, imp.module); }
      else addEdge(p.rel, ensureExternal(r.external, r.cat), "external", imp.line, imp.module);
    }
  }

  // ---- runtime systems (inferred from literal evidence in product code) --------------------
  for (const p of parsed) {
    if (p.archive || nodes.get(p.rel)?.role !== "product") continue;
    for (const h of p.runtime) {
      const id = `system:${h.rule.id}`;
      if (!nodes.has(id)) nodes.set(id, { id, kind: "external", name: h.rule.name, path: id, parent: null, zone: null, role: null, lang: null, quality: "approximate", extCategory: "system", metrics: {} });
      addEdge(p.rel, id, h.rule.kind, h.line, h.text, "inferred");
    }
  }

  // ---- API surface: inbound routes/jobs/CLI, outbound hosts (product code only) -----------------
  const apiAll: Endpoint[] = [];
  for (const p of parsed) {
    if ((p.archive && !/\.(proto|graphql|gql)$/.test(p.rel)) || nodes.get(p.rel)?.role !== "product" || !p.api) continue;
    for (const e of p.api) {
      apiAll.push(e);
      if (e.dir !== "out" || !e.host || RUNTIME_RULES.some((r) => r.re.test(e.host + e.path))) continue; // known systems already have a chip
      const id = `system:host:${e.host}`;
      if (!nodes.has(id)) nodes.set(id, { id, kind: "external", name: e.host, path: id, parent: null, zone: null, role: null, lang: null, quality: "approximate", extCategory: "system", metrics: {} });
      addEdge(p.rel, id, "http", e.line, e.text, e.confidence);
    }
  }
  apiAll.sort((a, b) => a.dir.localeCompare(b.dir) || a.file.localeCompare(b.file) || a.line - b.line);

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
  const qualityReport: QualityReport = { cycles, orphans, hubs, dups, dead: dead.slice(0, 300), gods, notes: ["orphan = no static importer found; entry points, scripts and plugins loaded dynamically also look like this", `duplicates = runs of >= 2 overlapping ${6}-line windows (whitespace-insensitive)`] };

  // ---- rollups: dirs and repo ----------------------------------------------------------
  const rollup = (n: GraphNode, f: GraphNode) => {
    const a = n.metrics, b = f.metrics;
    a.files = (a.files ?? 0) + 1;
    a.bytes = (a.bytes ?? 0) + (b.bytes ?? 0);
    if (f.archive) { a.archiveFiles = ((a.archiveFiles as number) ?? 0) + 1; return; }
    a.codeFiles = ((a.codeFiles as number) ?? 0) + 1;
    a.loc = (a.loc ?? 0) + (b.loc ?? 0); a.sloc = (a.sloc ?? 0) + (b.sloc ?? 0);
    a.functions = (a.functions ?? 0) + (b.functions ?? 0); a.markers = (a.markers ?? 0) + (b.markers ?? 0);
    a.complexity = Math.max(a.complexity ?? 0, b.complexity ?? 0);
  };
  for (const n of nodes.values()) if (n.kind === "dir" || n.kind === "repo") n.metrics = {};
  for (const f of nodes.values()) {
    if (f.kind !== "file") continue;
    let d: string | null = f.parent;
    while (d) { rollup(nodes.get(d)!, f); d = nodes.get(d)!.parent; }
    rollup(nodes.get(".")!, f);
  }

  // ---- meta ----------------------------------------------------------------------------
  const languages: Record<string, number> = {};
  for (const n of nodes.values()) if (n.kind === "file" && n.lang && !n.archive) languages[n.lang] = (languages[n.lang] ?? 0) + (n.metrics.sloc ?? 0);
  const zones = [...roles].map(([id, role]) => {
    const inZone = [...nodes.values()].filter((n) => n.kind === "file" && n.zone === id && !n.archive);
    return { id, role, sloc: inZone.reduce((s, n) => s + (n.metrics.sloc ?? 0), 0), files: inZone.length };
  }).sort((a, b) => a.id.localeCompare(b.id));

  const productServices = services.filter((s) => roles.get(topOf(s + "/x")) === "product");
  const defaultView: "file" | "service" = productServices.length < cfg.minServicesForServiceView ? "file" : "service";
  if (defaultView === "file") notes.push(`${productServices.length} services detected (< ${cfg.minServicesForServiceView}); defaulting to file-level city`);

  const sortedNodes = [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id));
  const sortedEdges = [...edges.values()].sort((a, b) => (a.from + a.to + a.kind).localeCompare(b.from + b.to + b.kind));
  const graph: Graph = {
    schemaVersion: 1,
    meta: {
      repo: repoName, root, commit: git(root, ["rev-parse", "HEAD"]), generatedAt: new Date().toISOString(),
      analyzerVersion: ANALYZER_VERSION, configHash: configHash(cfg), defaultView,
      serviceCount: productServices.length, services: productServices, zones, languages, unparsable,
      toolReports: { pytest: "none", coverage: "none" }, api: apiAll.slice(0, 3000), notes: [...new Set(notes)].slice(0, 50),
    },
    nodes: sortedNodes, edges: sortedEdges, issues: issues.sort((a, b) => a.id.localeCompare(b.id)),
  };
  {
    const uses = { python: new Map() as ExternalUse, node: new Map() as ExternalUse };
    for (const e of sortedEdges) {
      if (e.kind !== "external" || !e.to.startsWith("ext:thirdparty:")) continue;
      if (!/\.(py|js|jsx|ts|tsx|mjs|cjs)$/.test(e.from)) continue; // Go/Rust/Java externals are not npm or PyPI packages
      const bucket = e.from.endsWith(".py") ? uses.python : uses.node;
      const name = e.to.slice("ext:thirdparty:".length);
      (bucket.get(name) ?? bucket.set(name, { files: [] }).get(name)!).files.push(e.from);
    }
    const zoneOf = (rel: string) => nodes.get(rel)?.zone ?? topOf(rel);
    // local modules found by sys.path tricks (not resolvable as imports) are not packages: any .py file or directory name
    const firstParty = new Set<string>();
    for (const f of codeFiles) for (const seg of f.replace(/\.py$/, "").split("/")) firstParty.add(seg);
    graph.meta.quality = qualityReport;
    graph.meta.env = scanEnv(root, parsed.map((p) => p.rel));
    { const d = scanData(root, parsed.map((p) => p.rel)); if (d) graph.meta.data = d; }
    graph.meta.infra = scanInfra(root, parsed.map((p) => p.rel)).slice(0, 2000);
    graph.meta.deps = analyzeDeps(root, parsed.map((p) => p.rel), uses, zoneOf, firstParty);
  }
  applyGit(graph, readGit(root, cfg.risk.churnWindowDays));
  applyWorktree(graph, readWorktree(root));
  applyRisk(graph, cfg);
  { const pr = analyzePeople(graph); if (pr) graph.meta.people = pr; }
  return graph;
  }
}

export function analyzeRepo(rootInput: string, opts: AnalyzeOptions = {}): Graph {
  const a = new RepoAnalyzer(rootInput, opts);
  a.refresh();
  return a.build();
}
