import { afterAll, beforeAll, expect, it } from "vitest";
import { WebSocket } from "ws";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { LiveCity } from "../src/live/live.js";
import { startServer } from "../src/server.js";
import { makeRepo, rm } from "./helpers.js";
import http from "node:http";

let stop: () => Promise<void>, repo = "", port = 4196;
beforeAll(async () => { repo = makeRepo({ "a.py": "x = 1\n" }); const c = new LiveCity(new RepoAnalyzer(repo)); c.init(); const s = await startServer(c, port); stop = () => s.close(); });
afterAll(async () => { await stop?.(); rm(repo); });

const req = (opts: http.RequestOptions) => new Promise<number>((res, rej) => { const r = http.request({ host: "127.0.0.1", port, ...opts }, (m) => { m.resume(); res(m.statusCode ?? 0); }); r.on("error", rej); r.end(); });

it("serves loopback requests, rejects foreign Host (DNS rebinding) and cross-origin POST", async () => {
  expect(await req({ path: "/api/layout" })).toBe(200);
  expect(await req({ path: "/api/layout", headers: { host: "evil.example:4196" } })).toBe(403);
  expect(await req({ path: "/api/timeline/start", method: "POST", headers: { origin: "http://evil.example" } })).toBe(403);
});

it("rejects cross-origin websocket upgrades but accepts same-origin ones", async () => {
  const open = (origin?: string) => new Promise<string>((res) => { const w = new WebSocket(`ws://127.0.0.1:${port}/live`, origin ? { origin } : {}); w.on("open", () => { w.close(); res("open"); }); w.on("error", () => res("rejected")); w.on("unexpected-response", () => res("rejected")); });
  expect(await open("http://evil.example")).toBe("rejected");
  expect(await open(`http://127.0.0.1:${port}`)).toBe("open");
});
