import { afterAll, describe, expect, it } from "vitest";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { makeRepo, rm } from "./helpers.js";

const dirs: string[] = [];
afterAll(() => dirs.forEach(rm));
const analyze = (files: Record<string, string>) => { const d = makeRepo(files); dirs.push(d); const a = new RepoAnalyzer(d); a.refresh(); return a.build(); };
const pad = "\n".repeat(0);

const FILES = {
  "app/__init__.py": "",
  "app/web.py": "from app.service import handle, Svc\nimport app.util as u\nimport requests\n\n@app.get('/items')\ndef list_items():\n    r = handle(1)\n    u.clean(r)\n    Svc().run()\n    requests.get('http://x')\n    fns[0](r)\n    return r\n",
  "app/service.py": "from app.util import clean\n\nclass Svc:\n    def __init__(self):\n        self.n = 1\n    def run(self):\n        return self.helper()\n    def helper(self):\n        return 2\n\ndef handle(x):\n    return clean(x)\n",
  "app/util.py": "def clean(v):\n    return v\n",
  "app/main.py": "from app.web import list_items\n\nif __name__ == '__main__':\n    list_items()\n",
};

describe("call graph and entry points", () => {
  const g = analyze(FILES);
  const t = g.meta.trace!;
  const calls = (id: string) => t.calls[id] ?? [];

  it("resolves calls through imports, module aliases, constructors and self", () => {
    const c = calls("app/web.py#list_items");
    expect(c.find((x) => x.name === "handle")).toMatchObject({ kind: "exact", to: "app/service.py#handle", line: 7 });
    expect(c.find((x) => x.name === "u.clean")).toMatchObject({ kind: "exact", to: "app/util.py#clean" });
    expect(c.find((x) => x.name === "Svc")).toMatchObject({ kind: "exact", to: "app/service.py#Svc.__init__" });
    expect(calls("app/service.py#Svc.run").find((x) => x.name === "self.helper")).toMatchObject({ kind: "inferred", to: "app/service.py#Svc.helper" });
    expect(calls("app/service.py#handle")[0]).toMatchObject({ kind: "exact", to: "app/util.py#clean" });
  });

  it("marks external calls and computed callees, and never invents a target", () => {
    const c = calls("app/web.py#list_items");
    expect(c.find((x) => x.name === "requests.get")).toMatchObject({ kind: "external", ext: "ext:thirdparty:requests" });
    const dyn = c.find((x) => x.name === "<computed>")!;
    expect(dyn.kind).toBe("unknown");
    expect(dyn.to).toBeUndefined();
    expect(c.every((x) => x.kind !== "exact" || x.to)).toBe(true);
  });

  it("finds entry points: decorated route and __main__ guard", () => {
    const route = t.entries.find((e) => e.kind === "http")!;
    expect(route).toMatchObject({ label: "GET /items", start: "app/web.py#list_items" });
    const main = t.entries.find((e) => e.kind === "main")!;
    expect(main.start).toBe("app/main.py#<module>");
    expect(calls(main.start!)[0]).toMatchObject({ name: "list_items", kind: "exact", to: "app/web.py#list_items" });
  });
});

import { expandTrace } from "../src/trace.js";
describe("expandTrace", () => {
  const g = analyze(FILES);
  const t = g.meta.trace!;
  it("walks from the route through service and util in source order, with a breadcrumb", () => {
    const e = t.entries.find((x) => x.kind === "http")!;
    const x = expandTrace(t, e);
    const names = x.hops.map((h) => h.name);
    expect(names.slice(0, 3)).toEqual(["handle", "clean", "u.clean"]);
    expect(x.hops[1].path).toEqual(["list_items", "handle"]);
    expect(x.hops.find((h) => h.kind === "unknown")!.to).toBeNull();
    expect(x.hops.find((h) => h.kind === "external")!.ext).toBe("ext:thirdparty:requests");
    expect(x.hops.find((h) => h.name === "u.clean")!.repeat).toBe(true); // clean was already walked via handle
  });
  it("starts module-level traces at the guard line", () => {
    const e = t.entries.find((x) => x.kind === "main")!;
    expect(expandTrace(t, e).hops[0]).toMatchObject({ name: "list_items", depth: 0 });
  });
  it("does not loop on recursion and respects the hop cap", () => {
    const r = analyze({ "a.py": "def a():\n    b()\ndef b():\n    a()\n\nif __name__ == '__main__':\n    a()\n" }).meta.trace!;
    const e = r.entries.find((x) => x.kind === "main")!;
    const x = expandTrace(r, e);
    expect(x.hops.length).toBeLessThanOrEqual(4);
    expect(expandTrace(r, e, 1).capped).toBe(true);
  });
});
