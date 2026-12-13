import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Create a throwaway repo directory from a {relPath: content} map. Caller removes it. */
export function makeRepo(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cc-fixture-"));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return root;
}
export const rm = (d: string) => fs.rmSync(d, { recursive: true, force: true });

import { execFileSync } from "node:child_process";
/** Run git in a fixture repo with a fixed identity and date (ISO). Never touches global config. */
export function git(root: string, args: string[], opts: { author?: string; date?: string } = {}) {
  const env = { PATH: process.env.PATH ?? "", HOME: root, GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: opts.author ?? "alice", GIT_AUTHOR_EMAIL: `${opts.author ?? "alice"}@x.test`, GIT_COMMITTER_NAME: opts.author ?? "alice", GIT_COMMITTER_EMAIL: `${opts.author ?? "alice"}@x.test`,
    GIT_AUTHOR_DATE: opts.date ?? "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: opts.date ?? "2026-01-01T00:00:00Z" };
  return execFileSync("git", ["-C", root, ...args], { env }).toString();
}
export function initGit(root: string) { git(root, ["init", "-q"]); }
export function commitAll(root: string, msg: string, author = "alice", date = "2026-01-01T00:00:00Z") {
  git(root, ["add", "-A"], { author, date }); git(root, ["commit", "-q", "-m", msg], { author, date });
}
