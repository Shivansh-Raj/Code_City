import type { Graph, GraphNode } from "../../src/types";

/* Color language (documented in the legend):
 *   hue      = zone / subsystem (cool blues, teals, violets)
 *   amber/red = RISK and DAMAGE only
 *   outer island: teal = runtime systems, violet = third-party packages, grey = stdlib */
const ROLE_COLOR: Record<string, string> = { product: "#38bdf8", tests: "#34d399" };
const AUX_COLORS = ["#a78bfa", "#94a3b8", "#7dd3fc", "#c4b5fd", "#cbd5e1", "#93c5fd"];
export const SERVICE_HUES = ["#38bdf8", "#22d3ee", "#60a5fa", "#2dd4bf", "#818cf8", "#67e8f9", "#38bdf8", "#5eead4", "#7dd3fc", "#a5b4fc", "#06b6d4"];
export const EXT_COLORS = { system: "#2dd4bf", thirdparty: "#a78bfa", stdlib: "#64748b" } as const;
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
