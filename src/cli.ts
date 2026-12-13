#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { RepoAnalyzer } from "./analyzer/analyze.js";
import { LiveCity } from "./live/live.js";
import { loadConfig } from "./config.js";
import { startServer } from "./server.js";
import { buildStaticHtml } from "./export.js";
import { initTreeSitter } from "./analyzer/treesitter.js";
import { resolveTarget } from "./resolve.js";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
if (args[0] === "home" || !args.some((a) => !a.startsWith("--"))) {
  // no repo given: start the home page (saved cities + build a city from another repo)
  if (args[0] === "home") args.shift();
  const { startHome } = await import("./home.js");
  const pa = args.find((a) => a.startsWith("--port="));
  const h = await startHome(pa ? Number(pa.split("=")[1]) : 4173);
  console.error(`[code-city] home page at ${h.url}`);
  if (!args.includes("--no-open")) spawn(process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open", process.platform === "win32" ? ["/c", "start", h.url] : [h.url], { stdio: "ignore", detached: true }).unref();
  process.on("SIGINT", () => h.close().finally(() => process.exit(0))); process.on("SIGTERM", () => h.close().finally(() => process.exit(0)));
  await new Promise(() => {});
}
const analyzeOnly = args[0] === "analyze";
const exportMode = args[0] === "export";
if (analyzeOnly || exportMode) args.shift();
const outArg = args.find((a) => a.startsWith("--out="));
const noOpen = args.includes("--no-open");
const portArg = args.find((a) => a.startsWith("--port="));
const target = args.find((a) => !a.startsWith("--"));
if (!target) { console.error("usage: code-city [analyze|export]  <repo-path | name | owner/name | github-url> [--no-open] [--no-watch] [--port=4173] [--out=file.html (export)]"); process.exit(2); }

const log = (m: string) => console.error(`[code-city] ${m}`);
const t0 = Date.now();
const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let root: string;
try { const r = resolveTarget(target, { cloneDir: path.join(projectDir, "target") }); root = r.root; log(r.note); } catch (e) { console.error(`[code-city] ${(e as Error).message}`); process.exit(2); }
await initTreeSitter(); // WASM syntax-tree grammars for JS/TS/Go/Java/Rust/C/C++/Ruby/PHP/C#/shell (falls back to regex if unavailable)
const cfg = loadConfig(root, log);
const city = new LiveCity(new RepoAnalyzer(root, { config: cfg, log }), 350, log);
city.init();
const { graph, layout } = city;
const outDir = path.resolve(".cache", graph.meta.repo);
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "graph.json"), JSON.stringify(graph));
fs.writeFileSync(path.join(outDir, "meta.json"), JSON.stringify({ root, files: graph.nodes.filter((n) => n.kind === "file").length }));
fs.writeFileSync(path.join(outDir, "layout.json"), JSON.stringify(layout));
const kinds: Record<string, number> = {};
for (const n of graph.nodes) kinds[n.kind] = (kinds[n.kind] ?? 0) + 1;
log(`analyzed in ${Date.now() - t0}ms: ${JSON.stringify(kinds)} edges=${graph.edges.length} issues=${graph.issues.length} unparsable=${graph.meta.unparsable.length}`);
log(`layout: ${JSON.stringify(layout.stats)} -> ${outDir}`);

if (exportMode) {
  const out = path.resolve(outArg ? outArg.slice(6) : path.join(outDir, "city.html"));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buildStaticHtml(graph, layout, path.join(projectDir, "web/dist")));
  log(`static city written: ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB) - open it in a browser, no server needed`);
} else if (!analyzeOnly) {
  const { url } = await startServer(city, portArg ? Number(portArg.split("=")[1]) : 4173, { home: args.find((a) => a.startsWith("--home="))?.slice(7) });
  if (!args.includes("--no-watch")) { await city.start(); city.on("update", (u) => log(`live update #${u.seq}: +${u.files.added.length} ~${u.files.changed.length} -${u.files.removed.length} (${u.took.analyzeMs}ms)`)); log("watching for changes"); }
  log(`city is live at ${url}`);
  if (!noOpen) spawn(process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open", process.platform === "win32" ? ["/c", "start", url] : [url], { stdio: "ignore", detached: true }).unref();
}
