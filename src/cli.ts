#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { analyzeRepo } from "./analyzer/analyze.js";
import { loadConfig } from "./config.js";
import { computeLayout } from "./layout/layout.js";
import { startServer } from "./server.js";

const args = process.argv.slice(2);
const analyzeOnly = args[0] === "analyze";
if (analyzeOnly) args.shift();
const noOpen = args.includes("--no-open");
const portArg = args.find((a) => a.startsWith("--port="));
const target = args.find((a) => !a.startsWith("--"));
if (!target) { console.error("usage: code-city [analyze] <repo-path> [--no-open] [--port=4173]"); process.exit(2); }

const log = (m: string) => console.error(`[code-city] ${m}`);
const t0 = Date.now();
const root = path.resolve(target);
const cfg = loadConfig(root, log);
const graph = analyzeRepo(root, { config: cfg, log });
const layout = computeLayout(graph, cfg.height, cfg.layout.roleScale);
const outDir = path.resolve(".cache", graph.meta.repo);
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "graph.json"), JSON.stringify(graph));
fs.writeFileSync(path.join(outDir, "layout.json"), JSON.stringify(layout));
const kinds: Record<string, number> = {};
for (const n of graph.nodes) kinds[n.kind] = (kinds[n.kind] ?? 0) + 1;
log(`analyzed in ${Date.now() - t0}ms: ${JSON.stringify(kinds)} edges=${graph.edges.length} issues=${graph.issues.length} unparsable=${graph.meta.unparsable.length}`);
log(`layout: ${JSON.stringify(layout.stats)} -> ${outDir}`);

if (!analyzeOnly) {
  const { url } = await startServer({ graph, layout }, portArg ? Number(portArg.split("=")[1]) : 4173);
  log(`city is live at ${url}`);
  if (!noOpen) spawn(process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open", process.platform === "win32" ? ["/c", "start", url] : [url], { stdio: "ignore", detached: true }).unref();
}
