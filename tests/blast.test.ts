import { describe, expect, it } from "vitest";
import { blastRadius } from "../src/blast.js";
import type { Graph } from "../src/types.js";

const file = (id: string, role: "product" | "tests" | "aux" = "product") => ({ id, kind: "file", role, metrics: {} }) as never;
const imp = (from: string, to: string) => ({ from, to, kind: "import", weight: 1, confidence: "detected", evidence: [] }) as never;

describe("blastRadius", () => {
  const g = { nodes: [file("a"), file("b"), file("c"), file("d"), file("t", "tests")], edges: [imp("b", "a"), imp("c", "b"), imp("d", "c"), imp("a", "d"), imp("t", "a")] } as unknown as Graph;
  it("follows importers transitively, is cycle safe, and splits product from tests", () => {
    const r = blastRadius(g, "a");
    expect(r.direct.sort()).toEqual(["b", "t"]);
    expect(r.transitive.sort()).toEqual(["c", "d"]);
    expect(r.product).toBe(3); expect(r.tests).toBe(1); expect(r.depth).toBe(3);
  });
  it("is empty for a file nobody imports", () => {
    const r = blastRadius({ nodes: [file("x")], edges: [] } as unknown as Graph, "x");
    expect(r.direct).toEqual([]); expect(r.depth).toBe(0);
  });
});
