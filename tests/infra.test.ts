import { describe, expect, it } from "vitest";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { makeRepo, rm } from "./helpers.js";

describe("infrastructure files", () => {
  it("reads Dockerfile, compose, workflow, k8s, Makefile and terraform with file:line", () => {
    const repo = makeRepo({
      "Dockerfile": "FROM python:3.12-slim AS base\nEXPOSE 8080\nCMD [\"python\", \"-m\", \"app\"]\n",
      "docker-compose.yml": "services:\n  web:\n    image: acme/web:1\n    ports:\n      - \"8080:8080\"\n    depends_on:\n      - db\n  db:\n    image: postgres:16\n",
      ".github/workflows/ci.yml": "name: ci\non:\n  push:\n    branches: [main]\n  schedule:\n    - cron: '0 3 * * *'\njobs:\n  test:\n    runs-on: ubuntu-latest\n",
      "k8s/app.yaml": "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\n---\napiVersion: v1\nkind: Service\nmetadata:\n  name: web-svc\n",
      "Makefile": ".PHONY: test\ntest:\n\tpytest\nbuild: deps\n\techo\n",
      "infra/main.tf": 'resource "aws_s3_bucket" "logs" {\n}\n',
      "app/main.py": "x = 1\n",
    });
    try {
      const a = new RepoAnalyzer(repo); a.refresh();
      const infra = a.build().meta.infra!;
      const has = (kind: string, name: string, line?: number) => infra.some((i) => i.kind === kind && i.name === name && (line === undefined || i.line === line));
      expect(has("dockerfile", "python:3.12-slim", 1)).toBe(true); expect(has("dockerfile", "EXPOSE 8080", 2)).toBe(true);
      expect(has("compose", "web", 2)).toBe(true); expect(has("compose", "db", 8)).toBe(true);
      expect(infra.find((i) => i.kind === "compose" && i.name === "web")!.detail).toEqual(expect.arrayContaining(["image acme/web:1", "port 8080:8080", "depends on db"]));
      expect(has("ci", "schedule 0 3 * * *")).toBe(true); expect(has("ci", "job test")).toBe(true); expect(has("ci", "trigger push")).toBe(true);
      expect(has("k8s", "Deployment web")).toBe(true); expect(has("k8s", "Service web-svc")).toBe(true);
      expect(has("make", "test")).toBe(true); expect(has("make", "build")).toBe(true); expect(has("make", ".PHONY")).toBe(false);
      expect(has("terraform", "resource aws_s3_bucket.logs", 1)).toBe(true);
    } finally { rm(repo); }
  });
});
