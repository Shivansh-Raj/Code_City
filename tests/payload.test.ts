import { expect, it } from "vitest";
import { PAYLOAD_NODE_LIMIT, slimGraph } from "../src/payload.js";
import type { Graph } from "../src/types.js";

it("leaves small graphs alone and caps functions per file on huge ones", () => {
  const mk = (nf: number, per: number) => {
    const nodes: any[] = [];
    for (let f = 0; f < nf; f++) { nodes.push({ id: `f${f}`, kind: "file", metrics: {} }); for (let i = 0; i < per; i++) nodes.push({ id: `f${f}#g${i}`, kind: "function", parent: `f${f}`, metrics: { complexity: i } }); }
    return { nodes, issues: [], edges: [], meta: { notes: [] } } as unknown as Graph;
  };
  const small = mk(10, 5); expect(slimGraph(small)).toBe(small);
  const big = mk(Math.ceil(PAYLOAD_NODE_LIMIT / 20), 20), slim = slimGraph(big);
  expect(slim.nodes.filter((n) => n.kind === "file").length).toBe(Math.ceil(PAYLOAD_NODE_LIMIT / 20));
  expect(slim.nodes.filter((n) => n.parent === "f0").length).toBe(6);
  expect(slim.nodes.find((n) => n.id === "f0#g19")).toBeTruthy(); // most complex kept
  expect(slim.meta.notes.at(-1)).toMatch(/trimmed/);
});
