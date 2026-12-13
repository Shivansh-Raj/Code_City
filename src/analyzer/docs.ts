import fs from "node:fs";
import path from "node:path";

/**
 * Docs-to-code links: markdown/rst files that mention repo files by path (backticks, links, bare paths).
 * A reference that looks like a repo path (has a directory part and a known extension) but matches no file is reported as broken.
 * Bare basenames only link when exactly one file has that name; ambiguous or unknown bare names are ignored (no guessing).
 */
export interface DocLink { doc: string; target: string; line: number }
export interface DocBroken { doc: string; ref: string; line: number }
export interface DocsReport { links: DocLink[]; broken: DocBroken[]; docs: number }

const DOC_RE = /\.(md|markdown|rst)$/i; // .txt is mostly tool output, not documentation
const EXT = "py|js|jsx|ts|tsx|mjs|go|rs|java|rb|php|c|cc|cpp|h|cs|sh|sql|json|ya?ml|toml|md|proto|graphql";
const PATHISH = new RegExp(`(?<![\\w@./:-])((?:\\.{0,2}/)?(?:[\\w.-]+/)+[\\w.-]+\\.(?:${EXT}))(?::\\d+)?(?![\\w/])`, "g");
const BASENAME = new RegExp(`\`([\\w.-]+\\.(?:${EXT}))\``, "g");

export function scanDocs(root: string, files: string[]): DocsReport | undefined {
  const docs = files.filter((f) => DOC_RE.test(f));
  if (!docs.length) return undefined;
  const all = new Set(files);
  const bySuffix = (ref: string) => { const m = files.filter((f) => f.endsWith("/" + ref)); return m.length === 1 ? m[0] : null; }; // docs often write paths relative to a source root
  const byBase = new Map<string, string[]>();
  for (const f of files) { const b = f.split("/").pop()!; (byBase.get(b) ?? byBase.set(b, []).get(b)!).push(f); }
  const links: DocLink[] = [], broken: DocBroken[] = [];
  const seen = new Set<string>();
  for (const d of docs) {
    let text: string;
    try { const abs = path.join(root, d); if (fs.statSync(abs).size > 400_000) continue; text = fs.readFileSync(abs, "utf8"); } catch { continue; }
    const dir = d.includes("/") ? d.slice(0, d.lastIndexOf("/")) : "";
    let fence = false;
    text.split(/\r?\n/).forEach((l, i) => {
      if (/^\s*```/.test(l)) { fence = !fence; return; }
      if (fence && !/^\s*(cat|vim|nano|open|python3?|node|less|code)\s/.test(l) && !/\.(py|ts|js|go)\b/.test(l)) return;
      const hit = (ref: string, via: "path" | "base") => {
        const clean = ref.replace(/^\.\//, "");
        const cands = via === "base" ? (byBase.get(clean) ?? []) : [clean, path.posix.normalize(dir ? `${dir}/${ref}` : clean)];
        const target = via === "base" ? (cands.length === 1 ? cands[0] : null) : cands.find((c) => all.has(c)) ?? bySuffix(clean);
        const key = `${d}|${via === "base" ? clean : ref}|${i}`; if (seen.has(key)) return; seen.add(key);
        if (target && target !== d) links.push({ doc: d, target, line: i + 1 });
        else if (!target && via === "path" && !/^(https?:|\/)/.test(ref) && !ref.startsWith("../") && !/node_modules|site-packages|\bexample|\.\.\./.test(ref) && clean.includes("/")) broken.push({ doc: d, ref, line: i + 1 });
      };
      for (const m of l.matchAll(PATHISH)) hit(m[1], "path");
      for (const m of l.matchAll(BASENAME)) hit(m[1], "base");
    });
  }
  return { links: links.slice(0, 3000), broken: broken.slice(0, 500), docs: docs.length };
}
