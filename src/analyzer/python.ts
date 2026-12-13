import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PYAST = path.resolve(HERE, "../../py/pyast.py");

export interface PyFile {
  path: string; // absolute
  loc: number; sloc: number;
  imports: { module: string; level: number; names: string[]; line: number; as?: Record<string, string> }[];
  moduleCalls?: { line: number; name: string; dyn: boolean }[];
  functions: { name: string; qualname: string; line: number; endLine: number; complexity: number; kind: string; decorated?: boolean; decos?: string[]; calls?: { line: number; name: string; dyn: boolean }[] }[];
  classes: { name: string; qualname: string; line: number; endLine: number }[];
  markers: { line: number; text: string }[];
  error: string | null;
}

export interface PyResult {
  stdlib: Set<string>;
  files: Map<string, PyFile>; // keyed by absolute path
  available: boolean;
  reason?: string;
}

/** Run the stdlib-ast helper in batches. Never throws: on failure returns available=false so callers can fall back. */
export function runPyAst(absPaths: string[], timeoutMs = 120_000, python = "python3"): PyResult {
  const res: PyResult = { stdlib: new Set(), files: new Map(), available: true };
  const BATCH = 4000;
  for (let i = 0; i < absPaths.length; i += BATCH) {
    const batch = absPaths.slice(i, i + BATCH);
    const r = spawnSync(python, ["-I", PYAST], {
      input: JSON.stringify(batch), maxBuffer: 512 * 1024 * 1024, timeout: timeoutMs,
      env: { PATH: process.env.PATH ?? "" }, // scrubbed env: the helper needs nothing else
    });
    if (r.error || r.status !== 0) {
      return { ...res, available: false, reason: r.error ? String(r.error.message) : `python exited ${r.status}: ${r.stderr?.toString().slice(0, 200)}` };
    }
    const out = JSON.parse(r.stdout.toString("utf8")) as { stdlib: string[]; files: PyFile[] };
    out.stdlib.forEach((s) => res.stdlib.add(s));
    for (const f of out.files) res.files.set(f.path, f);
  }
  return res;
}

/** Index of dotted module names to repo-relative file paths. */
export class PyModuleIndex {
  private byDotted = new Map<string, string>();
  constructor(pyFiles: string[]) {
    const reg = (dotted: string, file: string) => { if (dotted && !this.byDotted.has(dotted)) this.byDotted.set(dotted, file); };
    for (const f of pyFiles.slice().sort()) {
      const noExt = f.replace(/\.py$/, "");
      const parts = noExt.split("/");
      const isInit = parts[parts.length - 1] === "__init__";
      const modParts = isInit ? parts.slice(0, -1) : parts;
      reg(modParts.join("."), f);
      // common source-root layouts: src/pkg/mod.py is importable as pkg.mod
      if (modParts[0] === "src" || modParts[0] === "lib") reg(modParts.slice(1).join("."), f);
    }
  }
  has(dotted: string): string | undefined { return this.byDotted.get(dotted); }
}

export interface ResolvedImport {
  internal: string[]; // repo-relative target files
  external?: string; // top-level package name when nothing internal matched
  unresolvedRelative?: boolean;
  brokenInternal?: boolean; // top-level package is in the repo but the submodule does not exist
}

/** Resolve one import statement from `importer` (repo-relative) to files in the repo, or an external package. */
export function resolvePyImport(
  importer: string, imp: { module: string; level: number; names: string[] },
  idx: PyModuleIndex,
): ResolvedImport {
  const dir = importer.split("/").slice(0, -1);
  const joinDot = (...p: string[]) => p.filter(Boolean).join(".");

  const tryBases: string[][] = [];
  if (imp.level > 0) {
    const base = dir.slice(0, Math.max(0, dir.length - (imp.level - 1)));
    tryBases.push(base);
  } else {
    tryBases.push([]); // from repo root / source roots (handled by index)
    tryBases.push(dir); // script-style: sibling modules importable from the script's own dir
  }
  for (const base of tryBases) {
    const prefix = base.join(".");
    const modDotted = joinDot(prefix, imp.module);
    const modFile = modDotted ? idx.has(modDotted) : (imp.level > 0 ? idx.has(joinDot(prefix, "__init__")) ?? undefined : undefined);
    const sub: string[] = [];
    const symbols: string[] = [];
    for (const n of imp.names) {
      const f = n === "*" ? undefined : idx.has(joinDot(modDotted || prefix, n));
      if (f) sub.push(f); else symbols.push(n);
    }
    const internal = new Set<string>(sub);
    if (modFile && (symbols.length > 0 || sub.length === 0)) internal.add(modFile);
    internal.delete(importer);
    if (internal.size) return { internal: [...internal].sort() };
    // `import a.b.c` where only the parent package resolves: link to the deepest existing prefix
    if (imp.level === 0 && !imp.names.length) {
      const parts = imp.module.split(".");
      for (let k = parts.length - 1; k >= 1; k--) {
        const f = idx.has(joinDot(prefix, parts.slice(0, k).join(".")));
        if (f && f !== importer) return { internal: [f] };
      }
    }
  }
  if (imp.level > 0) return { internal: [], unresolvedRelative: true };
  const top = imp.module.split(".")[0];
  if (idx.has(top)) return { internal: [], brokenInternal: true };
  return { internal: [], external: top };
}
