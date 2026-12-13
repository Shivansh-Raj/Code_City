/**
 * Secret-looking strings. Reports ONLY file:line and a kind label: the matched value is never stored, logged or sent
 * to the browser (see `redact`, applied to every line of evidence text that leaves the analyzer).
 * Heuristic (patterns + entropy + placeholder filter): findings are "secret-looking", not confirmed secrets.
 */
export interface SecretHit { line: number; kind: string }

const PATTERNS: { kind: string; re: RegExp }[] = [
  { kind: "private key block", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/ },
  { kind: "AWS access key id", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { kind: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b/ },
  { kind: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { kind: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { kind: "Stripe live key", re: /\b[sr]k_live_[0-9A-Za-z]{20,}\b/ },
  { kind: "JSON web token", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { kind: "Telegram bot token", re: /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/ },
];
const GENERIC = /((?:api[_-]?key|secret|token|passwd|password|auth[_-]?key|private[_-]?key|access[_-]?key)[\w-]*["']?\s*[:=]\s*)(["'])([^"'\s]{12,})\2/i;
const PLACEHOLDER = /example|changeme|change-me|xxx|your[_-]|dummy|fake|sample|placeholder|test|todo|<|>|\{|\}|\$\{|\$\(|^\$[A-Za-z_]|%\(|%[sd]|\*\*\*|getenv|environ|process\.env|redacted|not-a-real|secret-here|insert|replace/i;

function entropy(s: string): number {
  const f = new Map<string, number>();
  for (const c of s) f.set(c, (f.get(c) ?? 0) + 1);
  let h = 0; for (const n of f.values()) { const p = n / s.length; h -= p * Math.log2(p); }
  return h;
}
const NOT_A_CREDENTIAL = /^(?:[a-z]+:\/\/|[/~]|\.{1,2}\/)|^[A-Za-z]+(?:-[A-Za-z0-9]+)+$|^urn:|^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$|^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/; // URLs, paths, urn: ids, hyphenated words, CONSTANT_CASE and snake_case identifiers
const BENIGN_KEY = /(?:url|uri|folder|dir|path|file|name|env|header|endpoint|host|label|field|prefix)$/i;
const looksReal = (v: string) => !PLACEHOLDER.test(v) && entropy(v) >= 3.2 && !/^(.)\1+$/.test(v);

export function scanSecrets(text: string): SecretHit[] {
  const hits: SecretHit[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length && hits.length < 50; i++) {
    const l = lines[i];
    if (l.length > 2000) continue; // minified/generated blobs
    let kind: string | null = null;
    for (const p of PATTERNS) if (p.re.test(l) && (p.kind === "private key block" || looksReal(l.match(p.re)![0]))) { kind = p.kind; break; }
    if (!kind) { const m = GENERIC.exec(l); if (m && !NOT_A_CREDENTIAL.test(m[3]) && !BENIGN_KEY.test(m[1].replace(/["'\s:=]+$/, "")) && looksReal(m[3])) kind = "hard-coded credential assignment"; }
    if (kind) hits.push({ line: i + 1, kind });
  }
  return hits;
}

/** Mask anything secret-looking in a snippet before it is stored as evidence. */
let PATTERNS_G: RegExp[] | null = null, GENERIC_G: RegExp | null = null; // compiled once: redact() runs on every scanned line
export function redact(snippet: string): string {
  PATTERNS_G ??= PATTERNS.map((p) => new RegExp(p.re.source, "g"));
  GENERIC_G ??= new RegExp(GENERIC.source, "gi");
  let out = snippet;
  for (const re of PATTERNS_G) out = out.replace(re, "«redacted»");
  out = out.replace(GENERIC_G, (m, pre, q, v) => (looksReal(v) ? `${pre}${q}«redacted»${q}` : m));
  return out;
}

/** Non-code files worth scanning for credentials (config, env, scripts). */
export const SECRET_SCAN_FILE = /(?:^|\/)\.env[\w.-]*$|\.(?:env|ya?ml|json|toml|ini|cfg|conf|properties|sh|bash|zsh|txt|md|xml|tf|tfvars|pem|key)$/i;
