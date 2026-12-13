import fs from "node:fs";
import path from "node:path";

/** Environment-variable / config-key inventory. Names and file:line only: values are never read into the result. */
export interface EnvVar {
  name: string;
  reads: { file: string; line: number }[];
  declared: { file: string; line: number }[]; // .env.example-style files, compose `environment:`, Dockerfile ENV/ARG
  status: "ok" | "read-not-declared" | "declared-not-read";
}

const READ_RES: RegExp[] = [
  /os\.environ\s*\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]/g,
  /os\.environ\.get\(\s*["']([A-Z][A-Z0-9_]*)["']/g,
  /os\.getenv\(\s*["']([A-Z][A-Z0-9_]*)["']/g,
  /process\.env\.([A-Z][A-Z0-9_]*)/g,
  /process\.env\[\s*["'`]([A-Z][A-Z0-9_]*)["'`]\s*\]/g,
  /import\.meta\.env\.([A-Z][A-Z0-9_]*)/g,
  /os\.(?:Getenv|LookupEnv)\(\s*"([A-Z][A-Z0-9_]*)"/g,
  /env::var(?:_os)?\(\s*"([A-Z][A-Z0-9_]*)"/g,
  /System\.getenv\(\s*"([A-Z][A-Z0-9_]*)"/g,
  /(?:ENV|ENV\.fetch)\s*[\[(]\s*["']([A-Z][A-Z0-9_]*)["']/g,
  /getenv\(\s*["']([A-Z][A-Z0-9_]*)["']\s*\)/g,
];
const CODE_EXT = /\.(py|js|jsx|ts|tsx|mjs|cjs|go|rs|java|rb|php|c|cc|cpp|cs)$/;
const isEnvFile = (f: string) => /(^|\/)\.env\.(example|sample|template|dist)$|(^|\/)env\.(example|sample)$/i.test(f);
const isCompose = (f: string) => /(^|\/)(docker-)?compose[\w.-]*\.ya?ml$/i.test(f);
const isDocker = (f: string) => /(^|\/)Dockerfile[\w.-]*$/.test(f);
const NOISE = new Set(["PATH", "HOME", "PWD", "USER", "SHELL", "TERM", "LANG", "TMPDIR", "NODE_ENV", "CI"]);

export function scanEnv(root: string, files: string[]): EnvVar[] {
  const map = new Map<string, EnvVar>();
  const get = (n: string) => map.get(n) ?? (map.set(n, { name: n, reads: [], declared: [], status: "ok" }), map.get(n)!);
  const add = (list: { file: string; line: number }[], file: string, line: number) => { if (!list.some((x) => x.file === file && x.line === line)) list.push({ file, line }); };
  for (const f of files) {
    const code = CODE_EXT.test(f), env = isEnvFile(f), comp = isCompose(f), dock = isDocker(f);
    if (!code && !env && !comp && !dock) continue;
    let text: string;
    try { const abs = path.join(root, f); if (fs.statSync(abs).size > 600_000) continue; text = fs.readFileSync(abs, "utf8"); } catch { continue; }
    if (code && !/environ|getenv|Getenv|LookupEnv|process\.env|import\.meta\.env|env::var|System\.getenv|\bENV\b/.test(text)) continue; // cheap pre-check: most files never touch the environment
    const lines = text.split(/\r?\n/);
    if (code) {
      lines.forEach((l, i) => { if (l.length > 2000) return; for (const re of READ_RES) { re.lastIndex = 0; for (const m of l.matchAll(re)) if (!NOISE.has(m[1])) add(get(m[1]).reads, f, i + 1); } });
    } else if (env) {
      lines.forEach((l, i) => { const m = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/.exec(l); if (m) add(get(m[1]).declared, f, i + 1); });
    } else if (dock) {
      lines.forEach((l, i) => { const m = /^\s*(?:ENV|ARG)\s+([A-Z][A-Z0-9_]*)/.exec(l); if (m && !NOISE.has(m[1])) add(get(m[1]).declared, f, i + 1); });
    } else {
      let inEnv = false, envIndent = -1;
      lines.forEach((l, i) => {
        if (!l.trim() || l.trim().startsWith("#")) return;
        const ind = l.length - l.trimStart().length, t = l.trim();
        if (/^environment:\s*$/.test(t)) { inEnv = true; envIndent = ind; return; }
        if (inEnv && ind <= envIndent) inEnv = false;
        if (!inEnv) return;
        const m = /^(?:-\s*)?([A-Z][A-Z0-9_]*)\s*[:=]?/.exec(t); if (m) add(get(m[1]).declared, f, i + 1);
      });
    }
  }
  const out = [...map.values()].filter((v) => v.reads.length || v.declared.length);
  for (const v of out) v.status = v.reads.length && !v.declared.length ? "read-not-declared" : !v.reads.length ? "declared-not-read" : "ok";
  for (const v of out) { v.reads = v.reads.slice(0, 12); v.declared = v.declared.slice(0, 6); }
  return out.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 1500);
}
