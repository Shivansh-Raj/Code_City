#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { analyzeRepo } from "./analyzer/analyze.js";

const args = process.argv.slice(2);
const cmd = args[0] === "analyze" ? args.shift() : "serve";
const target = args[0];
if (!target) { console.error("usage: code-city [analyze] <repo-path>"); process.exit(2); }

const t0 = Date.now();
const graph = analyzeRepo(target, { log: (m) => console.error(`[analyze] ${m}`) });
const outDir = path.resolve(".cache", graph.meta.repo);
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "graph.json"), JSON.stringify(graph));
const kinds: Record<string, number> = {};
for (const n of graph.nodes) kinds[n.kind] = (kinds[n.kind] ?? 0) + 1;
console.error(`[analyze] done in ${Date.now() - t0}ms: ${JSON.stringify(kinds)}, edges=${graph.edges.length}, issues=${graph.issues.length}, unparsable=${graph.meta.unparsable.length}`);
console.error(`[analyze] wrote ${path.join(outDir, "graph.json")}  (cmd=${cmd})`);
