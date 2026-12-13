import { expect, it } from "vitest";
import { composeTarget } from "../src/infraTarget.js";

it("maps compose build contexts to city directories, else falls back to the file", () => {
  const nodes = new Map<string, unknown>([["gateway", 1], ["svc/api", 1]]);
  expect(composeTarget({ kind: "compose", file: "deploy/docker-compose.yml", detail: ["build ../gateway"] }, nodes)).toBe("gateway");
  expect(composeTarget({ kind: "compose", file: "docker-compose.yml", detail: ["build ./svc/api"] }, nodes)).toBe("svc/api");
  expect(composeTarget({ kind: "compose", file: "docker-compose.yml", detail: ["build ./missing"] }, nodes)).toBe("docker-compose.yml");
  expect(composeTarget({ kind: "compose", file: "docker-compose.yml", detail: ["image postgres:16"] }, nodes)).toBe("docker-compose.yml");
  expect(composeTarget({ kind: "compose", file: "docker-compose.yml", detail: ["build ${CTX}"] }, nodes)).toBe("docker-compose.yml");
});
