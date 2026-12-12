import { redact } from "./secrets.js";
/**
 * Evidence-based detection of runtime dependencies (external APIs, local DB, child processes) in PRODUCT code.
 * Every hit is a literal match on a specific line, reported as evidence. Edges are labeled `inferred`: a URL literal or an
 * import suggests the call but does not prove it executes. Nothing is invented: no matching line means no edge.
 */
export interface RuntimeRule { id: string; name: string; kind: "http" | "process" | "config"; re: RegExp }

export const RUNTIME_RULES: RuntimeRule[] = [
  { id: "gmail", name: "Gmail API", kind: "http", re: /gmail\.googleapis\.com/ },
  { id: "gdrive", name: "Google Drive API", kind: "http", re: /googleapis\.com\/(?:upload\/)?(?:drive|v3\/files)/ },
  { id: "google-oauth", name: "Google OAuth", kind: "http", re: /oauth2\.googleapis\.com|accounts\.google\.com/ },
  { id: "telegram", name: "Telegram Bot API", kind: "http", re: /api\.telegram\.org/ },
  { id: "whatsapp", name: "WhatsApp Cloud API", kind: "http", re: /graph\.facebook\.com/ },
  { id: "dropbox", name: "Dropbox API", kind: "http", re: /(?:api|content)\.dropboxapi\.com/ },
  { id: "ollama", name: "Ollama (local LLM, :11434)", kind: "http", re: /\b11434\b/ },
  { id: "sqlite", name: "SQLite (local database)", kind: "config", re: /^\s*(?:import|from)\s+(?:sqlite3|apsw|sqlite_vec)\b/ },
  { id: "subprocess", name: "Child processes", kind: "process", re: /^\s*(?:import|from)\s+subprocess\b/ },
];

export interface RuntimeHit { rule: RuntimeRule; line: number; text: string }

export function scanRuntime(text: string): RuntimeHit[] {
  const hits: RuntimeHit[] = [];
  text.split(/\r?\n/).forEach((l, i) => {
    if (l.trim().startsWith("#")) return;
    for (const rule of RUNTIME_RULES) if (rule.re.test(l)) hits.push({ rule, line: i + 1, text: redact(l.trim().slice(0, 100)) });
  });
  return hits;
}
