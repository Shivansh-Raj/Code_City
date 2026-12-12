import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { WebSocketServer, type WebSocket } from "ws";
import type { LiveCity } from "./live/live.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Local-only HTTP + WebSocket server (127.0.0.1): static client, /api/graph, /api/layout, and /live (diff stream). */
export async function startServer(city: LiveCity, port = 4173) {
  const app = Fastify({ logger: false });
  const dist = path.resolve(HERE, "../web/dist");
  app.get("/api/graph", async () => city.graph);
  app.get("/api/layout", async () => city.layout);
  if (fs.existsSync(dist)) await app.register(fastifyStatic, { root: dist });
  else app.get("/", async (_q, r) => r.type("text/plain").send("web/dist missing: run `npm run build:web`"));

  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<WebSocket>();
  app.server.on("upgrade", (req, socket, head) => {
    if (req.url?.split("?")[0] !== "/live") { socket.destroy(); return; }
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
