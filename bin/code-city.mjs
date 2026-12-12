#!/usr/bin/env node
// code-city <repo-path | name | owner/name | github-url> [--no-open] [--no-watch] [--port=4173]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (!fs.existsSync(path.join(root, "node_modules"))) { console.error("[code-city] run `npm install` in " + root + " first"); process.exit(1); }
if (!fs.existsSync(path.join(root, "web/dist/index.html"))) {
  console.error("[code-city] building the web client (first run)…");
  const r = spawnSync("npx", ["vite", "build", "--config", "web/vite.config.ts"], { cwd: root, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
const { register } = await import("tsx/esm/api");
register();
await import(path.join(root, "src/cli.ts"));
