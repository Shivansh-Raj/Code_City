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

import { beforeAll as beforeAllTs } from "vitest";
import { initTreeSitter } from "../src/analyzer/treesitter.js";

describe("JS/TS call graph", () => {
  let t: NonNullable<ReturnType<typeof analyze>["meta"]["trace"]>;
  beforeAllTs(async () => {
    expect(await initTreeSitter()).toBe(true);
    t = analyze({
    "package.json": '{"name":"x","dependencies":{"express":"4"}}',
    "src/server.ts": "import express from 'express';\nimport { handle } from './service';\nimport * as util from './util';\nconst app = express();\napp.get('/items', async (req, res) => { const r = handle(1); util.clean(r); fns[0](r); res.json(r); });\nclass Box { run() { return this.help(); } help() { return 1; } }\n",
    "src/service.ts": "import { clean } from './util';\nexport function handle(x: number) { return clean(x); }\n",
    "src/util.ts": "export function clean(v: number) { return v; }\n",
    }).meta.trace!;
  });
  it("resolves named imports, namespace imports and this-calls; marks computed and external calls", () => {
    const route = t.entries.find((e) => e.kind === "http")!;
    expect(route.label).toBe("GET /items");
    const cs = t.calls[route.start!];
    expect(cs.find((c) => c.name === "handle")).toMatchObject({ kind: "exact", to: "src/service.ts#handle" });
    expect(cs.find((c) => c.name === "util.clean")).toMatchObject({ kind: "exact", to: "src/util.ts#clean" });
    expect(cs.find((c) => c.name === "<computed>")?.kind).toBe("unknown");
    expect(t.calls["src/server.ts#run"].find((c) => c.name === "this.help")).toMatchObject({ kind: "inferred", to: "src/server.ts#help" });
    expect(t.calls["src/server.ts#<module>"].find((c) => c.name === "express")).toMatchObject({ kind: "external", ext: "ext:thirdparty:express" });
    expect(expandTrace(t, route).hops.map((h) => h.name).slice(0, 3)).toEqual(["handle", "clean", "util.clean"]);
  });
});
