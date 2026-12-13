import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

export interface Resolved { root: string; how: "path" | "local-name" | "cloned" | "existing-clone"; note: string }

const isDir = (p: string) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const GH = /^(?:https?:\/\/github\.com\/|git@github\.com:)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/;

/**
 * Resolve what the user typed to a local directory.
 *  1. an existing path
 *  2. a bare name found in ./, ../, ~/Projects/, ~/Code/ or <home>/ (exact folder name)
 *  3. owner/name or a GitHub URL: cloned (full history, hooks disabled, then made read-only) into `cloneDir`
 * Never executes anything from the repo. Throws with a helpful message otherwise.
 */
export function resolveTarget(input: string, opts: { cwd?: string; cloneDir: string; searchDirs?: string[]; clone?: (url: string, dest: string) => void }): Resolved {
  const cwd = opts.cwd ?? process.cwd();
  const asPath = path.resolve(cwd, input);
  if (isDir(asPath)) return { root: asPath, how: "path", note: `using ${asPath}` };
  if (!/[\\/:]/.test(input)) {
    const dirs = opts.searchDirs ?? [cwd, opts.cloneDir, path.dirname(cwd), path.join(os.homedir(), "Projects"), path.join(os.homedir(), "Code"), os.homedir()];
    for (const d of dirs) { const p = path.join(d, input); if (isDir(p)) return { root: p, how: "local-name", note: `found "${input}" at ${p}` }; }
    throw new Error(`could not find a local folder named "${input}" (searched ${dirs.join(", ")}). Pass a path, or owner/name to clone from GitHub.`);
  }
  const m = GH.exec(input);
  if (!m) throw new Error(`"${input}" is neither an existing path nor a GitHub owner/name or URL`);
  const [, owner, name] = m;
  const dest = path.join(opts.cloneDir, name);
  if (isDir(dest)) return { root: dest, how: "existing-clone", note: `using existing clone ${dest}` };
  fs.mkdirSync(opts.cloneDir, { recursive: true });
  const url = `https://github.com/${owner}/${name}.git`;
  (opts.clone ?? defaultClone)(url, dest);
  return { root: dest, how: "cloned", note: `cloned ${url} -> ${dest} (read-only)` };
}

function defaultClone(url: string, dest: string) {
  // full history is needed for churn/ownership; hooks and templates are disabled so nothing from the repo can run
  execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "clone", "--no-tags", "--template=", url, dest], { stdio: "inherit" });
  execFileSync("chmod", ["-R", "a-w", dest]);
}

/** True when resolving `input` would clone from GitHub (not a local path/name, and no clone exists yet). Never clones. */
export function wouldClone(input: string, opts: { cwd?: string; cloneDir: string }): { url: string } | null {
  const cwd = opts.cwd ?? process.cwd();
  if (isDir(path.resolve(cwd, input)) || !/[\\/:]/.test(input)) return null;
  const m = GH.exec(input);
  if (!m || isDir(path.join(opts.cloneDir, m[2]))) return null;
  return { url: `https://github.com/${m[1]}/${m[2]}.git` };
}
