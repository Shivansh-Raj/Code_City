import type { Graph, GraphNode } from "../../src/types";

/* Color language (documented in the legend):
 *   hue      = zone / subsystem (cool blues, teals, violets)
 *   amber/red = RISK and DAMAGE only
 *   outer island: teal = runtime systems, violet = third-party packages, grey = stdlib */
const ROLE_COLOR: Record<string, string> = { product: "#38bdf8", tests: "#34d399" };
const AUX_COLORS = ["#a78bfa", "#94a3b8", "#7dd3fc", "#c4b5fd", "#cbd5e1", "#93c5fd"];
// Wider hue spread (sky, violet, teal, lilac, mint, indigo, cyan, purple, sea-green, periwinkle ...) so neighbouring subsystems are told apart.
// Never amber/orange/red (risk) or hot pink/magenta (import cycles); ordered so consecutive services differ strongly.
export const SERVICE_HUES = ["#38bdf8", "#a78bfa", "#2dd4bf", "#d8b4fe", "#60a5fa", "#6ee7b7", "#818cf8", "#22d3ee", "#c084fc", "#34d399", "#93c5fd", "#14b8a6", "#7c83ff", "#86efac"];
export const EXT_COLORS = { system: "#2dd4bf", thirdparty: "#a78bfa", stdlib: "#64748b" } as const;
export const CYCLE_ROAD = "#ff4fd8"; // import cycle (same hue as the structure color mode)
export const UNDECLARED_CHIP = "#f5f3ff"; // third-party package imported but not declared in any manifest
export const ROAD_COLORS = { product: "#67e8f9", tests: "#34d399", aux: "#a78bfa" } as const;

export function zoneColors(g: Graph): Map<string, string> {
  const m = new Map<string, string>();
  let i = 0;
  for (const z of g.meta.zones) m.set(z.id, ROLE_COLOR[z.role] ?? AUX_COLORS[i++ % AUX_COLORS.length]);
  return m;
}

export function nodeColor(n: GraphNode, g: Graph, zc: Map<string, string>): string {
  if (n.role === "product" && n.service) {
    const i = g.meta.services.indexOf(n.service);
    if (i >= 0) return SERVICE_HUES[i % SERVICE_HUES.length];
  }
  return zc.get(n.zone ?? "") ?? "#64748b";
}

/** Risk colors are shared GPU uniforms so one switch recolors windows, heat-map, beacons and outlines. Amber/red are reserved for risk. */
import * as THREE_ from "three";
export const riskPalette = {
  uWatch: { value: new THREE_.Color(1.0, 0.60, 0.12) }, uHigh: { value: new THREE_.Color(1.0, 0.16, 0.10) },
  css: { watch: "#ffa01f", high: "#ff2a1a" }, edge: { watch: "#ffb020", high: "#ff6a1a", critical: "#ff2a1a" },
};
/** Okabe-Ito-based pair that stays distinguishable with red-green color blindness (risk is also shown by lean, beacons and numbers). */
export function setColorBlindSafe(on: boolean) {
  const w = on ? "#f0e442" : "#ff9a1f", h = on ? "#ff3fa4" : "#ff2a1a";
  riskPalette.uWatch.value.set(w); riskPalette.uHigh.value.set(h);
  riskPalette.css = { watch: on ? "#f0e442" : "#ffa01f", high: on ? "#ff3fa4" : "#ff2a1a" };
  riskPalette.edge = on ? { watch: "#f0e442", high: "#ff3fa4", critical: "#ff3fa4" } : { watch: "#ffb020", high: "#ff6a1a", critical: "#ff2a1a" };
  document.documentElement.style.setProperty("--watch", riskPalette.css.watch); document.documentElement.style.setProperty("--high", riskPalette.css.high);
}
