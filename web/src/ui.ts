import { composeTarget } from "../../src/infraTarget";
import { summarizeLicenses } from "../../src/licenses";
import { summarizeNode } from "../../src/summary";
import type { Graph, GraphNode, Issue } from "../../src/types";
import type { Layout } from "../../src/layout/layout";
import { blastRadius } from "../../src/blast";
import { expandTrace, nameOf, type Hop } from "../../src/trace";
import type { Tracer } from "./tracer";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface UiCtx {
  graph: Graph;
  layout: Layout;
  nodeById: Map<string, GraphNode>;
  /** node id (file, dir, function, external) -> fly there and select it */
  go: (id: string) => void;
  select: (id: string | null) => void;
  setFilter: (f: Filter) => void;
  setColorMode: (m: ColorMode) => void;
  tour: () => void;
  guide: () => void;
  tracer?: Tracer;
  /** spotlight a file and everything that depends on it (null clears); returns nothing */
  blast?: (id: string | null) => void;
  blastOn?: () => string | null;
}
export type ColorMode = "zone" | "owner" | "churn" | "language" | "structure" | "hotspot" | "changed";
export interface Filter { lang: string; risk: "all" | "watch" | "high"; recent: number; author: string }

/** The editor link: vscode://file/<abs path>:<line>. Opens the file in VS Code (configurable scheme not needed for the local tool). */
export const editorLink = (g: Graph, n: GraphNode) => `vscode://file/${encodeURI(g.meta.root + "/" + n.path)}${n.line ? ":" + n.line : ""}`;

const levelColor: Record<string, string> = { healthy: "#5eead4", watch: "#ffb020", high: "#ff6a1a", critical: "#ff2a1a" };

export function renderDetail(ctx: UiCtx, id: string | null) {
  const el = $("detail");
  if (!id) { el.style.display = "none"; return; }
  const g = ctx.graph, n = ctx.nodeById.get(id);
  el.style.display = "block";
  if (!n) { // external chip id
    el.innerHTML = `<div class="close" id="d-close">×</div><h2>${esc(id)}</h2>`; $("d-close").onclick = () => ctx.select(null); return;
  }
  const m = n.metrics, r = n.risk;
  const issues: Issue[] = g.issues.filter((i) => i.nodeId === n.id || (n.kind === "file" && ctx.nodeById.get(i.nodeId)?.parent === n.id));
  const link = (target: string, label = target) => `<a href="#" data-go="${esc(target)}">${esc(label)}</a>`;
  let body = "";
  if (n.kind === "external") {
    const users = g.edges.filter((e) => e.to === n.id);
    const decl = n.extCategory === "thirdparty" ? g.meta.deps?.declared.find((x) => x.usedBy.includes(users[0]?.from ?? "\0") && users.some((u) => x.usedBy.includes(u.from))) : undefined;
    const declHtml = decl ? `<div class="k">declared in ${esc(decl.manifest)}:${decl.line} · ${esc(decl.name)} ${esc(decl.version ?? decl.spec)} · ${decl.scope}${decl.direct ? "" : " · transitive"}${decl.license ? " · license " + esc(decl.license) : ""}</div>` : n.extCategory === "thirdparty" && g.meta.deps?.manifests.length ? `<div class="k"><b>not declared</b> in any manifest or lock file</div>` : "";
    body = `<div class="sub">${n.extCategory}${users.some((u) => u.confidence === "inferred") ? " · <b>inferred</b> from literals/imports" : ""}</div>
      ${declHtml}<h3>Used by ${users.length} files</h3>${users.slice(0, 25).map((u) => `<div>${link(u.from)} <span class="k">line ${u.evidence[0]?.line ?? "?"}: ${esc(u.evidence[0]?.text ?? "")}</span></div>`).join("")}`;
  } else {
    const stat = (k: string, v: unknown) => `<div><span class="k">${k}</span><b>${v ?? "n/a"}</b></div>`;
    body = `<div class="sub">${n.kind} · ${n.role ?? ""} zone${n.service ? " · service " + esc(n.service) : ""}${n.quality === "approximate" ? " · <b>approximate metrics</b>" : ""}</div>
      ${(() => { const t = summarizeNode(g, n); return t.length ? `<p class="summary" title="generated from measured values only">${t.map(esc).join(" ")}</p>` : ""; })()}
      ${n.kind !== "repo" && !(window as any).__STATIC ? `<a class="btn" href="${editorLink(g, n)}">Open in editor</a>` : ""}
      <div class="grid">${stat("SLOC", m.sloc)}${stat("LOC", m.loc)}${n.kind === "file" ? "" : stat("files", m.codeFiles)}${stat("functions", m.functions)}${stat("max complexity", m.complexity)}
      ${stat("commits", m.churnTotal)}${stat("recent commits", m.churn30d)}${stat("authors", m.authors)}${stat("imports", m.fanOut)}${stat("imported by", m.fanIn)}</div>
      ${n.owners?.length ? `<div class="k">owners: ${n.owners.map((o) => `${esc(o.name)} (${o.commits})`).join(", ")}</div>` : ""}
      ${m.lastCommit ? `<div class="k">last change ${String(m.lastCommit).slice(0, 10)}</div>` : ""}`;
    if (r) {
      body += `<h3>Risk <span style="color:${levelColor[r.level]}">${r.score} · ${r.level}</span></h3>`
        + r.factors.map((f) => `<div class="bar"><span>${esc(f.name)}${f.raw !== null && typeof f.raw !== "object" ? ` <i>(${esc(String(f.raw))})</i>` : ""}</span><u style="width:${Math.min(100, f.contribution * 2.2)}%"></u><b>${f.contribution.toFixed(1)}</b></div>`).join("")
        + (r.droppedFactors.length ? `<div class="k">no data (dropped): ${r.droppedFactors.join(", ")}</div>` : "");
    }
    if (n.kind === "file") {
      const mentions = [...new Set((g.meta.docs?.links ?? []).filter((l) => l.target === n.id).map((l) => l.doc))];
      if (mentions.length) body += `<h3>Mentioned in docs (${mentions.length})</h3>` + mentions.slice(0, 5).map((m) => `<div>${link(m)}</div>`).join("");
      const fns = g.nodes.filter((x) => x.kind === "function" && x.parent === n.id).sort((a, b) => (b.metrics.complexity ?? 0) - (a.metrics.complexity ?? 0)).slice(0, 6);
      if (fns.length) body += `<h3>Most complex functions</h3>` + fns.map((f) => `<div>${link(f.id, f.name)} <span class="k">cx ${f.metrics.complexity} · lines ${f.line}-${f.endLine}</span></div>`).join("");
      const out = g.edges.filter((e) => e.from === n.id), inn = g.edges.filter((e) => e.to === n.id);
      if (n.role === "product" && !n.archive && n.metrics.testedBy !== undefined) {
        const tests = [...new Set(inn.filter((e) => ctx.nodeById.get(e.from)?.role === "tests").map((e) => e.from))];
        body += `<h3>Tests (static link)</h3>` + (tests.length ? tests.slice(0, 6).map((t) => `<div>${link(t)}</div>`).join("") + (tests.length > 6 ? `<div class="k">… ${tests.length - 6} more</div>` : "") : `<div class="k">no test file imports this file</div>`) + `<div class="k">import evidence only; this is not coverage</div>`;
      }
      if (inn.length && !n.archive) {
        const b = blastRadius(g, n.id), on = ctx.blastOn?.() === n.id;
        body += `<h3>Blast radius</h3><div>If this file changes, <b>${b.direct.length + b.transitive.length}</b> file${b.direct.length + b.transitive.length === 1 ? "" : "s"} may be affected: ${b.direct.length} directly, ${b.transitive.length} through others (${b.depth} step${b.depth === 1 ? "" : "s"} deep; ${b.product} product, ${b.tests} test${b.tests === 1 ? "" : "s"}${b.other ? `, ${b.other} other` : ""}). <button id="blastbtn" class="mini">${on ? "clear highlight" : "highlight on map"}</button></div><div class="k">static imports only: dynamic imports, plugins and runtime wiring are not visible</div>`;
      }
      body += `<h3>Imports (${out.length})</h3>` + out.slice(0, 14).map((e) => `<div>${link(e.to, e.to.replace(/^ext:\w+:|^system:/, ""))} <span class="k">${ctx.nodeById.get(e.to)?.extCategory ?? e.kind}${e.confidence === "inferred" ? " · inferred" : ""}</span></div>`).join("") + (out.length > 14 ? `<div class="k">… ${out.length - 14} more</div>` : "")
        + `<h3>Imported by (${inn.length})</h3>` + inn.slice(0, 14).map((e) => `<div>${link(e.from)}</div>`).join("") + (inn.length > 14 ? `<div class="k">… ${inn.length - 14} more</div>` : "");
    }
    if (n.kind === "dir" || n.kind === "repo") {
      const files = g.nodes.filter((x) => x.kind === "file" && x.risk && (n.kind === "repo" ? x.role === "product" : n.id.startsWith("service:") ? x.service === n.service : x.path.startsWith(n.path + "/"))).sort((a, b) => b.risk!.score - a.risk!.score).slice(0, 6);
      body += `<h3>Riskiest files here</h3>` + files.map((f) => `<div>${link(f.id, f.name)} <span class="k" style="color:${levelColor[f.risk!.level]}">${f.risk!.score}</span></div>`).join("");
    }
    if (issues.length) body += `<h3>Issues (${issues.length})</h3>` + issues.slice(0, 12).map((i) => `<div class="k">sev ${i.severity} · ${i.source}${i.line ? " · line " + i.line : ""}: ${esc(i.message)}</div>`).join("") + (issues.length > 12 ? `<div class="k">… ${issues.length - 12} more</div>` : "");
  }
  el.innerHTML = `<div class="close" id="d-close">×</div><h2>${esc(n.kind === "function" ? n.name + "()" : n.path === "." ? n.name : n.path)}</h2>${body}`;
  $("d-close").onclick = () => ctx.select(null);
  const bb = document.getElementById("blastbtn"); if (bb) bb.onclick = () => { const on = ctx.blastOn?.() === id; ctx.blast?.(on ? null : id); renderDetail(ctx, id); };
  el.querySelectorAll<HTMLAnchorElement>("a[data-go]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); ctx.go(a.dataset.go!); }));
}

/** Secret-looking strings: only file:line and kind are known to the client; values never leave the analyzer. */
export function initSecrets(ctx: UiCtx) {
  const host = document.getElementById("secrets"); if (!host) return;
  const list = ctx.graph.issues.filter((i) => i.source === "secret");
  const wasOpen = (host.querySelector("details") as HTMLDetailsElement | null)?.open ?? false;
  if (!list.length) { host.innerHTML = ""; return; }
  host.innerHTML = `<details ${wasOpen ? "open" : ""}><summary style="color:#ff8a7a">Secret-looking strings (${list.length})</summary>
    ${list.slice(0, 30).map((i) => `<div class="row" data-go="${esc(i.nodeId)}"><span>${esc(i.nodeId.split("/").slice(-2).join("/"))}:${i.line}</span><i class="k">${esc(i.message.replace(/^secret-looking value \(|\); value not stored$/g, ""))}</i></div>`).join("")}
    <div class="k">heuristic (patterns + entropy). Values are never stored or displayed; rotate any that are real. A file with one is rated high risk.</div></details>`;
  host.querySelectorAll<HTMLElement>("[data-go]").forEach((e) => (e.onclick = () => ctx.go(e.dataset.go!)));
}

/** People panel: author footprint, key-person files (bus factor) and hotspots. */
export function initPeople(ctx: UiCtx) {
  const host = document.getElementById("people"); if (!host) return;
  const p = ctx.graph.meta.people;
  const wasOpen = (host.querySelector("details") as HTMLDetailsElement | null)?.open ?? false;
  if (!p) { host.innerHTML = ""; return; }
  const short = (f: string) => f.split("/").slice(-2).join("/");
  const row = (a: string, b: string, go: string) => `<div class="row" ${go ? `data-go="${esc(go)}"` : ""}><span>${esc(a)}</span><i class="k">${esc(b)}</i></div>`;
  host.innerHTML = `<details ${wasOpen ? "open" : ""}><summary>People &amp; hotspots (${p.authors.length} authors, ${p.keyPerson.length} key-person files)</summary>
    <h3>Authors</h3>${p.authors.slice(0, 8).map((a) => row(a.name, `${a.commits} commits · owns ${a.filesOwned} files / ${a.slocOwned} SLOC`, "")).join("")}
    <h3>Key-person files (${p.keyPerson.length})${p.authors.length === 1 || p.keyPerson.every((k) => k.owner === p.keyPerson[0].owner) ? ` · all ${esc(p.keyPerson[0]?.owner ?? "")}` : ""}</h3>${p.keyPerson.slice(0, 8).map((k) => row(short(k.id), `${p.authors.length > 1 ? k.owner + " " : ""}${k.share < 1 ? Math.round(k.share * 100) + "% · " : ""}${k.fanIn} in · cx ${k.complexity}`, k.id)).join("") || '<div class="k">none</div>'}
    <h3>Hotspots (churn × complexity)</h3>${p.hotspots.slice(0, 8).map((h) => row(short(h.id), `${h.churn} commits × cx ${h.complexity}`, h.id)).join("") || '<div class="k">none</div>'}
    ${p.notes.map((n) => `<div class="k">${esc(n)}</div>`).join("")}</details>`;
  host.querySelectorAll<HTMLElement>("[data-go]").forEach((e) => (e.onclick = () => ctx.go(e.dataset.go!)));
}

/** Structure panel: import cycles, duplicated blocks, unreferenced files, hubs. */
export function initQuality(ctx: UiCtx) {
  const host = document.getElementById("quality"); if (!host) return;
  const q = ctx.graph.meta.quality;
  const wasOpen = (host.querySelector("details") as HTMLDetailsElement | null)?.open ?? false;
  if (!q) { host.innerHTML = ""; return; }
  const untested = ctx.graph.nodes.filter((n) => n.kind === "file" && !n.archive && n.role === "product" && n.metrics.testedBy === 0 && (n.metrics.sloc ?? 0) >= 40 && !n.metrics.orphan).sort((a, b) => (b.metrics.fanIn ?? 0) - (a.metrics.fanIn ?? 0) || (b.metrics.sloc ?? 0) - (a.metrics.sloc ?? 0));
  const short = (f: string) => f.split("/").slice(-2).join("/");
  const row = (a: string, b: string, go: string) => `<div class="row" data-go="${esc(go)}"><span>${esc(a)}</span><i class="k">${esc(b)}</i></div>`;
  host.innerHTML = `<details ${wasOpen ? "open" : ""}><summary>Structure (${q.cycles.length} cycles, ${q.dups.length} duplicates, ${q.orphans.length} unreferenced)</summary>
    <h3>Import cycles (${q.cycles.length})</h3>${q.cycles.slice(0, 8).map((c) => row(c.slice(0, 3).map(short).join(" ⇄ ") + (c.length > 3 ? " …" : ""), `${c.length} files`, c[0])).join("") || '<div class="k">none</div>'}
    <h3>Duplicated blocks (${q.dups.length})</h3>${q.dups.slice(0, 8).map((d) => row(`${short(d.a)}:${d.aLine} ≈ ${short(d.b)}:${d.bLine}`, `${d.lines} lines`, d.a)).join("") || '<div class="k">none</div>'}
    <h3>Hubs (fan-in / fan-out)</h3>${q.hubs.slice(0, 6).map((h) => row(short(h.id), `${h.fanIn} in · ${h.fanOut} out`, h.id)).join("") || '<div class="k">none</div>'}
    ${untested.length ? `<h3>No test imports them (${untested.length})</h3>${untested.slice(0, 6).map((n) => row(short(n.id), `${n.metrics.sloc} SLOC · ${n.metrics.fanIn ?? 0} importers`, n.id)).join("")}<div class="k">static: no file in a tests zone imports these; not a coverage measurement</div>` : ""}
    ${q.gods?.length ? `<h3>Very large files (${q.gods.length})</h3>${q.gods.slice(0, 6).map((g) => row(short(g.id), g.reasons.join(", "), g.id)).join("")}` : ""}
    ${q.dead?.length ? `<h3>Names never referenced (${q.dead.length})</h3>${q.dead.slice(0, 8).map((d) => row(d.name, `${short(d.file)}:${d.line}`, d.file)).join("")}<div class="k">inferred: name appears once in the repo; dynamic calls, decorators and public APIs are not seen</div>` : ""}
    <h3>No static importer (${q.orphans.length})</h3><div class="k">${q.orphans.slice(0, 10).map((o) => `<a href="#" data-go="${esc(o)}">${esc(short(o))}</a>`).join(" · ")}</div>
    ${q.notes.map((n) => `<div class="k">${esc(n)}</div>`).join("")}</details>`;
  host.querySelectorAll<HTMLElement>("[data-go]").forEach((e) => (e.onclick = (ev) => { ev.preventDefault(); ctx.go(e.dataset.go!); }));
}

/** Infrastructure panel: Dockerfiles, compose services, CI jobs/schedules, k8s kinds, make targets, terraform resources. */
export function initInfra(ctx: UiCtx) {
  const host = document.getElementById("infra"); if (!host) return;
  const items = ctx.graph.meta.infra ?? [];
  const wasOpen = (host.querySelector("details") as HTMLDetailsElement | null)?.open ?? false;
  if (!items.length) { host.innerHTML = ""; return; }
  const groups = new Map<string, typeof items>();
  for (const i of items) (groups.get(i.kind) ?? groups.set(i.kind, []).get(i.kind)!).push(i);
  const label: Record<string, string> = { dockerfile: "Dockerfiles", compose: "Compose services", ci: "CI", k8s: "Kubernetes", make: "Make targets", terraform: "Terraform" };
  host.innerHTML = `<details ${wasOpen ? "open" : ""}><summary>Infrastructure (${items.length})</summary>${[...groups].map(([k, list]) => `<h3>${label[k] ?? k} (${list.length})</h3>${list.slice(0, 20).map((i) => `<div class="row" data-go="${esc(composeTarget(i, ctx.nodeById))}"><span>${esc(i.name)}</span><i class="k">${esc(i.file.split("/").pop()!)}:${i.line}${i.detail.length ? " · " + esc(i.detail.join(", ").slice(0, 60)) : ""}</i></div>`).join("")}`).join("")}</details>`;
  host.querySelectorAll<HTMLElement>("[data-go]").forEach((e) => (e.onclick = () => ctx.go(e.dataset.go!)));
}

/** Environment panel: variables read by code vs declared in .env.example / compose / Dockerfile. Names only, never values. */
export function initEnv(ctx: UiCtx) {
  const host = document.getElementById("env"); if (!host) return;
  const vars = ctx.graph.meta.env ?? [];
  const wasOpen = (host.querySelector("details") as HTMLDetailsElement | null)?.open ?? false;
  if (!vars.length) { host.innerHTML = ""; return; }
  const undeclared = vars.filter((v) => v.status === "read-not-declared"), unused = vars.filter((v) => v.status === "declared-not-read");
  const row = (v: (typeof vars)[number]) => { const loc = (v.reads[0] ?? v.declared[0])!; return `<div class="row" data-go="${esc(loc.file)}"><span>${esc(v.name)}</span><i class="k">${esc(loc.file.split("/").pop()!)}:${loc.line}${v.reads.length > 1 ? ` · ${v.reads.length} reads` : ""}</i></div>`; };
  host.innerHTML = `<details ${wasOpen ? "open" : ""}><summary>Environment (${vars.length})</summary>
    <h3>Read but not declared (${undeclared.length})</h3>${undeclared.slice(0, 25).map(row).join("") || '<div class="k">none</div>'}
    <h3>Declared, no read seen (${unused.length})</h3>${unused.slice(0, 25).map(row).join("") || '<div class="k">none</div>'}
    <div class="k">${vars.length - undeclared.length - unused.length} variables are both read and declared. Static patterns only; values are never read.</div></details>`;
  host.querySelectorAll<HTMLElement>("[data-go]").forEach((e) => (e.onclick = () => ctx.go(e.dataset.go!)));
}

/** Docs panel: documentation files that mention repo paths which do not exist (stale or planned), and the most-documented files. */
export function initDocs(ctx: UiCtx) {
  const host = document.getElementById("docs"); if (!host) return;
  const d = ctx.graph.meta.docs;
  const wasOpen = (host.querySelector("details") as HTMLDetailsElement | null)?.open ?? false;
  if (!d || (!d.links.length && !d.broken.length)) { host.innerHTML = ""; return; }
  const row = (a: string, b: string, go: string) => `<div class="row" data-go="${esc(go)}"><span>${esc(a)}</span><i class="k">${esc(b)}</i></div>`;
  const counts = new Map<string, number>(); for (const l of d.links) counts.set(l.target, (counts.get(l.target) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 6);
  host.innerHTML = `<details ${wasOpen ? "open" : ""}><summary>Docs (${d.docs} files, ${d.links.length} links, ${d.broken.length} unresolved)</summary>
    <h3>Mentioned but not found (${d.broken.length})</h3>${d.broken.slice(0, 10).map((b) => row(b.ref, `${b.doc.split("/").pop()}:${b.line}`, b.doc)).join("") || '<div class="k">none</div>'}
    <div class="k">paths that look like repo files but match none: stale docs or planned files</div>
    <h3>Most documented files</h3>${top.map(([t, n]) => row(t.split("/").slice(-2).join("/"), `${n} mention${n === 1 ? "" : "s"}`, t)).join("") || '<div class="k">none</div>'}
    <div class="k">path mentions in .md/.rst only; bare names link only when unique</div></details>`;
  host.querySelectorAll<HTMLElement>("[data-go]").forEach((e) => (e.onclick = () => ctx.go(e.dataset.go!)));
}

/** Data panel: tables defined vs referenced (static SQL patterns, inferred) and migration files. */
export function initData(ctx: UiCtx) {
  const host = document.getElementById("data"); if (!host) return;
  const d = ctx.graph.meta.data;
  const wasOpen = (host.querySelector("details") as HTMLDetailsElement | null)?.open ?? false;
  if (!d) { host.innerHTML = ""; return; }
  const row = (t: (typeof d.tables)[number]) => { const loc = (t.defined[0] ?? t.refs[0])!; const w = t.refs.filter((r) => r.op === "write").length; return `<div class="row" data-go="${esc(loc.file)}"><span>${esc(t.name)}</span><i class="k">${t.defined.length ? "def " : ""}${t.refs.length - w}r/${w}w · ${esc(loc.file.split("/").pop()!)}:${loc.line}</i></div>`; };
  const group = (title: string, st: string) => { const l = d.tables.filter((t) => t.status === st); return `<h3>${title} (${l.length})</h3>${l.slice(0, 8).map(row).join("") || '<div class="k">none</div>'}`; };
  host.innerHTML = `<details ${wasOpen ? "open" : ""}><summary>Data (${d.tables.length} tables, ${d.migrations.length} migrations)</summary>
    ${group("Defined and used", "defined+used")}${group("Defined, no reference seen", "defined-only")}${group("Referenced, no definition seen", "used-only")}
    <h3>Migrations (${d.migrations.length})</h3>${d.migrations.slice(0, 6).map((m) => `<div class="row" data-go="${esc(m.file)}"><span>${esc(m.file.split("/").pop()!)}</span><i class="k">${esc(m.file.split("/").slice(0, -1).join("/").slice(-30))}</i></div>`).join("") || '<div class="k">none</div>'}
    <div class="k">Inferred from SQL text patterns (DDL, __tablename__, SELECT/INSERT/UPDATE/DELETE strings). ORMs and dynamic SQL are missed.</div></details>`;
  host.querySelectorAll<HTMLElement>("[data-go]").forEach((e) => (e.onclick = () => ctx.go(e.dataset.go!)));
}

/** API surface panel: routes the repo exposes, CLI commands, scheduled jobs and outbound hosts, each with file:line. */
export function initApi(ctx: UiCtx) {
  const host = document.getElementById("api"); if (!host) return;
  const api = ctx.graph.meta.api ?? [];
  const wasOpen = (host.querySelector("details") as HTMLDetailsElement | null)?.open ?? false;
  if (!api.length) { host.innerHTML = ""; return; }
  const routeMap = new Map<string, { e: (typeof api)[number]; locs: string[] }>(); // the same route in a ROUTES table and a handler table is one route
  for (const e of api.filter((x) => x.dir === "in" && (x.kind === "http" || x.kind === "ws"))) { const k = `${e.method} ${e.path} ${e.file}`; const r = routeMap.get(k) ?? { e, locs: [] }; r.locs.push(String(e.line)); routeMap.set(k, r); }
  const inn = [...routeMap.values()].map((r) => ({ ...r.e, locs: r.locs })), cron = api.filter((e) => e.kind === "cron"), rpc = api.filter((e) => e.kind === "rpc"), queues = api.filter((e) => e.kind === "queue"), cli = api.filter((e) => e.kind === "cli");
  const hosts = new Map<string, { n: number; inferred: boolean; file: string }>();
  for (const e of api.filter((x) => x.dir === "out" && x.host)) { const h = hosts.get(e.host!) ?? { n: 0, inferred: true, file: e.file }; h.n++; if (e.confidence === "detected") h.inferred = false; hosts.set(e.host!, h); }
  const row = (a: string, b: string, go: string) => `<div class="row" data-go="${esc(go)}"><span>${a}</span><i class="k">${esc(b)}</i></div>`;
  host.innerHTML = `<details ${wasOpen ? "open" : ""}><summary>API surface (${inn.length} routes in, ${hosts.size} hosts out, ${cli.length} CLI)</summary>
    <h3>Exposed routes (${inn.length})</h3>${inn.map((e) => row(`<b>${esc(e.method ?? "")}</b> ${esc(e.path)}`, `${e.file.split("/").pop()}:${e.locs.join(",")}${e.confidence === "inferred" ? " · inferred" : ""}`, e.file)).join("") || '<div class="k">none found by static patterns</div>'}
    ${rpc.length ? `<h3>RPC / GraphQL (${rpc.length})</h3>${rpc.slice(0, 12).map((e) => row(`<b>${esc(e.method ?? "")}</b> ${esc(e.path)}`, `${e.file.split("/").pop()}:${e.line}`, e.file)).join("")}` : ""}
    ${queues.length ? `<h3>Queues / topics (${queues.length}, inferred)</h3>${queues.slice(0, 12).map((e) => row(`<b>${e.dir === "in" ? "consumes" : "publishes"}</b> ${esc(e.path)}`, `${e.file.split("/").pop()}:${e.line}`, e.file)).join("")}` : ""}
    ${cron.length ? `<h3>Scheduled jobs (${cron.length})</h3>${cron.map((e) => row(esc(e.path.slice(0, 40)), `${e.file.split("/").pop()}:${e.line}`, e.file)).join("")}` : ""}
    <h3>Calls out (${hosts.size} hosts)</h3>${[...hosts].sort((a, b) => b[1].n - a[1].n).slice(0, 14).map(([h, v]) => row(esc(h), `${v.n}×${v.inferred ? " · inferred" : ""}`, v.file)).join("") || '<div class="k">none</div>'}
    ${cli.length ? `<h3>CLI entry points (${cli.length})</h3><div class="k">${cli.map((e) => esc(e.path)).slice(0, 30).join(" · ")}</div>` : ""}
    <div class="k">static patterns only: routes built dynamically at runtime are not visible</div></details>`;
  host.querySelectorAll<HTMLElement>("[data-go]").forEach((e) => (e.onclick = () => ctx.go(e.dataset.go!)));
}

/** Dependency health panel: declared-but-unused and used-but-undeclared packages, from manifests vs. real imports. */
export function initDeps(ctx: UiCtx) {
  const host = document.getElementById("deps"); if (!host) return;
  const d = ctx.graph.meta.deps;
  const wasOpen = (host.querySelector("details") as HTMLDetailsElement | null)?.open ?? false;
  if (!d || (!d.declared.length && !d.undeclared.length)) { host.innerHTML = ""; return; }
  const lic = summarizeLicenses(d.declared);
  const direct = d.declared.filter((x) => x.direct), unused = direct.filter((x) => x.usage === "not-seen" && x.scope !== "dev");
  const target = (name: string, files: string[]) => ctx.nodeById.has(`ext:thirdparty:${name}`) ? `ext:thirdparty:${name}` : files[0] ?? "";
  const row = (label: string, note: string, go: string) => `<div class="row" ${go ? `data-go="${esc(go)}"` : ""}><span>${esc(label)}</span><i class="k">${esc(note)}</i></div>`;
  host.innerHTML = `<details ${wasOpen ? "open" : ""}><summary>Dependencies (${direct.length} direct, ${d.declared.length - direct.length} transitive)</summary>
    <div class="k">from ${d.manifests.map((m) => esc(m.path)).join(", ")}</div>
    <h3>Declared, no import seen (${unused.length})</h3>${unused.map((x) => row(x.name + (x.version ? " " + x.version : ""), `${x.scope}`, "")).join("") || '<div class="k">none</div>'}
    <div class="k">static check: may be a plugin or tool that is run, not imported</div>
    <h3>Imported, not declared (${d.undeclared.length})</h3>${d.undeclared.slice(0, 12).map((x) => row(x.name, `${x.files.length} file(s) · ${x.zones.join(",")}`, target(x.name, x.files))).join("") || '<div class="k">none</div>'}
    <div class="k">no manifest entry or lock entry matches this import name</div>
    ${lic.counts.length ? `<h3>Licenses (${d.declared.length - lic.unknown} of ${d.declared.length} known)</h3><div class="k">${lic.counts.slice(0, 8).map(([l, n]) => `${esc(l)} ${n}`).join(" · ")}</div>${lic.copyleft.length ? `<div class="k">copyleft family, check obligations: ${[...new Set(lic.copyleft.map((c) => c.license))].map((l) => { const n = lic.copyleft.filter((c) => c.license === l).map((c) => c.name); return `${esc(l)} ×${n.length} (${esc(n.slice(0, 2).join(", "))}${n.length > 2 ? ", …" : ""})`; }).join("; ")}</div>` : ""}<div class="k">only lockfiles carry license text; nothing is looked up online</div>` : ""}
    ${d.notes.map((n) => `<div class="k">${esc(n)}</div>`).join("")}</details>`;
  host.querySelectorAll<HTMLElement>("[data-go]").forEach((e) => (e.onclick = () => ctx.go(e.dataset.go!)));
}

export function initTop10(ctx: UiCtx) {
  const files = ctx.graph.nodes.filter((n) => n.kind === "file" && n.role === "product" && n.risk).sort((a, b) => b.risk!.score - a.risk!.score).slice(0, 10);
  const prev = $("top10").querySelector("details") as HTMLDetailsElement | null;
  const wasOpen = prev ? prev.open : innerHeight >= 740; // open by default when there is room; the user's choice sticks across refreshes
  $("top10").innerHTML = `<details ${wasOpen ? "open" : ""}><summary>Top 10 riskiest product files</summary>${files.map((f, i) => `<div class="row" data-go="${esc(f.id)}"><span>${i + 1}. ${esc(f.path.split("/").slice(-2).join("/"))}</span><b style="color:${levelColor[f.risk!.level]}">${f.risk!.score}</b></div>`).join("")}<button id="tour">▶ tour the top 10</button></details>`;
  $("top10").querySelectorAll<HTMLElement>("[data-go]").forEach((e) => (e.onclick = () => ctx.go(e.dataset.go!)));
  $("tour").onclick = () => ctx.tour();
}

export function initSearch(ctx: UiCtx) {
  type Item = { id: string; label: string; sub: string; key: string };
  const items: Item[] = ctx.graph.nodes.filter((n) => !n.id.startsWith("service:") && (n.kind === "file" || n.kind === "dir" || n.kind === "function" || (n.kind === "external" && n.extCategory !== "stdlib")))
    .map((n) => ({ id: n.id, label: n.kind === "function" ? n.name + "()" : n.kind === "external" ? n.name : n.path, sub: n.kind === "function" ? n.path : n.kind, key: (n.name + " " + n.path).toLowerCase() }));
  // API surface, dependencies and infrastructure are searchable too (all from real analysis)
  const m = ctx.graph.meta, has = (id: string) => ctx.nodeById.has(id);
  const seenRoute = new Set<string>();
  for (const e of m.api ?? []) {
    const label = e.dir === "in" ? (e.kind === "cli" ? e.path : `${e.method ?? ""} ${e.path}`.trim()) : e.host ?? `${e.kind} ${e.path}`.trim(); // outbound queue/publish calls have no host
    const k = `${e.dir}|${label}|${e.file}`; if (seenRoute.has(k) || (e.kind === "cron" && e.dir === "in")) continue; seenRoute.add(k);
    items.push({ id: e.file, label, sub: `${e.dir === "in" ? (e.kind === "cli" ? "cli command" : "route") : "calls out"} · ${e.file.split("/").pop()}:${e.line}`, key: label.toLowerCase() });
  }
  for (const d of m.deps?.declared ?? []) if (d.direct) items.push({ id: has(`ext:thirdparty:${d.name}`) ? `ext:thirdparty:${d.name}` : d.usedBy[0] ?? d.manifest, label: d.name, sub: `dependency${d.version ? " " + d.version : ""} · ${d.usage === "not-seen" ? "no import seen" : d.scope}`, key: d.name.toLowerCase() });
  for (const v of m.env ?? []) { const loc = (v.reads[0] ?? v.declared[0])!; items.push({ id: loc.file, label: v.name, sub: `env · ${loc.file.split("/").pop()}:${loc.line}`, key: v.name.toLowerCase() }); }
  for (const t of m.data?.tables ?? []) { const loc = (t.defined[0] ?? t.refs[0])!; items.push({ id: loc.file, label: t.name, sub: `table · ${loc.file.split("/").pop()}:${loc.line}`, key: t.name }); }
  for (const i of m.infra ?? []) items.push({ id: i.file, label: i.name, sub: `${i.kind} · ${i.file.split("/").pop()}:${i.line}`, key: i.name.toLowerCase() });
  const input = $<HTMLInputElement>("search"), box = $("results");
  let cur: Item[] = [];
  const run = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) { box.style.display = "none"; return; }
    const rank = (i: Item) => (i.key.startsWith(q) ? 0 : i.key.split(/[\s/._-]/).some((w) => w.startsWith(q)) ? 1 : i.key.includes(q) ? 2 : 9) + (i.sub === "function" ? 0.5 : 0);
    cur = items.map((i) => [i, rank(i)] as const).filter(([, r]) => r < 9).sort((a, b) => a[1] - b[1] || a[0].label.length - b[0].label.length).slice(0, 12).map(([i]) => i);
    box.style.display = cur.length ? "block" : "none";
    box.innerHTML = cur.map((i, k) => `<div class="row" data-k="${k}"><span>${esc(i.label)}</span><i>${esc(i.sub)}</i></div>`).join("");
    box.querySelectorAll<HTMLElement>("[data-k]").forEach((e) => (e.onclick = () => { ctx.go(cur[+e.dataset.k!].id); box.style.display = "none"; }));
  };
  input.oninput = run;
  input.onkeydown = (e) => { if (e.key === "Enter" && cur[0]) { ctx.go(cur[0].id); box.style.display = "none"; input.blur(); } if (e.key === "Escape") { box.style.display = "none"; input.blur(); } };
  if (!(window as any).__slashBound) { (window as any).__slashBound = true; addEventListener("keydown", (e) => { if (e.key === "/" && document.activeElement !== $("search")) { e.preventDefault(); $("search").focus(); } }); }
}

export function initFilters(ctx: UiCtx) {
  const g = ctx.graph;
  const langs = Object.keys(g.meta.languages).sort();
  const authors = [...new Set(g.nodes.flatMap((n) => n.owners?.map((o) => o.name) ?? []))].sort();
  const sel = (id: string, opts: [string, string][]) => `<select id="${id}">${opts.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("")}</select>`;
  $("filters").innerHTML = `<details><summary>Filters &amp; color</summary>
    <div class="frow">language ${sel("f-lang", [["", "all"], ...langs.map((l) => [l, l] as [string, string])])}</div>
    <div class="frow">risk ${sel("f-risk", [["all", "all"], ["watch", "watch and above"], ["high", "high and above"]])}</div>
    <div class="frow">changed ${sel("f-recent", [["0", "any time"], ["3", "last 3 days"], ["7", "last 7 days"], ["14", "last 14 days"]])}</div>
    <div class="frow">author ${sel("f-author", [["", "anyone"], ...authors.map((a) => [a, a] as [string, string])])}</div>
    <div class="frow">color by ${sel("f-color", [["zone", "subsystem / zone"], ["owner", "ownership (top author)"], ["churn", "churn (recent commits)"], ["language", "language"], ["structure", "structure (cycles, duplicates, orphans, hubs)"], ["hotspot", "hotspots (churn × complexity)"], ["changed", "uncommitted changes (vs HEAD)"]])}</div></details>`;
  const apply = () => ctx.setFilter({ lang: $<HTMLSelectElement>("f-lang").value, risk: $<HTMLSelectElement>("f-risk").value as Filter["risk"], recent: +$<HTMLSelectElement>("f-recent").value, author: $<HTMLSelectElement>("f-author").value });
  for (const id of ["f-lang", "f-risk", "f-recent", "f-author"]) $(id).onchange = apply;
  $("f-color").onchange = () => ctx.setColorMode($<HTMLSelectElement>("f-color").value as ColorMode);
}

/** Top-down minimap of the whole world; click to move the camera target. */
export function initMinimap(ctx: UiCtx, colorOf: (n: GraphNode) => string, moveTo: (x: number, z: number) => void) {
  const cv = $<HTMLCanvasElement>("minimap"), c = cv.getContext("2d")!;
  const W = ctx.layout.world.bounds, sc = Math.min(cv.width / W.w, cv.height / W.d);
  const X = (x: number) => (x - W.x) * sc, Z = (z: number) => (z - W.z) * sc;
  const base = document.createElement("canvas"); base.width = cv.width; base.height = cv.height;
  const b = base.getContext("2d")!;
  for (const [id, e] of Object.entries(ctx.layout.entries)) {
    if (e.kind === "zone") { b.strokeStyle = "rgba(140,170,255,.35)"; b.strokeRect(X(e.rect.x), Z(e.rect.z), e.rect.w * sc, e.rect.d * sc); }
    if (e.kind === "building") { const n = ctx.nodeById.get(id)!; b.fillStyle = colorOf(n); b.globalAlpha = 0.85; b.fillRect(X(e.rect.x), Z(e.rect.z), Math.max(1, e.rect.w * sc), Math.max(1, e.rect.d * sc)); b.globalAlpha = 1; }
  }
  b.fillStyle = "rgba(160,140,255,.5)";
  for (const i of ctx.layout.world.islands) b.fillRect(X(i.rect.x), Z(i.rect.z), i.rect.w * sc, i.rect.d * sc);
  cv.style.cursor = "pointer"; cv.title = "click to fly there";
  cv.onclick = (e) => { const r = cv.getBoundingClientRect(); moveTo(W.x + ((e.clientX - r.left) * (cv.width / r.width)) / sc, W.z + ((e.clientY - r.top) * (cv.height / r.height)) / sc); };
  return (cam: { x: number; z: number }, target: { x: number; z: number }, view?: { x: number; z: number }[]) => {
    c.clearRect(0, 0, cv.width, cv.height); c.drawImage(base, 0, 0);
    if (view?.length) { // viewport: what the camera currently sees
      c.beginPath(); view.forEach((p, i) => (i ? c.lineTo(X(p.x), Z(p.z)) : c.moveTo(X(p.x), Z(p.z)))); c.closePath();
      c.fillStyle = "rgba(255,255,255,.10)"; c.fill(); c.strokeStyle = "rgba(255,255,255,.9)"; c.lineWidth = 1.2; c.stroke();
    }
    c.strokeStyle = "#fff"; c.lineWidth = 1.5; c.beginPath(); c.moveTo(X(cam.x), Z(cam.z)); c.lineTo(X(target.x), Z(target.z)); c.stroke();
    c.fillStyle = "#fff"; c.beginPath(); c.arc(X(target.x), Z(target.z), 3, 0, 7); c.fill();
  };
}

/** Trace tab: pick an entry point (route, handler, CLI main, job), then watch a pulse follow its recorded call sites. */
export function initTrace(ctx: UiCtx) {
  const host = document.getElementById("trace"); if (!host) return;
  const tr = ctx.graph.meta.trace, tracer = ctx.tracer;
  if (!tr || !tr.entries.length || !tracer) { host.innerHTML = ""; return; }
  let active = -1, info = { functions: 0, files: 0, capped: false };
  const KIND: Record<string, string> = { http: "HTTP", handler: "handler", cli: "CLI", cron: "job", main: "main" };
  const glyph = (h: Hop) => (h.kind === "exact" ? "→" : h.kind === "inferred" ? "⇢" : h.kind === "external" ? "⇗" : "?");
  const render = () => {
    const st = tracer.state, hops = tracer.hops();
    const entryRows = tr.entries.map((e, i) => `<div class="row${i === active ? " on" : ""}${e.start ? "" : " off"}" data-e="${i}" title="${esc(e.why)}"><span><b>${esc(KIND[e.kind] ?? e.kind)}</b> ${esc(e.label)}</span><i class="k">${esc(e.file.split("/").pop()!)}:${e.line}${e.start ? (e.confidence === "inferred" ? " · inferred" : "") : " · not traceable"}</i></div>`).join("");
    let player = "";
    if (active >= 0 && hops.length) {
      const cur = hops[Math.max(0, st.index)];
      const crumb = cur ? [...cur.path, ...(cur.kind === "exact" || cur.kind === "inferred" ? [nameOf(cur.to ?? "")] : [])].map((n) => esc(n)).join(" › ") : "";
      player = `<div class="tracebar"><button data-a="first" title="restart">⏮</button><button data-a="prev" title="previous hop">◀</button><button data-a="play" title="play / pause (Space)">${st.playing ? "⏸" : "▶"}</button><button data-a="next" title="next hop">▶|</button>
        <select data-a="speed" title="speed">${[0.5, 1, 2, 4].map((v) => `<option value="${v}" ${v === st.speed ? "selected" : ""}>${v}×</option>`).join("")}</select><button data-a="stop" title="clear the trace">✕</button></div>
        <div class="k">hop ${st.index + 1} / ${hops.length} · ${info.functions} functions in ${info.files} files${info.capped ? " · capped (long trace)" : ""}</div>
        <div class="crumb">${crumb}</div>
        <div class="hops">${hops.map((h) => `<div class="row hop ${h.kind}${h.i === st.index ? " on" : ""}${h.i > st.index ? " later" : ""}" data-h="${h.i}" style="padding-left:${6 + h.depth * 10}px" title="${esc(h.why)}"><span>${glyph(h)} ${esc(h.name)}${h.repeat ? " <i class=k>(seen)</i>" : ""}${h.kind === "unknown" ? " <i class=k>unknown</i>" : h.kind === "inferred" ? " <i class=k>inferred</i>" : h.kind === "external" ? ` <i class=k>${esc((h.ext ?? "").replace(/^ext:\w+:/, ""))}</i>` : ""}</span><i class="k">${esc(h.fromFile.split("/").pop()!)}:${h.line}</i></div>`).join("")}</div>
        <div class="k">solid = named in the source and resolved · dashed violet = inferred (receiver type unknown) · "?" = cannot be followed statically (computed or ambiguous). Library and builtin calls are not hops.</div>`;
    }
    host.innerHTML = `<details open><summary>Request trace (${tr.entries.length} entry points)</summary>
      <div class="k">Pick an entry point. A pulse follows its recorded call sites through the city; everything else dims. Static analysis: dynamic dispatch is shown as unknown, never guessed.</div>
      ${entryRows}${player}</details>`;
    host.querySelectorAll<HTMLElement>("[data-e]").forEach((e) => (e.onclick = () => {
      const i = +e.dataset.e!, en = tr.entries[i]; if (!en.start) return;
      active = i; const x = expandTrace(tr, en); info = { functions: x.functions, files: x.files, capped: x.capped };
      tracer.show(x.hops); if (x.hops.length) tracer.play();
    }));
    host.querySelectorAll<HTMLElement>("[data-h]").forEach((e) => (e.onclick = () => tracer.seek(+e.dataset.h!)));
    host.querySelectorAll<HTMLElement>("button[data-a]").forEach((b) => (b.onclick = () => { const a = b.dataset.a; if (a === "play") tracer.toggle(); else if (a === "next") tracer.step(1); else if (a === "prev") tracer.step(-1); else if (a === "first") tracer.restart(); else if (a === "stop") { active = -1; tracer.clear(); } }));
    const sp = host.querySelector<HTMLSelectElement>("select[data-a=speed]"); if (sp) sp.onchange = () => tracer.setSpeed(+sp.value);
    { const on = host.querySelector<HTMLElement>(".hop.on"), box = host.querySelector<HTMLElement>(".hops"); if (on && box) box.scrollTop = Math.max(0, on.offsetTop - box.clientHeight / 2); } // scroll the hop list only, not the whole panel
  };
  tracer.onChange(render);
  render();
}
