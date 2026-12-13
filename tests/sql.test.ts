import { describe, expect, it } from "vitest";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { makeRepo, rm } from "./helpers.js";

describe("data flow: tables and migrations", () => {
  it("finds defined and referenced tables and migration files", () => {
    const repo = makeRepo({
      "db/migrations/001_init.sql": "CREATE TABLE IF NOT EXISTS users (id int);\nCREATE TABLE orders (id int);\nCREATE TABLE orphan (id int);\n",
      "app/repo.py": "import sqlite3\nq = 'SELECT * FROM users WHERE id = 1'\nr = \"INSERT INTO orders (a) VALUES (1)\"\nz = 'SELECT x FROM ghost WHERE 1'\n# SELECT nothing FROM comment\n",
      "app/models.py": "class A:\n    __tablename__ = 'accounts'\n",
      "docs.py": "x = 'we select from the list'\n",
    });
    try {
      const a = new RepoAnalyzer(repo); a.refresh();
      const d = a.build().meta.data!;
      const t = (n: string) => d.tables.find((x) => x.name === n)!;
      expect(t("users").status).toBe("defined+used"); expect(t("users").defined[0]).toEqual({ file: "db/migrations/001_init.sql", line: 1 });
      expect(t("orders").refs.some((r) => r.op === "write" && r.line === 3)).toBe(true);
      expect(t("orphan").status).toBe("defined-only");
      expect(t("ghost").status).toBe("used-only");
      expect(t("accounts").defined.length).toBe(1);
      expect(d.tables.some((x) => x.name === "comment" || x.name === "the" || x.name === "list")).toBe(false);
      expect(d.migrations.map((m) => m.file)).toContain("db/migrations/001_init.sql");
    } finally { rm(repo); }
  });
});
