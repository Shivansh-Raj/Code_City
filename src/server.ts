import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import type { Graph } from "./types.js";
import type { Layout } from "./layout/layout.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export interface ServerState { graph: Graph; layout: Layout }

/** Local-only HTTP server: serves the built web client plus /api/graph and /api/layout. Bound to 127.0.0.1. */
export async function startServer(state: ServerState, port = 4173) {
  const app = Fastify({ logger: false });
  const dist = path.resolve(HERE, "../web/dist");
  app.get("/api/graph", async () => state.graph);
  app.get("/api/layout", async () => state.layout);
  if (fs.existsSync(dist)) await app.register(fastifyStatic, { root: dist });
  else app.get("/", async (_q, r) => r.type("text/plain").send("web/dist missing: run `npm run build:web`"));
  await app.listen({ port, host: "127.0.0.1" });
  return { app, url: `http://127.0.0.1:${port}` };
}
