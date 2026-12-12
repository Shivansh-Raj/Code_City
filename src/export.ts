import fs from "node:fs";
import path from "node:path";
import type { Graph } from "./types.js";
import type { Layout } from "./layout/layout.js";

/**
 * Single-file shareable city: the built web client, its script and style inlined, plus the graph and layout as data.
 * The absolute repo path is replaced by the folder name; secret values never exist in the graph (see analyzer/secrets.ts).
 */
export function buildStaticHtml(graph: Graph, layout: Layout, distDir: string): string {
  const htmlPath = path.join(distDir, "index.html");
  if (!fs.existsSync(htmlPath)) throw new Error(`web client not built (${htmlPath} missing): run npm run build:web`);
  let html = fs.readFileSync(htmlPath, "utf8");
  const safeGraph: Graph = { ...graph, meta: { ...graph.meta, root: path.basename(graph.meta.root) } };
  const json = JSON.stringify({ graph: safeGraph, layout }).replace(/</g, "\\u003c").split(String.fromCharCode(0x2028)).join("\\u2028").split(String.fromCharCode(0x2029)).join("\\u2029");
  const inline = (re: RegExp, wrap: (body: string) => string) => {
    html = html.replace(re, (_m, src: string) => wrap(fs.readFileSync(path.join(distDir, src.replace(/^\//, "")), "utf8").replace(/<\/script/gi, "<\\/script")));
  };
  inline(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/, (b) => `<script type="module">${b}</script>`);
  inline(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/, (b) => `<style>${b}</style>`);
  if (/(?:src|href)="\/assets\//.test(html)) throw new Error("static export: an asset reference was not inlined");
  return html.replace("<head>", `<head><script>window.__STATIC=${json}</script>`);
}
