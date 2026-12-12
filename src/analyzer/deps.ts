import fs from "node:fs";
import path from "node:path";

/**
 * Dependency manifests -> declared packages, cross-checked with the imports the analyzer actually saw.
 * Text-only parsing; nothing is installed or executed. Usage matching exists only for ecosystems whose imports
 * we extract (Python, JS/TS); others report `usage: "unknown"` instead of guessing.
 */
export type Ecosystem = "python" | "node" | "go" | "rust";
export interface DeclaredDep {
  name: string; ecosystem: Ecosystem; spec: string; version: string | null; scope: "runtime" | "dev" | "optional";
  direct: boolean; manifest: string; line: number; license?: string;
  usage: "seen" | "not-seen" | "unknown"; usedBy: string[]; // usedBy: repo files with an import of it (capped)
}
export interface UndeclaredDep { name: string; ecosystem: Ecosystem; files: string[]; zones: string[] }
export interface DepsReport {
  manifests: { path: string; ecosystem: Ecosystem; kind: "manifest" | "lock" }[];
  declared: DeclaredDep[]; undeclared: UndeclaredDep[]; notes: string[];
}
/** third-party import name -> files that import it (and the zone of each) */
export type ExternalUse = Map<string, { files: string[] }>;

const norm = (s: string) => s.toLowerCase().replace(/[-_.]+/g, "-");
/** PyPI distribution name -> top-level import names, where they differ */
const PY_ALIASES: Record<string, string[]> = {
  pillow: ["PIL"], "python-docx": ["docx"], "python-pptx": ["pptx"], pyyaml: ["yaml"], beautifulsoup4: ["bs4"], "scikit-learn": ["sklearn"],
  "opencv-python": ["cv2"], "opencv-python-headless": ["cv2"], "python-dateutil": ["dateutil"], protobuf: ["google"], "pyjwt": ["jwt"], attrs: ["attr", "attrs"],
  "python-dotenv": ["dotenv"], pycryptodome: ["Crypto"], "msgpack-python": ["msgpack"], "google-api-python-client": ["googleapiclient"],
  "google-auth-oauthlib": ["google_auth_oauthlib"], "google-auth": ["google"], "pytest-asyncio": ["pytest_asyncio"], "typing-extensions": ["typing_extensions"],
  "sqlite-vec": ["sqlite_vec"], apsw: ["apsw"], pyserial: ["serial"], "ruamel-yaml": ["ruamel"], "psycopg2-binary": ["psycopg2"], "mysqlclient": ["MySQLdb"],
};
const NODE_BUILTINS = new Set("assert async_hooks buffer child_process cluster console constants crypto dgram dns domain events fs http http2 https inspector module net os path perf_hooks process punycode querystring readline repl stream string_decoder sys timers tls trace_events tty url util v8 vm wasi worker_threads zlib".split(" "));

const read = (root: string, rel: string): string | null => { try { const f = path.join(root, rel); return fs.statSync(f).size > 4_000_000 ? null : fs.readFileSync(f, "utf8"); } catch { return null; } };

function pyReq(line: string): { name: string; spec: string; version: string | null } | null {
  const l = line.split(" #")[0].split(";")[0].trim();
  if (!l || l.startsWith("#") || l.startsWith("-") || /^(https?:|git\+|\.|\/)/.test(l)) return null;
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(\[[^\]]*\])?\s*(.*)$/.exec(l);
  if (!m) return null;
  const spec = m[3].replace(/\\$/, "").trim();
  const pin = /^==\s*([^\s,]+)/.exec(spec);
  return { name: m[1], spec, version: pin ? pin[1] : null };
}

/** minimal TOML reader for the pieces we need: section headers + `key = value` / multi-line string arrays */
function tomlSections(text: string): { sec: string; key: string; val: string; line: number }[] {
  const out: { sec: string; key: string; val: string; line: number }[] = [];
  let sec = "";
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    const h = /^\[+\s*([^\]]+?)\s*\]+$/.exec(t);
    if (h) { sec = h[1]; continue; }
    const kv = /^("?[\w.-]+"?)\s*=\s*(.*)$/.exec(t);
    if (!kv) continue;
    let val = kv[2];
    if (val.startsWith("[") && !val.includes("]")) { let j = i + 1; while (j < lines.length) { val += " " + lines[j].trim(); if (lines[j].includes("]")) break; j++; } }
    out.push({ sec, key: kv[1].replace(/"/g, ""), val, line: i + 1 });
  }
  return out;
}
const strings = (v: string): string[] => [...v.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]);

export function analyzeDeps(root: string, files: string[], uses: { python: ExternalUse; node: ExternalUse }, zoneOf: (rel: string) => string, firstPartyPy: Set<string>): DepsReport {
  const rep: DepsReport = { manifests: [], declared: [], undeclared: [], notes: [] };
  const add = (d: Omit<DeclaredDep, "usage" | "usedBy" | "direct"> & { direct?: boolean }) => rep.declared.push({ direct: true, usage: "unknown", usedBy: [], ...d });

  // ---- Python -----------------------------------------------------------------------------
  const pyDirect = files.filter((f) => /(^|\/)requirements[^/]*\.(txt|in)$/.test(f) || /(^|\/)requirements\/[^/]+\.(txt|in)$/.test(f));
  const isLock = (f: string) => /lock/i.test(path.basename(f)) || (f.endsWith(".txt") && /--hash=|^\w[\w.-]*==/m.test(read(root, f) ?? "") && pyDirect.some((o) => o !== f && o.endsWith(".in")));
  const lockFiles = pyDirect.filter(isLock), manifests = pyDirect.filter((f) => !isLock(f));
  const direct = new Set<string>();
  for (const f of manifests) {
    const text = read(root, f); if (text === null) continue;
    rep.manifests.push({ path: f, ecosystem: "python", kind: "manifest" });
    const dev = /dev|test/i.test(f);
    text.split(/\r?\n/).forEach((l, i) => { const r = pyReq(l); if (r) { direct.add(norm(r.name)); add({ ...r, ecosystem: "python", scope: dev ? "dev" : "runtime", manifest: f, line: i + 1 }); } });
  }
  const lockVersion = new Map<string, string>(), lockLine = new Map<string, { f: string; line: number }>();
  for (const f of lockFiles) {
    const text = read(root, f); if (text === null) continue;
    rep.manifests.push({ path: f, ecosystem: "python", kind: "lock" });
    text.split(/\r?\n/).forEach((l, i) => { const r = pyReq(l); if (r && r.version && /^\S/.test(l)) { lockVersion.set(norm(r.name), r.version); lockLine.set(norm(r.name), { f, line: i + 1 }); } });
  }
  const pyp = files.filter((f) => path.basename(f) === "pyproject.toml");
  for (const f of pyp) {
    const text = read(root, f); if (text === null) continue;
    rep.manifests.push({ path: f, ecosystem: "python", kind: "manifest" });
    for (const { sec, key, val, line } of tomlSections(text)) {
      let scope: DeclaredDep["scope"] | null = null;
      if (sec === "project" && key === "dependencies") scope = "runtime";
      else if (sec === "project.optional-dependencies" || sec === "dependency-groups") scope = /dev|test/i.test(key) ? "dev" : "optional";
      if (scope) { for (const s of strings(val)) { const r = pyReq(s); if (r) { direct.add(norm(r.name)); add({ ...r, ecosystem: "python", scope, manifest: f, line }); } } continue; }
      if (/^tool\.poetry\.(dependencies|dev-dependencies|group\.[\w-]+\.dependencies)$/.test(sec) && key !== "python") {
        const dev = /dev/.test(sec); const v = /^"([^"]*)"$/.exec(val.trim())?.[1] ?? (/version\s*=\s*"([^"]*)"/.exec(val)?.[1] ?? "*");
        direct.add(norm(key)); add({ name: key, ecosystem: "python", spec: v, version: /^\d[\w.]*$/.test(v) ? v : null, scope: dev ? "dev" : "runtime", manifest: f, line });
      }
    }
  }
  const pyDeclared = rep.declared.filter((d) => d.ecosystem === "python");
  // transitive entries known only from a lock file
  for (const [n, v] of lockVersion) if (!direct.has(n)) add({ name: n, ecosystem: "python", spec: `==${v}`, version: v, scope: "runtime", direct: false, manifest: lockLine.get(n)!.f, line: lockLine.get(n)!.line });
  for (const d of pyDeclared) { const v = lockVersion.get(norm(d.name)); if (v && !d.version) d.version = v; }
  const pyKnown = new Set<string>(); // import names explained by a declaration
  const declaredDirectPy = rep.declared.filter((d) => d.ecosystem === "python" && d.direct);
  const hasPyUsage = uses.python.size > 0 || files.some((f) => f.endsWith(".py"));
  for (const d of rep.declared.filter((x) => x.ecosystem === "python")) {
    const cands = new Set([...(PY_ALIASES[norm(d.name)] ?? []), d.name.replace(/[-.]/g, "_"), d.name.replace(/^python-/, "").replace(/[-.]/g, "_"), d.name.split("-")[0]].map((s) => s.toLowerCase()));
    const hit = [...uses.python].filter(([n]) => cands.has(n.toLowerCase()));
    hit.forEach(([n]) => pyKnown.add(n.toLowerCase()));
    d.usage = hasPyUsage ? (hit.length ? "seen" : "not-seen") : "unknown";
    d.usedBy = [...new Set(hit.flatMap(([, u]) => u.files))].slice(0, 50);
  }
  if (declaredDirectPy.length) {
    for (const [name, u] of uses.python) {
      if (pyKnown.has(name.toLowerCase()) || firstPartyPy.has(name)) continue;
      // transitive-only packages (in the lock) count as declared for "undeclared" purposes only if direct; otherwise still flag
      rep.undeclared.push({ name, ecosystem: "python", files: u.files.slice(0, 20), zones: [...new Set(u.files.map(zoneOf))] });
    }
  }

  // ---- Node --------------------------------------------------------------------------------
  const pkgs = files.filter((f) => path.basename(f) === "package.json" && !f.includes("node_modules/"));
  const nodeDeclared = new Set<string>();
  for (const f of pkgs) {
    const text = read(root, f); if (text === null) continue;
    let j: any; try { j = JSON.parse(text); } catch { rep.notes.push(`${f}: invalid JSON`); continue; }
    rep.manifests.push({ path: f, ecosystem: "node", kind: "manifest" });
    const lines = text.split(/\r?\n/);
    for (const [key, scope] of [["dependencies", "runtime"], ["devDependencies", "dev"], ["optionalDependencies", "optional"], ["peerDependencies", "optional"]] as const)
      for (const [name, spec] of Object.entries<string>(j[key] ?? {})) {
        nodeDeclared.add(name);
        add({ name, ecosystem: "node", spec: String(spec), version: /^\d/.test(String(spec)) ? String(spec) : null, scope, manifest: f, line: Math.max(1, lines.findIndex((l) => l.includes(`"${name}"`)) + 1) });
      }
  }
  const lockNode = files.filter((f) => path.basename(f) === "package-lock.json");
  for (const f of lockNode) {
    const text = read(root, f); if (text === null) continue;
    let j: any; try { j = JSON.parse(text); } catch { continue; }
    rep.manifests.push({ path: f, ecosystem: "node", kind: "lock" });
    for (const [k, v] of Object.entries<any>(j.packages ?? {})) {
      const m = /node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(k); if (!m) continue;
      const hit = rep.declared.find((d) => d.ecosystem === "node" && d.name === m[1]);
      if (hit) { hit.version = v.version ?? hit.version; if (v.license) hit.license = String(v.license); }
      else if (!k.slice(0, k.lastIndexOf("node_modules/")).includes("node_modules/") && rep.declared.length < 5000) add({ name: m[1], ecosystem: "node", spec: v.version ?? "", version: v.version ?? null, scope: v.dev ? "dev" : "runtime", direct: false, manifest: f, line: 1, license: v.license ? String(v.license) : undefined });
    }
  }
  for (const d of rep.declared.filter((x) => x.ecosystem === "node")) {
    const u = uses.node.get(d.name);
    const typesFor = d.name.startsWith("@types/");
    d.usage = typesFor ? "unknown" : u ? "seen" : "not-seen"; d.usedBy = u?.files.slice(0, 50) ?? [];
    if (d.usage === "not-seen" && /eslint|prettier|typescript|jest|vitest|webpack|vite|babel|mocha|husky|lint/.test(d.name)) d.usage = "unknown"; // tooling is run, not imported
  }
  if (pkgs.length) for (const [name, u] of uses.node) {
    if (nodeDeclared.has(name) || NODE_BUILTINS.has(name.replace(/^node:/, ""))) continue;
    rep.undeclared.push({ name, ecosystem: "node", files: u.files.slice(0, 20), zones: [...new Set(u.files.map(zoneOf))] });
  }

  // ---- Go / Rust: declared only (no import extraction for these yet) ------------------------------
  for (const f of files.filter((x) => path.basename(x) === "go.mod")) {
    const text = read(root, f); if (text === null) continue;
    rep.manifests.push({ path: f, ecosystem: "go", kind: "manifest" });
    let inBlock = false;
    text.split(/\r?\n/).forEach((l, i) => {
      const t = l.trim();
      if (/^require\s*\($/.test(t)) { inBlock = true; return; }
      if (inBlock && t === ")") { inBlock = false; return; }
      const m = inBlock ? /^(\S+)\s+(v\S+)(.*)$/.exec(t) : /^require\s+(\S+)\s+(v\S+)(.*)$/.exec(t);
      if (m) add({ name: m[1], ecosystem: "go", spec: m[2], version: m[2], scope: "runtime", direct: !/\/\/\s*indirect/.test(m[3]), manifest: f, line: i + 1 });
    });
  }
  for (const f of files.filter((x) => path.basename(x) === "Cargo.toml")) {
    const text = read(root, f); if (text === null) continue;
    rep.manifests.push({ path: f, ecosystem: "rust", kind: "manifest" });
    for (const { sec, key, val, line } of tomlSections(text)) {
      const m = /^(?:target\.[^.]+\.)?(dependencies|dev-dependencies|build-dependencies)$/.exec(sec);
      if (!m) continue;
      const v = /^"([^"]*)"$/.exec(val.trim())?.[1] ?? /version\s*=\s*"([^"]*)"/.exec(val)?.[1] ?? "";
      add({ name: key, ecosystem: "rust", spec: v, version: /^\d[\w.]*$/.test(v) ? v : null, scope: m[1] === "dependencies" ? "runtime" : "dev", manifest: f, line });
    }
  }
  if (rep.declared.some((d) => d.usage === "unknown" && (d.ecosystem === "go" || d.ecosystem === "rust"))) rep.notes.push("Go/Rust: dependencies are listed from manifests; usage is not analyzed yet (shown as unknown)");
  rep.declared.sort((a, b) => a.ecosystem.localeCompare(b.ecosystem) || Number(b.direct) - Number(a.direct) || a.name.localeCompare(b.name));
  rep.undeclared.sort((a, b) => b.files.length - a.files.length || a.name.localeCompare(b.name));
  return rep;
}
