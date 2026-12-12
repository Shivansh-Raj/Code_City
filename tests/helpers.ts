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
