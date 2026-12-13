import { describe, expect, it } from "vitest";
import { scanApi } from "../src/analyzer/api.js";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { makeRepo, rm } from "./helpers.js";

describe("API surface", () => {
  it("finds python routes, route tables, cron, CLI, and outbound calls with file:line", () => {
    const src = [
      "from flask import Flask", "app = Flask(__name__)",
      "@app.get('/users/<id>')", "def u(id): ...",
      "@app.route('/multi', methods=['GET', 'POST'])", "def m(): ...",
      "ROUTES = {('POST', '/search'): 1, ('GET', '/health'): 2}",
      "schedule.every(5).minutes.do(job)",
      "sub.add_parser('sync')",
      "r = requests.post('https://api.stripe.com/v1/charges', data=x)",
      "doc = 'https://docs.example.org/guide'  # not a call",
      "link = 'https://help.acme.io/page'",
      "# @app.get('/commented')",
      "if __name__ == '__main__':", "    pass",
    ].join("\n");
    const r = scanApi(src, "svc/app.py", "python");
    const inn = r.filter((e) => e.dir === "in");
    expect(inn.filter((e) => e.kind === "http").map((e) => `${e.method} ${e.path}@${e.line}`)).toEqual(["GET /users/<id>@3", "GET /multi@5", "POST /multi@5", "POST /search@7", "GET /health@7"]);
    expect(inn.find((e) => e.kind === "cron")!.line).toBe(8);
    expect(inn.filter((e) => e.kind === "cli").map((e) => e.path)).toEqual(["sync", "python svc/app.py"]);
    const out = r.filter((e) => e.dir === "out");
    expect(out.map((e) => [e.host, e.method, e.confidence])).toEqual([["api.stripe.com", "POST", "detected"], ["help.acme.io", null, "inferred"]]); // docs.example.org ignored
    expect(r.some((e) => e.path === "/commented")).toBe(false);
  });

  it("route-table literals are only 'detected' in files that look like servers; js express routes; graph gets host chips + http edges", () => {
    expect(scanApi("X = [('GET', '/a')]", "x.py", "python")[0].confidence).toBe("inferred");
    expect(scanApi("import http.server\nX = [('GET', '/a')]", "x.py", "python")[0].confidence).toBe("detected");
    expect(scanApi("app.post('/api/items', h)\ncron.schedule('*/5 * * * *', f)", "s.js", "javascript").map((e) => `${e.kind}:${e.method ?? ""}:${e.path}`)).toEqual(["http:POST:/api/items", "cron:job:*/5 * * * *"]);
    const repo = makeRepo({ "svc/a.py": "import requests\nrequests.get('https://api.weather.io/v1')\n", "svc/b.py": "x = 1\n", "svc/c.py": "y = 2\n" });
    try {
      const a = new RepoAnalyzer(repo); a.refresh();
      const g = a.build();
      const e = g.edges.find((x) => x.to === "system:host:api.weather.io")!;
      expect(e).toMatchObject({ kind: "http", from: "svc/a.py", confidence: "detected" });
      expect(e.evidence[0].line).toBe(2);
      expect(g.meta.api!.filter((x) => x.dir === "out")).toHaveLength(1);
    } finally { rm(repo); }
  });
});

describe("queues, gRPC and GraphQL", () => {
  it("reads proto services, graphql root fields and literal topic names", async () => {
    const { RepoAnalyzer } = await import("../src/analyzer/analyze.js");
    const repo = makeRepo({
      "api/server.py": "x = 1\n",
      "api/svc.proto": 'syntax = "proto3";\nservice Billing {\n  rpc Charge (Req) returns (Res);\n  rpc Refund(Req) returns (Res);\n}\n',
      "api/schema.graphql": "type Query {\n  user(id: ID!): User\n  users: [User]\n}\ntype User {\n  name: String\n}\n",
      "app/bus.py": "import pika\nch.basic_publish(exchange='', routing_key='orders.new', body=b'x')\nch.basic_consume('orders.done', cb)\n",
      "app/other.py": "x.publish('not-a-broker')\n",
    });
    try {
      const a = new RepoAnalyzer(repo); a.refresh();
      const api = a.build().meta.api!;
      const has = (kind: string, path: string, dir?: string) => api.some((e) => e.kind === kind && e.path === path && (!dir || e.dir === dir));
      expect(has("rpc", "Billing/Charge")).toBe(true); expect(has("rpc", "Billing/Refund")).toBe(true);
      expect(has("rpc", "user")).toBe(true); expect(has("rpc", "users")).toBe(true); expect(has("rpc", "name")).toBe(false);
      expect(has("queue", "orders.new", "out")).toBe(true); expect(has("queue", "orders.done", "in")).toBe(true);
      expect(has("queue", "not-a-broker")).toBe(false);
    } finally { rm(repo); }
  });
});

describe("scanApi cost", () => {
  it("stays linear on a large file that mentions urlpatterns", () => {
    const text = "urlpatterns = []\n" + "x = compute(a, b)  # plain code line\n".repeat(30_000);
    const t = Date.now();
    scanApi(text, "big.py", "python");
    expect(Date.now() - t).toBeLessThan(2000); // was ~quadratic: a whole-file regex ran once per line
  });
});
