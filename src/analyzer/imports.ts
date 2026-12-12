import path from "node:path";

/** Import resolution for the tree-sitter languages: maps an import string to repo files (internal) or to an external package. */
export interface ImportCtx {
  files: Set<string>;
  goModules: { dir: string; module: string }[]; // go.mod locations (dir relative to repo root, "" for root)
  suffix: Map<string, string>; // every path suffix ("a/b/C.java", "b/C.java", "C.java") -> file (first wins, sorted)
  byDir: Map<string, string[]>;
}
export type Resolved = { files: string[] } | { external: string; cat: "stdlib" | "thirdparty" } | null;

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
export function buildImportCtx(files: string[], goMods: { dir: string; module: string }[]): ImportCtx {
  const suffix = new Map<string, string>(), byDir = new Map<string, string[]>();
  for (const f of [...files].sort()) {
    const parts = f.split("/");
    for (let i = 0; i < parts.length; i++) { const k = parts.slice(i).join("/"); if (!suffix.has(k)) suffix.set(k, f); }
    const d = dirOf(f); (byDir.get(d) ?? byDir.set(d, []).get(d)!).push(f);
  }
  return { files: new Set(files), goModules: goMods.sort((a, b) => b.dir.length - a.dir.length), suffix, byDir };
}

const NODE_BUILTINS = new Set("assert async_hooks buffer child_process cluster console constants crypto dgram dns domain events fs http http2 https inspector module net os path perf_hooks process punycode querystring readline repl stream string_decoder sys timers tls trace_events tty url util v8 vm wasi worker_threads zlib".split(" "));
const STDLIB_C = /^(?:stdio|stdlib|string|math|time|errno|assert|ctype|limits|signal|stdint|stdbool|stddef|stdarg|float|locale|setjmp|unistd|fcntl|pthread|sys\/.*|iostream|vector|map|set|unordered_map|unordered_set|memory|algorithm|functional|string_view|optional|variant|thread|mutex|atomic|chrono|fstream|sstream|cstdio|cstdlib|cstring|cmath|cstdint|array|deque|list|queue|stack|tuple|utility|iomanip|numeric|bitset|exception|stdexcept|regex|random|filesystem)$/;

const tryFiles = (ctx: ImportCtx, cands: string[]): string[] | null => { for (const c of cands) { const hit = ctx.files.has(c) ? c : ctx.suffix.get(c); if (hit) return [hit]; } return null; };
const relJoin = (from: string, mod: string) => path.posix.normalize(path.posix.join(dirOf(from) || ".", mod));

export function resolveImport(lang: string, from: string, mod: string, ctx: ImportCtx): Resolved {
  switch (lang) {
    case "go": {
      const gm = ctx.goModules.find((g) => (g.dir === "" || from.startsWith(g.dir + "/")) && (mod === g.module || mod.startsWith(g.module + "/")));
      if (gm) {
        const dir = [gm.dir, mod.slice(gm.module.length + 1)].filter(Boolean).join("/");
        const fs = (ctx.byDir.get(dir) ?? []).filter((f) => f.endsWith(".go") && !f.endsWith("_test.go")).slice(0, 8);
        return fs.length ? { files: fs } : null;
      }
      const first = mod.split("/")[0];
      if (!first.includes(".")) return { external: mod, cat: "stdlib" };
      const segs = mod.split("/");
      return { external: /^(github\.com|gitlab\.com|bitbucket\.org)$/.test(segs[0]) ? segs.slice(0, 3).join("/") : segs.slice(0, 2).join("/"), cat: "thirdparty" };
    }
    case "java": case "kotlin": {
      let dotted = mod.replace(/\.\*$/, "");
      for (let i = 0; i < 2; i++) { const hit = tryFiles(ctx, [dotted.replace(/\./g, "/") + ".java"]); if (hit) return { files: hit }; dotted = dotted.slice(0, Math.max(0, dotted.lastIndexOf("."))); if (!dotted) break; }
      if (/^(java|javax|jdk|sun|com\.sun)\./.test(mod)) return { external: mod.split(".").slice(0, 2).join("."), cat: "stdlib" };
      return { external: mod.split(".").slice(0, 2).join("."), cat: "thirdparty" };
    }
    case "rust": {
      const segs = mod.replace(/^::/, "").split("::").filter(Boolean);
      const root = segs[0];
      if (root === "std" || root === "core" || root === "alloc") return { external: root, cat: "stdlib" };
      if (root === "crate" || root === "self" || root === "super") {
        const rest = segs.slice(1).filter((s) => !/[{}*]/.test(s));
        for (let n = Math.min(rest.length, 3); n >= 1; n--) {
          const base = rest.slice(0, n).join("/");
          const hit = tryFiles(ctx, [`src/${base}.rs`, `src/${base}/mod.rs`, `${base}.rs`, `${base}/mod.rs`]);
          if (hit) return { files: hit };
        }
        return null;
      }
      return { external: root.replace(/[{}*]/g, ""), cat: "thirdparty" };
    }
    case "c": case "cpp": {
      const m = mod.replace(/^<|>$/g, "");
      if (mod.startsWith("<")) return STDLIB_C.test(m) ? { external: m, cat: "stdlib" } : { external: m.split("/")[0], cat: "thirdparty" };
      const hit = tryFiles(ctx, [relJoin(from, m), m]);
      return hit ? { files: hit } : { external: m, cat: "thirdparty" };
    }
    case "ruby": {
      if (mod.startsWith(".")) { const j = relJoin(from, mod); const hit = tryFiles(ctx, [j + ".rb", j]); return hit ? { files: hit } : null; }
      const hit = tryFiles(ctx, [`lib/${mod}.rb`, `${mod}.rb`]);
      return hit ? { files: hit } : { external: mod.split("/")[0], cat: /^(json|set|date|time|net|uri|fileutils|yaml|csv|erb|logger|optparse|open3|securerandom|digest|tempfile|stringio|pathname|forwardable|ostruct|timeout|socket|thread|monitor|benchmark)$/.test(mod.split("/")[0]) ? "stdlib" : "thirdparty" };
    }
    case "shell": { const j = relJoin(from, mod); const hit = tryFiles(ctx, [j]); return hit ? { files: hit } : null; }
    case "php": {
      const hit = tryFiles(ctx, [mod.replace(/\\/g, "/").replace(/^\//, "") + ".php"]);
      return hit ? { files: hit } : { external: mod.split("\\")[0] || mod, cat: "thirdparty" };
    }
    case "csharp": return { external: mod.split(".").slice(0, 2).join("."), cat: /^(System|Microsoft)(\.|$)/.test(mod) ? "stdlib" : "thirdparty" };
    case "javascript": case "typescript": {
      if (mod.startsWith("node:") || NODE_BUILTINS.has(mod.split("/")[0])) return { external: mod.replace(/^node:/, ""), cat: "stdlib" };
      if (/^(@|~)\//.test(mod)) { const base = mod.slice(2); const hit = tryFiles(ctx, ["ts", "tsx", "js", "jsx", "mjs"].flatMap((e) => [`src/${base}.${e}`, `src/${base}/index.${e}`, `${base}.${e}`])); if (hit) return { files: hit }; }
      const pkg = mod.startsWith("@") ? mod.split("/").slice(0, 2).join("/") : mod.split("/")[0];
      return { external: pkg, cat: "thirdparty" };
    }
    default: return null;
  }
}
