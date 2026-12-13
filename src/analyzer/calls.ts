import type { PyFile } from "./python.js";
import { resolvePyImport, type PyModuleIndex } from "./python.js";
import type { Endpoint } from "./api.js";

/**
 * Static call graph for Python (from the stdlib `ast`; nothing is executed) and the entry points a request trace can start from.
 * Every call site carries file:line. Honesty rules:
 *  - "exact":    the callee is named in the source and resolves through the file's own definitions or imports
 *  - "inferred": a method call whose receiver type is unknown, resolved only because exactly one method of that name exists
 *  - "unknown":  computed callees (`fns[k]()`), imported names that cannot be found, or method names defined more than once
 *  - "external": the callee lives in an imported third-party / stdlib package
 *  Calls to names the repo never defines (builtins, library methods) are omitted rather than guessed.
 */
export type CallKind = "exact" | "inferred" | "unknown" | "external";
export interface CallSite { line: number; name: string; kind: CallKind; to?: string; ext?: string; why: string }
export type EntryKind = "http" | "cli" | "cron" | "main" | "handler";
export interface Entry {
  id: string; kind: EntryKind; label: string; file: string; line: number;
  start: string | null; // function id (or `<file>#<module>` for module-level code); null = the handler cannot be found statically
  fromLine?: number; // module-level start: only calls at or after this line
  confidence: "detected" | "inferred"; why: string;
}
export interface TraceData { calls: Record<string, CallSite[]>; entries: Entry[]; fnCount: number; callCount: number; truncated?: boolean }

const BUILTINS = new Set("print len range int str float bool list dict set tuple min max sum abs sorted reversed enumerate zip map filter any all isinstance issubclass getattr setattr hasattr type super open repr id hash iter next round format bytes bytearray frozenset object property staticmethod classmethod callable vars dir input exit quit compile eval exec divmod pow chr ord hex bin oct slice memoryview complex ascii globals locals".split(" "));
const COMMON_METHODS = new Set("get set add append extend update pop items keys values join split rsplit strip lstrip rstrip format replace lower upper encode decode read write readline close open copy clear remove insert sort index count find startswith endswith send run start stop put wait cancel result done submit flush seek tell fetch load dump dumps loads search match group groups sub findall isoformat strftime total_seconds hexdigest digest".split(" "));
export const MODULE_SCOPE = "<module>";
const MAX_CALLS_TOTAL = 30_000;

export interface CallInput {
  files: { rel: string; py: PyFile; role: string | null }[];
  idx: PyModuleIndex;
  endpoints: Endpoint[];
  ensureExternal: (name: string, cat: "stdlib" | "thirdparty") => string;
  stdlib: Set<string>;
  fnIds: Map<string, string>; // `${file}#${qualname}` -> node id (handles duplicate-name suffixes)
}

type Binding = { kind: "module"; file: string; dotted: string } | { kind: "symbol"; file: string; name: string } | { kind: "external"; name: string };

export function buildCallGraph(inp: CallInput): TraceData {
  const byFile = new Map(inp.files.map((f) => [f.rel, f]));
  const fnOf = (file: string, qual: string) => inp.fnIds.get(`${file}#${qual}`);
  // methods by bare name across product code (for the "exactly one method with this name" inference)
  const methodsByName = new Map<string, string[]>();
  for (const f of inp.files) {
    if (f.role !== "product") continue;
    for (const fn of f.py.functions) if (fn.kind === "method") { const id = fnOf(f.rel, fn.qualname); if (id) (methodsByName.get(fn.name) ?? methodsByName.set(fn.name, []).get(fn.name)!).push(id); }
  }
  const anyFnNamed = new Set<string>();
  for (const f of inp.files) for (const fn of f.py.functions) anyFnNamed.add(fn.name);

  // import bindings per file
  const bindings = new Map<string, Map<string, Binding>>();
  const bindingsOf = (file: string): Map<string, Binding> => {
    let m = bindings.get(file);
    if (m) return m;
    m = new Map();
    bindings.set(file, m);
    const f = byFile.get(file);
    if (!f) return m;
    for (const imp of f.py.imports) {
      for (const [alias, orig] of Object.entries(imp.as ?? {})) {
        if (imp.names.length === 0) { // import a.b.c [as x]
          const r = resolvePyImport(file, { module: imp.module, level: imp.level, names: [] }, inp.idx);
          if (r.internal.length) m.set(alias, { kind: "module", file: r.internal[0], dotted: imp.module === orig || alias === orig ? orig : imp.module });
          else if (r.external) m.set(alias, { kind: "external", name: r.external });
        } else { // from M import name [as alias]
          const whole = resolvePyImport(file, { module: imp.module, level: imp.level, names: [] }, inp.idx);
          const one = resolvePyImport(file, { module: imp.module, level: imp.level, names: [orig] }, inp.idx);
          const sub = one.internal.find((x) => !whole.internal.includes(x));
          if (sub) m.set(alias, { kind: "module", file: sub, dotted: (imp.module ? imp.module + "." : "") + orig });
          else if (whole.internal.length) m.set(alias, { kind: "symbol", file: whole.internal[0], name: orig });
          else if (one.internal.length) m.set(alias, { kind: "symbol", file: one.internal[0], name: orig });
          else if (one.external) m.set(alias, { kind: "external", name: one.external });
        }
      }
    }
    return m;
  };

  /** A function or class constructor named `name` defined (or re-exported) by `file`. */
  const findSymbol = (file: string, name: string, depth = 0): { id: string; via?: string } | null => {
    const direct = fnOf(file, name);
    if (direct) return { id: direct };
    const ctor = fnOf(file, `${name}.__init__`);
    if (ctor) return { id: ctor, via: `constructs ${name}` };
    if (depth >= 3) return null;
    const b = bindingsOf(file).get(name);
    if (b?.kind === "symbol") { const r = findSymbol(b.file, b.name, depth + 1); if (r) return { id: r.id, via: r.via ?? `re-exported by ${file}` }; }
    return null;
  };

  const classesOf = (file: string) => byFile.get(file)?.py.classes ?? [];
  const calls: Record<string, CallSite[]> = {};
  let total = 0, truncated = false;

  const resolveOne = (file: string, fnQual: string, name: string, dyn: boolean, line: number): CallSite | null => {
    if (dyn || !name) return { line, name: "<computed>", kind: "unknown", why: "the callee is computed at runtime (subscript, call result or getattr); it cannot be followed statically" };
    const parts = name.split(".");
    const root = parts[0];
    const b = bindingsOf(file);
    const encl = classesOf(file).filter((c) => fnQual.startsWith(c.qualname + ".")).sort((a, z) => z.qualname.length - a.qualname.length)[0];
    if (parts.length === 1) {
      if (BUILTINS.has(root)) return null;
      // nested function (own or an enclosing scope's) before module level
      const classQuals = new Set(classesOf(file).map((c) => c.qualname));
      for (let q = fnQual; ; ) {
        if (!classQuals.has(q)) { // a class body is not an enclosing scope for bare names
          const cand = fnOf(file, q ? `${q}.${root}` : root);
          if (cand) return { line, name, kind: "exact", to: cand, why: `defined in ${file}` };
        }
        if (!q) break;
        const cut = q.lastIndexOf(".");
        q = cut < 0 ? "" : q.slice(0, cut);
      }
      const ctor = fnOf(file, `${root}.__init__`);
      if (ctor) return { line, name, kind: "exact", to: ctor, why: `constructs ${root} (${file})` };
      const bind = b.get(root);
      if (bind?.kind === "symbol") {
        const hit = findSymbol(bind.file, bind.name);
        if (hit) return { line, name, kind: "exact", to: hit.id, why: `imported from ${bind.file}${hit.via ? "; " + hit.via : ""}` };
        if (/^[A-Z]/.test(bind.name)) return null; // a class (exception, dataclass, ...) without its own __init__: constructing it runs no repo code
        return { line, name, kind: "unknown", why: `imported from ${bind.file}, but no function or class of that name is defined there` };
      }
      if (bind?.kind === "external") return { line, name, kind: "external", ext: inp.ensureExternal(bind.name, inp.stdlib.has(bind.name) ? "stdlib" : "thirdparty"), why: `call into ${bind.name}` };
      if (bind?.kind === "module") return null; // calling a module object: not meaningful
      if (classesOf(file).some((c) => c.name === root)) return null; // class without __init__: nothing to follow
      return anyFnNamed.has(root) ? { line, name, kind: "unknown", why: `a function named ${root} exists, but it is not imported or defined in this scope` } : null;
    }
    const last = parts[parts.length - 1];
    if ((root === "self" || root === "cls") && parts.length === 2 && encl) {
      const m = fnOf(file, `${encl.qualname}.${last}`);
      if (m) return { line, name, kind: "inferred", to: m, why: `${root}.${last}() resolved in class ${encl.name}; a subclass may override it` };
    }
    const bind = b.get(root);
    if (bind?.kind === "external") return { line, name, kind: "external", ext: inp.ensureExternal(bind.name, inp.stdlib.has(bind.name) ? "stdlib" : "thirdparty"), why: `call into ${bind.name}` };
    if (bind?.kind === "module") {
      // walk a.b.c.fn: consume submodules while they exist, the rest names a function (or Class.method)
      let cur = bind.file, dotted = bind.dotted, i = 1;
      while (i < parts.length - 1) {
        const nxt = inp.idx.has(`${dotted}.${parts[i]}`);
        if (!nxt) break;
        cur = nxt; dotted += `.${parts[i]}`; i++;
      }
      const rest = parts.slice(i).join(".");
      const hit = findSymbol(cur, rest) ?? (fnOf(cur, rest) ? { id: fnOf(cur, rest)! } : null);
      if (hit) return { line, name, kind: "exact", to: hit.id, why: `module ${dotted} (${cur})${hit.via ? "; " + hit.via : ""}` };
      return { line, name, kind: "unknown", why: `module ${dotted} is in the repo, but ${rest} is not defined in ${cur}` };
    }
    if (bind?.kind === "symbol" && parts.length === 2) { // ImportedClass.method()
      const m = fnOf(bind.file, `${bind.name}.${last}`);
      if (m) return { line, name, kind: "exact", to: m, why: `${bind.name}.${last} in ${bind.file}` };
    }
    if (parts.length === 2 && classesOf(file).some((c) => c.name === root)) {
      const m = fnOf(file, `${root}.${last}`);
      if (m) return { line, name, kind: "exact", to: m, why: `${root}.${last} in ${file}` };
    }
    // receiver of unknown type: obj.method()
    if (last.startsWith("__") || COMMON_METHODS.has(last)) return null;
    const cands = methodsByName.get(last) ?? [];
    if (cands.length === 1) return { line, name, kind: "inferred", to: cands[0], why: `receiver type unknown; ${last} is the only method of that name in the repo` };
    if (cands.length > 1) return { line, name, kind: "unknown", why: `receiver type unknown; ${cands.length} methods are named ${last}` };
    return null; // library / builtin method: not part of this repo's graph
  };

  let fnCount = 0;
  for (const f of inp.files) {
    if (f.role !== "product") continue;
    const scopes: { key: string; qual: string; list: { line: number; name: string; dyn: boolean }[] }[] = [];
    for (const fn of f.py.functions) { const id = fnOf(f.rel, fn.qualname); if (id && fn.calls?.length) scopes.push({ key: id, qual: fn.qualname, list: fn.calls }); fnCount++; }
    if (f.py.moduleCalls?.length) scopes.push({ key: `${f.rel}#${MODULE_SCOPE}`, qual: "", list: f.py.moduleCalls });
    for (const sc of scopes) {
      const out: CallSite[] = [];
      for (const c of sc.list) {
        const r = resolveOne(f.rel, sc.qual, c.name, c.dyn, c.line);
        if (r) out.push(r);
      }
      if (!out.length) continue;
      if (total + out.length > MAX_CALLS_TOTAL) { truncated = true; continue; }
      total += out.length;
      calls[sc.key] = out;
    }
  }

  // ---- entry points ---------------------------------------------------------------------------
  const entries: Entry[] = [];
  const seen = new Set<string>();
  const add = (e: Entry) => { if (!seen.has(e.id)) { seen.add(e.id); entries.push(e); } };
  const fnAfter = (file: string, line: number, within = 8) => byFile.get(file)?.py.functions.filter((fn) => fn.line >= line && fn.line - line <= within).sort((a, z) => a.line - z.line)[0];
  const fnAt = (file: string, line: number) => byFile.get(file)?.py.functions.filter((fn) => fn.line <= line && line <= fn.endLine).sort((a, z) => z.line - a.line)[0];
  for (const e of inp.endpoints) {
    if (e.dir !== "in" || !byFile.has(e.file)) continue;
    if (e.kind === "http" || e.kind === "cron" || e.kind === "ws") {
      const deco = /decorator|task/.test(e.via) || e.kind === "cron";
      const fn = deco ? fnAfter(e.file, e.line) : null;
      const id = fn ? fnOf(e.file, fn.qualname) ?? null : null;
      if (id) add({ id: `${e.kind}:${e.method} ${e.path}@${e.file}:${e.line}`, kind: e.kind === "cron" ? "cron" : "http", label: `${e.method} ${e.path}`, file: e.file, line: e.line, start: id, confidence: "detected", why: `${e.via} on ${fn!.name}` });
      else if (e.kind === "http") add({ id: `${e.kind}:${e.method} ${e.path}@${e.file}:${e.line}`, kind: "http", label: `${e.method} ${e.path}`, file: e.file, line: e.line, start: null, confidence: "detected", why: `${e.via}: the handler is chosen at runtime, so the trace cannot start from it` });
    } else if (e.kind === "cli" && e.method === "main") {
      const guard = e.via === "__main__ guard";
      const start = `${e.file}#${MODULE_SCOPE}`;
      if (calls[start]) add({ id: `main:${e.file}:${e.line}`, kind: "main", label: e.path, file: e.file, line: e.line, start, fromLine: guard ? e.line : undefined, confidence: "detected", why: guard ? "`if __name__ == \"__main__\"` block" : "__main__.py runs on `python -m`" });
    }
  }
  // handler conventions (inferred from names/decorators; labelled so)
  const HTTP_DO = /^do_(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)$/;
  const HANDLER_NAME = /^(handle|on)_(message|text|update|command|callback|event|webhook|request)\w*$/;
  const HANDLER_DECO = /(^|\.)(message_handler|callback_query_handler|command|message|event|on_event|listener|route)$/;
  for (const f of inp.files) {
    if (f.role !== "product") continue;
    for (const fn of f.py.functions) {
      const id = fnOf(f.rel, fn.qualname);
      if (!id) continue;
      const m = HTTP_DO.exec(fn.name);
      if (m && fn.kind === "method") add({ id: `h:${id}`, kind: "http", label: `${m[1]} (http.server handler)`, file: f.rel, line: fn.line, start: id, confidence: "inferred", why: "method named do_" + m[1] + " (BaseHTTPRequestHandler convention)" });
      else if (HANDLER_NAME.test(fn.name)) add({ id: `h:${id}`, kind: "handler", label: fn.qualname, file: f.rel, line: fn.line, start: id, confidence: "inferred", why: "name follows the message/event handler convention" });
      else if (fn.decos?.some((d) => HANDLER_DECO.test(d)) && !inp.endpoints.some((e) => e.file === f.rel && e.line < fn.line && fn.line - e.line <= 8)) add({ id: `h:${id}`, kind: "handler", label: fn.qualname, file: f.rel, line: fn.line, start: id, confidence: "inferred", why: `decorated with @${fn.decos.find((d) => HANDLER_DECO.test(d))}` });
    }
  }
  entries.sort((a, z) => (a.kind === z.kind ? (a.file + a.line < z.file + z.line ? -1 : 1) : a.kind < z.kind ? -1 : 1));
  return { calls, entries: entries.slice(0, 300), fnCount, callCount: total, ...(truncated ? { truncated } : {}) };
}
