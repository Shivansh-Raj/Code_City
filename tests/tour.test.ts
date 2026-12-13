import { describe, expect, it } from "vitest";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { buildTour } from "../src/tour.js";
import { makeRepo, rm } from "./helpers.js";

describe("guided tour", () => {
  it("builds stops only from measured findings, each pointing at a real node", () => {
    const repo = makeRepo({
      "app/a.py": "from app import b\ndef f():\n    return b.g()\n", "app/b.py": "from app import a\ndef g():\n    return 1\n", "app/__init__.py": "",
      "app/c.py": "from app import b\n", "app/d.py": "import requests\nfrom app import b\n", "requirements.txt": "flask\n",
    });
    try {
      const a = new RepoAnalyzer(repo); a.refresh(); const g = a.build();
      const stops = buildTour(g);
      const ids = new Set(g.nodes.map((n) => n.id));
      expect(stops.length).toBeGreaterThan(2);
      for (const s of stops) { expect(ids.has(s.id)).toBe(true); expect(s.text.length).toBeGreaterThan(10); }
      expect(stops.some((s) => s.title === "Import cycle")).toBe(true);
      expect(stops.some((s) => s.title === "Undeclared package" && /requests/.test(s.text))).toBe(true);
      expect(new Set(stops.map((s) => s.id)).size).toBe(stops.length);
    } finally { rm(repo); }
  });
});
