import { slimGraph } from "./payload.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { WebSocketServer, type WebSocket } from "ws";
import type { LiveCity } from "./live/live.js";
import { buildTimeline, type Timeline } from "./history.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Local-only HTTP + WebSocket server (127.0.0.1): static client, /api/graph, /api/layout, and /live (diff stream). */
export async function startServer(city: LiveCity, port = 4173, opts: { home?: string } = {}) {
  const app = Fastify({ logger: false });
  const dist = path.resolve(HERE, "../web/dist");
  // The server is local-only, but any web page open in the same browser can still talk to localhost. Reject requests whose Host is not
  // loopback (DNS rebinding) and cross-origin state-changing/WS requests, so a random site cannot read the repo or start jobs.
  const loopbackHost = (h?: string) => !!h && /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(h);
  const sameOrigin = (o?: string, host?: string) => !o || (() => { try { return new URL(o).host === host; } catch { return false; } })();
  app.addHook("onRequest", async (req, reply) => {
    if (!loopbackHost(req.headers.host) || (req.method !== "GET" && !sameOrigin(req.headers.origin, req.headers.host))) return reply.code(403).send({ error: "forbidden" });
  });
  app.get("/api/graph", async () => slimGraph(city.graph));
  app.get("/api/info", async () => ({ home: opts.home && /^http:\/\/127\.0\.0\.1:\d+$/.test(opts.home) ? opts.home : null }));
  app.get("/api/layout", async () => city.layout);
  // time travel: computed on first request (analyzes sampled commits in a throwaway clone), then cached
  let timeline: Timeline | null = null, tState: { state: "idle" | "running" | "done" | "error"; done: number; total: number; msg: string } = { state: "idle", done: 0, total: 1, msg: "" };
  app.get("/api/timeline/status", async () => tState);
  app.post("/api/timeline/start", async () => {
    if (tState.state === "running" || tState.state === "done") return tState;
    tState = { state: "running", done: 0, total: 1, msg: "starting" };
    const root = city.graph.meta.root;
    buildTimeline({ root, cacheDir: path.resolve(HERE, "../.cache", city.graph.meta.repo), cfg: city.cfg, liveGraph: city.graph, liveLayout: city.layout, onProgress: (done, total, msg) => { tState = { state: "running", done, total, msg }; } })
      .then((t) => { timeline = t; tState = { state: "done", done: 1, total: 1, msg: "done" }; })
      .catch((e) => { tState = { state: "error", done: 0, total: 1, msg: String(e.message ?? e) }; });
    return tState;
  });
  app.get("/api/timeline", async (_q, r) => (timeline ? timeline : r.code(404).send({ error: "not computed" })));
  if (fs.existsSync(dist)) await app.register(fastifyStatic, { root: dist });
  else app.get("/", async (_q, r) => r.type("text/plain").send("web/dist missing: run `npm run build:web`"));

  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<WebSocket>();
  app.server.on("upgrade", (req, socket, head) => {
    if (req.url?.split("?")[0] !== "/live" || !loopbackHost(req.headers.host) || !sameOrigin(req.headers.origin, req.headers.host)) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      clients.add(ws); ws.on("close", () => clients.delete(ws));
      ws.send(JSON.stringify({ type: "hello", seq: city.seq }));
    });
  });
  const onUpdate = (u: unknown) => { const msg = JSON.stringify(u); for (const c of clients) if (c.readyState === 1) c.send(msg); };
  city.on("update", onUpdate);
  await app.listen({ port, host: "127.0.0.1" });
  const close = async () => { city.off("update", onUpdate); for (const c of clients) c.terminate(); wss.close(); await app.close(); };
  return { app, url: `http://127.0.0.1:${port}`, close, clients };
}
