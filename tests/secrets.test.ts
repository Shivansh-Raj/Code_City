import { describe, expect, it } from "vitest";
import { redact, scanSecrets } from "../src/analyzer/secrets.js";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { makeRepo, rm } from "./helpers.js";

// built at runtime so this test file itself holds no secret-looking literal
const fakeAws = "AKIA" + "QWERTY12345ABCDE".slice(0, 16);
const fakeGh = "ghp_" + "aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bD1fH3jL5".slice(0, 36);

describe("secret scanning", () => {
  it("flags real-looking values with file:line only, ignores placeholders and env lookups", () => {
    const src = ["x = 1", `AWS = "${fakeAws}"`, `token = "${fakeGh}"`, 'password = "changeme-please-123"', 'api_key = os.environ["API_KEY_FOR_APP"]', 'secret = "your-secret-here-xxxxxxxx"', 'db_password = "Zx9!qL2#vB7$mN4pR8"', "-----BEGIN RSA PRIVATE KEY-----"].join("\n");
    const hits = scanSecrets(src);
    expect(hits.map((h) => h.line)).toEqual([2, 3, 7, 8]);
    expect(JSON.stringify(hits)).not.toContain(fakeAws); expect(JSON.stringify(hits)).not.toContain("Zx9");
  });

  it("ignores constant-case, snake_case and urn: identifiers assigned to secret-named keys", () => {
    const src = ["secret = 'SHOULD_BE_STRIPPED'", "token = 'some_snake_case_value'", "lock_token = 'urn:uuid:abcd'", "  secret: 'SHOULD_NOT_APPEAR'"].join("\n");
    expect(scanSecrets(src)).toEqual([]);
  });
  it("redacts evidence text; graph carries no secret value anywhere and the file becomes high risk", () => {
    expect(redact(`k = "${fakeAws}" # use`)).not.toContain(fakeAws);
    expect(redact('db_password = "Zx9!qL2#vB7$mN4pR8"')).toBe('db_password = "«redacted»"');
    const repo = makeRepo({ "app/cfg.py": `import requests\nrequests.get("https://api.thing.io/v1?key=${fakeAws}")\nTOKEN = "${fakeGh}"\n`, "app/ok.py": "x = 1\n", "deploy/.env": `DB_PASSWORD="Zx9!qL2#vB7$mN4pR8"\n` });
    try {
      const a = new RepoAnalyzer(repo); a.refresh();
      const g = a.build();
      const blob = JSON.stringify(g);
      for (const v of [fakeAws, fakeGh, "Zx9!qL2"]) expect(blob).not.toContain(v);
      const f = g.nodes.find((n) => n.id === "app/cfg.py")!;
      expect(f.metrics.secrets).toBe(2);
      expect(f.risk!.score).toBeGreaterThanOrEqual(g.meta.risk!.bands.high);
      expect(g.issues.filter((i) => i.source === "secret").map((i) => `${i.nodeId}:${i.line}`).sort()).toEqual(["app/cfg.py:2", "app/cfg.py:3", "deploy/.env:1"]);
      expect(g.nodes.find((n) => n.id === "app/ok.py")!.metrics.secrets).toBeUndefined();
    } finally { rm(repo); }
  });
});
