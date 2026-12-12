import { describe, expect, it } from "vitest";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { makeRepo, rm } from "./helpers.js";

describe("environment inventory", () => {
  it("finds reads and declarations by name only, with file:line", () => {
    const repo = makeRepo({
      "app/main.py": "import os\nA = os.environ['DB_URL']\nB = os.getenv('API_MODE')\n",
      "web/x.ts": "const k = process.env.PUBLIC_HOST;\n",
      "svc/main.go": 'package main\nvar x = os.Getenv("GO_PORT")\n',
      ".env.example": "DB_URL=postgres://example\nUNUSED_VAR=1\n",
      "docker-compose.yml": "services:\n  web:\n    environment:\n      - PUBLIC_HOST=localhost\n      API_MODE: fast\n",
    });
    try {
      const a = new RepoAnalyzer(repo); a.refresh();
      const env = a.build().meta.env!;
      const by = (n: string) => env.find((v) => v.name === n)!;
      expect(by("DB_URL").status).toBe("ok"); expect(by("DB_URL").reads[0]).toEqual({ file: "app/main.py", line: 2 });
      expect(by("API_MODE").status).toBe("ok");
      expect(by("PUBLIC_HOST").status).toBe("ok");
      expect(by("GO_PORT").status).toBe("read-not-declared");
      expect(by("UNUSED_VAR").status).toBe("declared-not-read"); expect(by("UNUSED_VAR").declared[0].line).toBe(2);
      expect(JSON.stringify(env)).not.toContain("postgres://");
    } finally { rm(repo); }
  });
});
