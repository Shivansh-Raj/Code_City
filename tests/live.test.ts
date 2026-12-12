import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { LiveCity } from "../src/live/live.js";
import { applyGraphDiff, diffGraphs } from "../src/live/diff.js";
import { startServer } from "../src/server.js";
import { commitAll, initGit, makeRepo, rm } from "./helpers.js";

const dirs: string[] = [];
afterAll(() => dirs.forEach(rm));
const branchy = (n: number) => `def f(x):\n${Array.from({ length: n }, (_, i) => `    if x == ${i}:\n        return ${i}\n`).join("")}    return 0\n`;
function fixture() {
  const files: Record<string, string> = { "tests/test_a.py": "from app.core import f\n", "README.md": "hi\n" };
  for (let i = 0; i < 12; i++) files[`app/sub${i % 3}/m${i}.py`] = `from app.core import f\n${branchy(1 + (i % 3))}`;
  files["app/core.py"] = "def f():\n    return 1\n";
  files["app/__init__.py"] = "";
  const d = makeRepo(files); dirs.push(d); initGit(d); commitAll(d, "init");
  return d;
}
const write = (root: string, rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
const make = (root: string) => { const c = new LiveCity(new RepoAnalyzer(root)); c.init(); return c; };
// mtime has coarse resolution on some filesystems: bump it explicitly so edits are always seen
const touch = (root: string, rel: string) => { const t = new Date(Date.now() + 2000 + Math.random() * 1000); fs.utimesSync(path.join(root, rel), t, t); };

describe("incremental analysis", () => {
  it("re-parses only changed files and the result equals a from-scratch analysis", () => {
    const root = fixture(), city = make(root);
    write(root, "app/sub0/m0.py", `from app.core import f\n${branchy(14)}`); touch(root, "app/sub0/m0.py");
    const upd = city.update()!;
    expect(upd.files).toEqual({ added: [], changed: ["app/sub0/m0.py"], removed: [] });
    const fresh = new LiveCity(new RepoAnalyzer(root)); fresh.init();
    const strip = (g: any) => JSON.stringify([g.nodes, g.edges, g.issues]);
    expect(strip(city.graph)).toBe(strip(fresh.graph)); // incremental == full rebuild
    expect(city.graph.nodes.find((n) => n.id === "app/sub0/m0.py")!.metrics.complexity).toBe(15);
  });
  it("returns null when nothing changed", () => { expect(make(fixture()).update()).toBeNull(); });
  it("detects added and deleted files, new damage (issues) and risk changes", () => {
    const root = fixture(), city = make(root);
    const before = city.graph.nodes.find((n) => n.id === "app/sub1/m1.py")!.risk!.score;
    write(root, "app/sub1/m1.py", `from app.nothere import x\n${branchy(30)}`); touch(root, "app/sub1/m1.py");
    write(root, "app/sub1/new.py", "def g():\n    return 2\n");
    fs.rmSync(path.join(root, "app/sub2/m2.py"));
    const u = city.update()!;
    expect(u.files.added).toEqual(["app/sub1/new.py"]);
    expect(u.files.removed).toEqual(["app/sub2/m2.py"]);
    const n = u.notes;
    expect(n.find((x) => x.id === "app/sub1/new.py")?.what).toBe("added");
    expect(n.find((x) => x.id === "app/sub2/m2.py")?.what).toBe("removed");
    const risk = n.find((x) => x.id === "app/sub1/m1.py" && x.what === "risk")!;
    expect(risk.to!).toBeGreaterThan(before);
    expect(n.find((x) => x.id === "app/sub1/m1.py" && x.what === "issues")?.to).toBeGreaterThan(0); // broken import + complexity
    expect(u.graph.nodesRemove).toContain("app/sub2/m2.py");
  });
});

describe("graph diff", () => {
  it("applying the diff to the old graph reproduces the new graph exactly", () => {
    const root = fixture(), city = make(root);
    const old = JSON.parse(JSON.stringify(city.graph));
    write(root, "app/sub0/m0.py", branchy(9)); touch(root, "app/sub0/m0.py"); write(root, "app/extra/e.py", "import requests\n");
    city.update();
    const d = diffGraphs(old, city.graph);
    const applied = applyGraphDiff(old, d);
    expect(JSON.stringify(applied.nodes)).toBe(JSON.stringify(city.graph.nodes));
    expect(JSON.stringify(applied.edges)).toBe(JSON.stringify(city.graph.edges));
    expect(JSON.stringify(applied.issues)).toBe(JSON.stringify(city.graph.issues));
  });
});

describe("stable layout", () => {
  it("never moves existing districts or buildings; new files land inside their district without overlap", () => {
    const root = fixture(), city = make(root);
    const before = JSON.parse(JSON.stringify(city.layout.entries)) as typeof city.layout.entries;
    for (let i = 0; i < 4; i++) write(root, `app/sub0/added${i}.py`, branchy(3 + i));
    write(root, "app/brand_new_dir/x.py", "x = 1\n");
    write(root, "newtop/y.py", "y = 1\n");
    const u = city.update()!;
    const L = city.layout.entries;
    for (const [id, e] of Object.entries(before)) { expect(L[id].rect, id).toEqual(e.rect); expect(L[id].depth).toBe(e.depth); }
    const inside = (c: any, p: any) => c.x >= p.x - 1e-6 && c.x + c.w <= p.x + p.w + 1e-6 && c.z >= p.z - 1e-6 && c.z + c.d <= p.z + p.d + 1e-6;
    // the first file fits in the district's reserved slack; later ones may overflow to nearby free space, and are flagged when they do
    expect(inside(L["app/sub0/added0.py"].rect, L["app/sub0"].rect)).toBe(true);
    for (let i = 0; i < 4; i++) { const e = L[`app/sub0/added${i}.py`]; expect(inside(e.rect, L["app/sub0"].rect) || e.overflow === true, `added${i}`).toBe(true); }
    expect(L["app/brand_new_dir"].kind).toBe("district");
    expect(L["newtop"].kind).toBe("zone");
    const leaves = Object.entries(L).filter(([, e]) => e.kind === "building" || e.kind === "archive");
    for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) {
      const a = leaves[i][1].rect, b = leaves[j][1].rect;
      expect(a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.z < b.z + b.d - 1e-6 && b.z < a.z + a.d - 1e-6, `${leaves[i][0]} overlaps ${leaves[j][0]}`).toBe(false);
    }
    expect(Object.keys(u.layout.entriesUpsert)).toContain("app/sub0/added0.py");
    expect(u.layout.entriesRemove).toEqual([]);
  });
  it("only the height of a changed building changes; deleted buildings are removed from the layout", () => {
    const root = fixture(), city = make(root);
    const before = JSON.parse(JSON.stringify(city.layout.entries)) as typeof city.layout.entries;
    write(root, "app/sub0/m0.py", branchy(40)); touch(root, "app/sub0/m0.py");
    fs.rmSync(path.join(root, "app/sub2/m2.py"));
    const u = city.update()!;
    expect(city.layout.entries["app/sub0/m0.py"].rect).toEqual(before["app/sub0/m0.py"].rect);
    expect(city.layout.entries["app/sub0/m0.py"].h).toBeGreaterThan(before["app/sub0/m0.py"].h!);
    expect(city.layout.entries["app/sub2/m2.py"]).toBeUndefined();
    expect(u.layout.entriesRemove).toEqual(["app/sub2/m2.py"]);
    expect(city.layout.entries["app/sub2"].rect).toEqual(before["app/sub2"].rect); // the district stays
  });
  it("keeps existing outer-island chips pinned when a new external appears", () => {
    const root = fixture(), city = make(root);
    write(root, "app/core.py", "import requests\ndef f():\n    return 1\n"); touch(root, "app/core.py");
    city.update();
    const pinned = JSON.parse(JSON.stringify(city.layout.world.external)) as typeof city.layout.world.external;
    write(root, "app/sub0/m0.py", "import numpy\nimport requests\n"); touch(root, "app/sub0/m0.py");
    city.update();
    for (const [id, e] of Object.entries(pinned)) expect(city.layout.world.external[id].rect, id).toEqual(e.rect);
    expect(city.layout.world.external["ext:thirdparty:numpy"]).toBeTruthy();
  });
});

describe("watcher + websocket", () => {
  it("pushes a diff over /live when a file is edited, and nothing for ignored paths", async () => {
    const root = fixture(), city = make(root);
    const srv = await startServer(city, 4197);
    await city.start();
    const msgs: any[] = [];
    const ws = new WebSocket("ws://127.0.0.1:4197/live");
    await new Promise<void>((res) => ws.on("message", (d) => { const m = JSON.parse(String(d)); msgs.push(m); if (m.type === "hello") res(); }));
    write(root, "node_modules/x/ignored.js", "1"); // ignored
    write(root, "app/live_new.py", branchy(5));
    await new Promise<void>((res, rej) => { const t = setTimeout(() => rej(new Error("no diff received")), 8000); ws.on("message", () => { if (msgs.some((m) => m.type === "diff")) { clearTimeout(t); res(); } }); });
    const diff = msgs.find((m) => m.type === "diff");
    expect(diff.seq).toBe(1);
    expect(diff.files.added).toEqual(["app/live_new.py"]);
    expect(diff.notes.some((n: any) => n.id === "app/live_new.py" && n.what === "added")).toBe(true);
    expect(diff.layout.entriesUpsert["app/live_new.py"]).toBeTruthy();
    ws.close(); await city.stop(); await srv.close();
  }, 30000);
});
