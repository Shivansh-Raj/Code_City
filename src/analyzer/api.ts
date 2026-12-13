/**
 * API surface: HTTP routes the repo exposes, outbound calls/URLs it makes, scheduled jobs and CLI entry points.
 * Pure line-pattern scan of PRODUCT code; every hit carries file:line evidence. `detected` = a framework decorator/route
 * call or an explicit client call with a literal URL; `inferred` = a literal that suggests the endpoint (e.g. a bare URL string).
 * Never executes anything; dynamic routes built at runtime are invisible by design (reported as not found, not guessed).
 */
import { redact } from "./secrets.js";
export type EndpointKind = "http" | "ws" | "cron" | "cli" | "queue" | "rpc";
export interface Endpoint {
  dir: "in" | "out"; kind: EndpointKind; method: string | null; path: string; host?: string;
  file: string; line: number; via: string; confidence: "detected" | "inferred"; text: string;
}

const BROKERISH = /kafka|rabbit|pika|amqp|redis|sqs|sns\b|nats|pubsub|google\.cloud|celery|bullmq|\bbull\b|zmq|mqtt|nsq/i;
/** gRPC services (.proto) and GraphQL root fields (.graphql/.gql): exact, from the schema text. */
function scanSchemaFiles(text: string, rel: string, push: (e: Omit<Endpoint, "file">) => void) {
  const lines = text.split(/\r?\n/);
  if (/\.proto$/.test(rel)) {
    let svc = "";
    lines.forEach((l, i) => {
      let m: RegExpExecArray | null;
      if ((m = /^\s*service\s+(\w+)\s*\{?/.exec(l))) svc = m[1];
      else if (svc && (m = /^\s*rpc\s+(\w+)\s*\(/.exec(l))) push({ dir: "in", kind: "rpc", method: "gRPC", path: `${svc}/${m[1]}`, line: i + 1, via: "proto service", confidence: "detected", text: l.trim().slice(0, 100) });
    });
  } else {
    let root = "", depth = 0;
    lines.forEach((l, i) => {
      const m = /^\s*(?:extend\s+)?type\s+(Query|Mutation|Subscription)\b[^{]*\{?/.exec(l);
      if (m && depth === 0) { root = m[1]; depth = l.includes("}") ? 0 : 1; if (l.includes("{") && l.includes("}")) root = ""; return; }
      if (!root) return;
      if (/^\s*\}/.test(l)) { root = ""; depth = 0; return; }
      const f = /^\s*(\w+)\s*[(:]/.exec(l);
      if (f && !l.trim().startsWith("#")) push({ dir: "in", kind: "rpc", method: `GraphQL ${root}`, path: f[1], line: i + 1, via: "graphql schema", confidence: "detected", text: l.trim().slice(0, 100) });
    });
  }
}

const METHODS = "GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS";
const SERVERISH = /BaseHTTPRequestHandler|http\.server|HTTPServer|FastAPI|Flask\(|aiohttp\.web|APIRouter|Blueprint|express\(|fastify|net\/http|gin\.|Router\(\)|createServer/;
const CALLISH = /\b(?:requests|httpx|session|client|aiohttp|urllib\.request|urlopen|Request)\b|\bfetch\(|\baxios\b|\bhttp\.(?:Get|Post|NewRequest)\b|\.(?:get|post|put|delete|patch)\(/;
const IGNORE_HOST = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|(?:[\w-]+\.)*example\.(?:com|org|net)|[\w.-]*\.example|\{.*\}|.*\.invalid)$|w3\.org$|openxmlformats\.org$|schemas\.|purl\.org$|xmlsoap\.org$|python\.org$|json-schema\.org$/;

const ROUTE_TABLE_RE = new RegExp(`\\(\\s*["'](${METHODS})["']\\s*,\\s*["'](/[^"']*)["']\\s*\\)`, "g"); // compiled once, not per line
export function scanApi(text: string, rel: string, lang: string | null): Endpoint[] {
  const out: Endpoint[] = [];
  const serverish = SERVERISH.test(text);
  const push = (e: Omit<Endpoint, "file">) => { if (out.length < 400) out.push({ file: rel, ...e, text: redact(e.text) }); }; // redact only what is kept: it is the costly part
  if (/\.(proto|graphql|gql)$/.test(rel)) { scanSchemaFiles(text, rel, push); return out; }
  const brokerish = BROKERISH.test(text);
  const hasUrlpatterns = text.includes("urlpatterns"); // once per file, not per line
  const lines = text.split(/\r?\n/);
  const isPy = lang === "python", isJs = lang === "javascript" || lang === "typescript";
  if (isPy && /(^|\/)__main__\.py$/.test(rel)) push({ dir: "in", kind: "cli", method: "main", path: "python -m " + rel.replace(/\/__main__\.py$/, "").replace(/\//g, "."), line: 1, via: "__main__.py", confidence: "detected", text: "__main__.py" });
  lines.forEach((raw, i) => {
    const l = raw.trim(), line = i + 1;
    if (!l || l.startsWith("#") || l.startsWith("//") || l.startsWith("*")) return;
    const t = l.slice(0, 110);
    let m: RegExpExecArray | null;
    // ---- inbound ------------------------------------------------------------------------
    if (isPy) {
      if ((m = /^@\w+(?:\.\w+)*\.(get|post|put|delete|patch|head|options)\(\s*f?["']([^"']+)["']/.exec(l))) push({ dir: "in", kind: "http", method: m[1].toUpperCase(), path: m[2], line, via: "decorator", confidence: "detected", text: t });
      else if ((m = /^@\w+(?:\.\w+)*\.route\(\s*f?["']([^"']+)["'](.*)/.exec(l))) { const ms = /methods\s*=\s*\[([^\]]*)\]/.exec(m[2]); for (const mm of (ms ? [...ms[1].matchAll(/["'](\w+)["']/g)].map((x) => x[1].toUpperCase()) : ["GET"])) push({ dir: "in", kind: "http", method: mm, path: m[1], line, via: "route decorator", confidence: "detected", text: t }); }
      else if ((m = /^@\w+(?:\.\w+)*\.websocket\(\s*["']([^"']+)["']/.exec(l))) push({ dir: "in", kind: "ws", method: "WS", path: m[1], line, via: "websocket decorator", confidence: "detected", text: t });
      else if (hasUrlpatterns && (m = /^(?:re_)?path\(\s*r?["']([^"']*)["']\s*,/.exec(l))) push({ dir: "in", kind: "http", method: "ANY", path: "/" + m[1].replace(/^\//, ""), line, via: "django urlpatterns", confidence: "detected", text: t });
      for (const r of l.matchAll(ROUTE_TABLE_RE)) push({ dir: "in", kind: "http", method: r[1], path: r[2], line, via: "route-table literal", confidence: serverish ? "detected" : "inferred", text: t });
      if (/^\s*(?:schedule\.every\(|[\w.]*scheduler\.add_job\(|@\w+\.(?:scheduled_job|periodic_task)\b|@(?:celery_)?app\.task\b|crontab\()/.test(raw)) push({ dir: "in", kind: "cron", method: "job", path: t, line, via: "scheduler call", confidence: "detected", text: t });
      if ((m = /\b(?:sub|subs|subparsers|\w+s)\.add_parser\(\s*["']([\w-]+)["']/.exec(l)) || (m = /\badd_parser\(\s*["']([\w-]+)["']/.exec(l))) push({ dir: "in", kind: "cli", method: "cmd", path: m[1], line, via: "argparse subcommand", confidence: "detected", text: t });
      if (/^if\s+__name__\s*==\s*["']__main__["']/.test(l)) push({ dir: "in", kind: "cli", method: "main", path: "python " + rel, line, via: "__main__ guard", confidence: "detected", text: t });
    }
    if (isJs && (m = /\b(app|router|server|api|fastify|routes)\.(get|post|put|delete|patch|all)\(\s*["'`](\/[^"'`]*)["'`]/.exec(l))) push({ dir: "in", kind: "http", method: m[2].toUpperCase(), path: m[3], line, via: m[1] + " route call", confidence: "detected", text: t });
    if (isJs && (m = /\bcron\.schedule\(\s*["'`]([^"'`]+)["'`]/.exec(l))) push({ dir: "in", kind: "cron", method: "job", path: m[1], line, via: "node-cron", confidence: "detected", text: t });
    if (lang === "go" && (m = /\.(?:HandleFunc|Handle)\(\s*"(\/[^"]*)"/.exec(l))) push({ dir: "in", kind: "http", method: "ANY", path: m[1], line, via: "net/http", confidence: "detected", text: t });
    if (lang === "go" && (m = /\b\w+\.(GET|POST|PUT|DELETE|PATCH)\(\s*"(\/[^"]*)"/.exec(l))) push({ dir: "in", kind: "http", method: m[1], path: m[2], line, via: "router call", confidence: "detected", text: t });
    // ---- message queues / pub-sub (literal topic names only; needs a broker library in the file) ----
    if (brokerish) {
      let q: RegExpExecArray | null;
      if ((q = /\.(?:publish|send|produce|basic_publish|send_message|sendToQueue|add)\(\s*(?:topic\s*=\s*|queue\s*=\s*|routing_key\s*=\s*|exchange\s*=\s*)?["'`]([\w.:/-]{2,80})["'`]/.exec(l)) || (q = /routing_key\s*=\s*["']([\w.:/-]{2,80})["']/.exec(l)))
        push({ dir: "out", kind: "queue", method: "publish", path: q[1], line, via: "publish call", confidence: "inferred", text: t });
      else if ((q = /\.(?:subscribe|consume|basic_consume|on_message|process|receive_messages)\(\s*\[?\s*(?:queue\s*=\s*|topic\s*=\s*)?["'`]([\w.:/-]{2,80})["'`]/.exec(l)) || (q = /@(?:Kafka|Rabbit|Sqs|Jms)Listener\([^)]*?(?:topics|queues|value|destination)\s*=\s*\{?\s*"([\w.:/-]{2,80})"/.exec(l)))
        push({ dir: "in", kind: "queue", method: "subscribe", path: q[1], line, via: "subscribe/consume call", confidence: "inferred", text: t });
    }
    // ---- outbound -----------------------------------------------------------------------
    for (const u of l.matchAll(/["'`](https?|wss?):\/\/([A-Za-z0-9._-]+)(?::\d+)?([^"'`\s]*)/g)) {
      const host = u[2].toLowerCase();
      if (IGNORE_HOST.test(host) || !host.includes(".")) continue;
      const call = CALLISH.test(l) || (!isPy && /fetch|axios|http/.test(l));
      const mm = /\.(get|post|put|delete|patch|head)\(/.exec(l) ?? /method\s*=\s*["'](\w+)["']/i.exec(l);
      push({ dir: "out", kind: u[1].startsWith("ws") ? "ws" : "http", method: mm ? mm[1].toUpperCase() : null, path: redact((u[3] || "/").split(/[?#]/)[0]) || "/", host, // query strings are dropped: they are where tokens live
       line, via: call ? "client call" : "url literal", confidence: call ? "detected" : "inferred", text: t });
    }
  });
  return out;
}
