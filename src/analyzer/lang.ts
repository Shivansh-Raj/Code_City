/** Language detection and the approximate (regex) fallback analyzer for non-Python code. */

export const CODE_LANGS: Record<string, string> = {
  py: "python", ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  swift: "swift", sql: "sql", sh: "shell", bash: "shell", go: "go", rs: "rust", java: "java", kt: "kotlin",
  c: "c", h: "c", cpp: "cpp", cc: "cpp", hpp: "cpp", rb: "ruby", php: "php", cs: "csharp",
  css: "css", html: "html",
};

export function langOf(file: string): string | null {
  const m = /\.([A-Za-z0-9]+)$/.exec(file);
  return m ? CODE_LANGS[m[1].toLowerCase()] ?? null : null;
}

const LINE_COMMENT: Record<string, string> = {
  typescript: "//", javascript: "//", swift: "//", go: "//", rust: "//", java: "//", kotlin: "//",
  c: "//", cpp: "//", csharp: "//", php: "//", sql: "--", shell: "#", ruby: "#", python: "#",
};

const IMPORT_RE: Record<string, RegExp> = {
  typescript: /(?:import\s[^'"]*?from\s*|import\s*|require\()\s*['"]([^'"]+)['"]/g,
  javascript: /(?:import\s[^'"]*?from\s*|import\s*|require\()\s*['"]([^'"]+)['"]/g,
  swift: /^\s*import\s+([A-Za-z0-9_.]+)/gm,
  go: /^\s*import\s+"([^"]+)"/gm,
};

const BRANCH_RE = /\b(if|for|while|case|catch|guard|elif|else if)\b|&&|\|\||\?\s/g;

export interface ApproxResult {
  loc: number; sloc: number; markers: { line: number; text: string }[]; complexity: number; imports: { module: string; line: number; bind?: { alias: string; name: string; kind: "named" | "default" | "ns" }[] }[];
}

/** Regex-only fallback. Complexity here is a rough branch-keyword count, so callers must mark results `approximate`. */
export function analyzeApprox(text: string, lang: string): ApproxResult {
  const lines = text.split(/\r?\n/);
  const cm = LINE_COMMENT[lang];
  let sloc = 0;
  const markers: { line: number; text: string }[] = [];
  lines.forEach((l, i) => {
    const t = l.trim();
    if (t && !(cm && t.startsWith(cm))) sloc++;
    if (/\b(TODO|FIXME|HACK|XXX)\b/.test(l) && (!cm || l.includes(cm))) markers.push({ line: i + 1, text: t.slice(0, 120) });
  });
  const imports: { module: string; line: number }[] = [];
  const re = IMPORT_RE[lang];
  if (re) {
    const r = new RegExp(re.source, re.flags);
    let m: RegExpExecArray | null;
    while ((m = r.exec(text))) imports.push({ module: m[1], line: text.slice(0, m.index).split("\n").length });
  }
  const complexity = 1 + (text.match(BRANCH_RE)?.length ?? 0);
  return { loc: lines.length, sloc, markers, complexity, imports };
}
