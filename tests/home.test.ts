import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { startHome, listSaved } from "../src/home";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cc-home-"));
const cache = path.join(tmp, "cache");
const repo = path.join(tmp, "demo");
fs.mkdirSync(repo, { recursive: true });
fs.writeFileSync(path.join(repo, "a.py"), "def f():\n    return 1\n");
fs.mkdirSync(path.join(cache, "demo"), { recursive: true });
fs.writeFileSync(path.join(cache, "demo", "graph.json"), "{}");
fs.writeFileSync(path.join(cache, "demo", "meta.json"), JSON.stringify({ root: repo, files: 1 }));
fs.mkdirSync(path.join(cache, "gone"), { recursive: true });
fs.writeFileSync(path.join(cache, "gone", "graph.json"), "{}");
fs.writeFileSync(path.join(cache, "gone", "meta.json"), JSON.stringify({ root: path.join(tmp, "missing") }));
fs.mkdirSync(path.join(cache, "cc-fixture-x"), { recursive: true });
fs.writeFileSync(path.join(cache, "cc-fixture-x", "graph.json"), "{}");

let home: Awaited<ReturnType<typeof startHome>>;
afterAll(async () => { await home?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

describe("home page", () => {
  it("lists only saved cities whose folder still exists, never fixtures", () => {
    expect(listSaved(cache).map((c) => c.name)).toEqual(["demo"]);
  });
  it("serves the page, lists cities, rejects bad input and foreign hosts, builds a city", async () => {
    home = await startHome(4241, { cacheDir: cache, childPortBase: 4440 });
    const base = home.url;
    const html = await (await fetch(base + "/")).text();
    expect(html).toContain("Build a city");
    const script = /<script>([\s\S]*)<\/script>/.exec(html)![1];
    expect(() => new Function(script)).not.toThrow(); // the page script must at least parse (a stray quote once broke every button)
    expect((await (await fetch(base + "/api/cities")).json()).cities[0].name).toBe("demo");
    const post = (input: string, headers: Record<string, string> = {}) => fetch(base + "/api/open", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ input }) });
    expect((await post("--help")).status).toBe(400);
    expect((await post("")).status).toBe(400);
    expect((await post(repo, { origin: "http://evil.example" })).status).toBe(403);
    const hostStatus = await new Promise<number>((res) => http.get({ host: "127.0.0.1", port: 4241, path: "/api/cities", headers: { host: "evil.example" } }, (r) => { r.resume(); res(r.statusCode ?? 0); }));
    expect(hostStatus).toBe(403);
    expect((await (await post("someone/never-cloned-repo-xyz")).json()).needsClone).toContain("github.com/someone/never-cloned-repo-xyz");
    expect(fs.existsSync(path.join(process.cwd(), "target", "never-cloned-repo-xyz"))).toBe(false);
    const { id } = await (await post(repo)).json();
    let j: { state: string; url?: string; msg: string } = { state: "starting", msg: "" };
    for (let i = 0; i < 120 && j.state === "starting"; i++) { await new Promise((r) => setTimeout(r, 500)); j = await (await fetch(base + "/api/job/" + id)).json(); }
    expect(j.state).toBe("ready");
    const g = await (await fetch(j.url + "/api/graph")).json();
    expect(g.meta.repo).toBe("demo");
    expect((await (await fetch(j.url + "/api/info")).json()).home).toBe(base);
    const bad = await (await post(path.join(tmp, "nope-dir"))).json();
    let jb: { state: string; msg: string } = { state: "starting", msg: "" };
    for (let i = 0; i < 60 && jb.state === "starting"; i++) { await new Promise((r) => setTimeout(r, 300)); jb = await (await fetch(base + "/api/job/" + bad.id)).json(); }
    expect(jb.state).toBe("error");
  }, 90_000);
});
