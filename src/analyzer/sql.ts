import fs from "node:fs";
import path from "node:path";

/** Data-flow inventory: tables defined (SQL DDL, __tablename__, db_table) and referenced (SELECT/INSERT/UPDATE/DELETE), plus migration files. Static patterns, so inferred. */
export interface TableRef { file: string; line: number; op: "read" | "write" }
export interface DataTable { name: string; defined: { file: string; line: number }[]; refs: TableRef[]; status: "defined+used" | "defined-only" | "used-only" }
export interface DataReport { tables: DataTable[]; migrations: { file: string; line: number }[] }

const CODE = /\.(py|js|jsx|ts|tsx|mjs|cjs|go|rs|java|rb|php|cs|sql)$/;
const KW = new Set(["select", "set", "values", "where", "table", "if", "not", "exists", "the", "a", "an", "this", "that", "each", "of", "to", "in", "on", "as", "it", "and", "or", "with", "your", "our", "any", "all", "one", "new", "old", "file", "files", "dir", "data", "json", "text", "stdin", "lateral", "unnest", "generate_series", "dual", "only", "temp", "temporary", "tmp", "self", "cls"]);
const NAME = "[`\"\\[]?([A-Za-z_][\\w]*(?:\\.[A-Za-z_][\\w]*)?)[`\"\\]]?";
const isMigration = (f: string) => /(^|\/)(migrations?|alembic\/versions|db\/migrate|flyway|liquibase)\//i.test(f) || /(^|\/)\d{3,}[_-][\w-]+\.sql$/.test(f) || /(^|\/)V\d+__.*\.sql$/.test(f);
const clean = (n: string) => n.replace(/^(public|main|dbo)\./i, "").toLowerCase();
const ok = (n: string) => n.length > 1 && !n.includes(".") && !/^(sqlite_|pg_|information_schema)/.test(n) && !KW.has(n.split(".").pop()!) && !/^\d/.test(n);

export function scanData(root: string, files: string[]): DataReport | undefined {
  const map = new Map<string, DataTable>();
  const get = (n: string) => map.get(n) ?? (map.set(n, { name: n, defined: [], refs: [], status: "used-only" }), map.get(n)!);
  const migrations: DataReport["migrations"] = [];
  for (const f of files) {
    if (!CODE.test(f) && !isMigration(f)) continue;
    let text: string;
    try { const abs = path.join(root, f); if (fs.statSync(abs).size > 800_000) continue; text = fs.readFileSync(abs, "utf8"); } catch { continue; }
    if (isMigration(f)) migrations.push({ file: f, line: 1 });
    if (!/\.sql$/.test(f) && !/\b(?:SELECT|INSERT|UPDATE|DELETE|CREATE)\b|__tablename__|db_table|@Table\(/i.test(text)) continue; // cheap pre-check
    const isSql = f.endsWith(".sql");
    const lines = text.split(/\r?\n/);
    lines.forEach((l, i) => {
      if (l.length > 1500) return;
      const trimmed = l.trim();
      if (!isSql && /^(#|\/\/|\*|--)/.test(trimmed)) return;
      let m: RegExpExecArray | null;
      const def = new RegExp(`\\bCREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:TEMP(?:ORARY)?\\s+)?(?:VIRTUAL\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${NAME}`, "gi");
      for (const d of l.matchAll(def)) { const n = clean(d[1]); if (ok(n)) get(n).defined.push({ file: f, line: i + 1 }); }
      if ((m = /__tablename__\s*=\s*["']([\w.]+)["']/.exec(l)) || (m = /db_table\s*=\s*["']([\w.]+)["']/.exec(l)) || (m = /@Table\(\s*name\s*=\s*"([\w.]+)"/.exec(l))) { const n = clean(m[1]); if (ok(n)) get(n).defined.push({ file: f, line: i + 1 }); }
      // references: in .sql files any statement; in code only lines that look like SQL (verb pair), to avoid prose
      const sqlish = isSql || /\bSELECT\b[^;]*\bFROM\b|\bINSERT\s+(?:OR\s+\w+\s+)?INTO\b|\bUPDATE\s+\S+\s+SET\b|\bDELETE\s+FROM\b|\bFROM\s+\w+\s+(?:WHERE|JOIN|ORDER|GROUP|LIMIT)\b|\bJOIN\s+\w+\s+(?:ON|USING)\b/i.test(l);
      if (!sqlish) return;
      const quoted = isSql || /["'`]/.test(l);
      if (!quoted) return;
      const re = new RegExp(`\\b(FROM|JOIN|INTO|UPDATE)\\s+(?:ONLY\\s+)?${NAME}`, "gi");
      for (const r of l.matchAll(re)) {
        const n = clean(r[2]); if (!ok(n)) continue;
        const verb = r[1].toUpperCase();
        if (verb === "FROM" && /\b(?:EXTRACT|SUBSTRING|TRIM|DISTINCT)\b[^)]*$/i.test(l.slice(0, r.index))) continue;
        const ref: TableRef = { file: f, line: i + 1, op: verb === "INTO" || verb === "UPDATE" || /DELETE\s+FROM$/i.test(l.slice(0, r.index + 4)) ? "write" : "read" };
        get(n).refs.push(ref);
      }
    });
  }
  const tables = [...map.values()].filter((t) => t.defined.length || t.refs.length);
  for (const t of tables) {
    t.status = t.defined.length ? (t.refs.length ? "defined+used" : "defined-only") : "used-only";
    // only keep one ref per file:line
    const seen = new Set<string>(); t.refs = t.refs.filter((r) => { const k = `${r.file}:${r.line}:${r.op}`; return seen.has(k) ? false : (seen.add(k), true); });
  }
  // used-only names that look like CTE/alias noise (single reference, no definition anywhere) stay but are labelled inferred in the UI
  if (!tables.length && !migrations.length) return undefined;
  tables.sort((a, b) => b.refs.length + b.defined.length - (a.refs.length + a.defined.length) || a.name.localeCompare(b.name));
  return { tables: tables.slice(0, 600), migrations: migrations.slice(0, 500) };
}
