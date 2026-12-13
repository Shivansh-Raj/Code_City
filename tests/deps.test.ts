import { describe, expect, it } from "vitest";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { makeRepo, rm } from "./helpers.js";

describe("dependency manifests", () => {
  it("python: direct vs transitive from a lock, unused and undeclared, alias import names, first-party excluded", () => {
    const repo = makeRepo({
      "requirements/app.in": "# c\nrequests>=2\npython-docx\npytest\nunusedlib==1.0\n",
      "requirements/app.lock.txt": "requests==2.31.0 \\\n    --hash=sha256:aa\nurllib3==2.0.0 \\\n    --hash=sha256:bb\npython-docx==1.2.0\\\n    --hash=sha256:cc\n",
      "app/main.py": "import requests\nimport docx\nimport urllib3\nimport numpy\nimport helper\n",
      "app/helper.py": "x = 1\n",
      "tests/test_a.py": "import pytest\n",
    });
    try {
      const a = new RepoAnalyzer(repo); a.refresh();
      const d = a.build().meta.deps!;
      const by = Object.fromEntries(d.declared.map((x) => [x.name, x]));
      expect(by.requests).toMatchObject({ direct: true, version: "2.31.0", usage: "seen" });
      expect(by["python-docx"].usage).toBe("seen"); // dist name != import name
      expect(by.urllib3).toMatchObject({ direct: false, usage: "seen" });
      expect(by.unusedlib.usage).toBe("not-seen");
      expect(d.undeclared.map((u) => u.name)).toEqual(["numpy"]); // helper is first-party
      expect(d.manifests.map((m) => m.kind).sort()).toEqual(["lock", "manifest"]);
    } finally { rm(repo); }
  });

  it("node + pyproject + go: parsed, builtins are not undeclared, tooling is not flagged unused", () => {
    const repo = makeRepo({
      "package.json": JSON.stringify({ dependencies: { lodash: "^4.0.0", left: "1.0.0" }, devDependencies: { eslint: "^9.0.0" } }),
      "src/a.ts": 'import _ from "lodash";\nimport fs from "node:fs";\nimport x from "express";\n',
      "pyproject.toml": '[project]\nname="x"\ndependencies = [\n  "httpx>=0.2",\n]\n[project.optional-dependencies]\ndev = ["pytest"]\n',
      "go.mod": "module m\nrequire (\n  github.com/a/b v1.2.3\n  github.com/c/d v0.1.0 // indirect\n)\n",
    });
    try {
      const a = new RepoAnalyzer(repo); a.refresh();
      const d = a.build().meta.deps!;
      const by = (n: string) => d.declared.find((x) => x.name === n)!;
      expect(by("lodash").usage).toBe("seen"); expect(by("left").usage).toBe("not-seen"); expect(by("eslint").usage).toBe("unknown");
      expect(d.undeclared.map((u) => u.name)).toEqual(["express"]);
      expect(by("httpx")).toMatchObject({ ecosystem: "python", scope: "runtime" }); expect(by("pytest").scope).toBe("dev");
      expect(by("github.com/c/d")).toMatchObject({ direct: false, usage: "unknown" }); expect(by("github.com/a/b").version).toBe("v1.2.3");
    } finally { rm(repo); }
  });
});

describe("license summary", () => {
  it("counts licenses and lists copyleft families", async () => {
    const { summarizeLicenses } = await import("../src/licenses.js");
    const r = summarizeLicenses([{ name: "a", license: "MIT" }, { name: "b", license: "MIT" }, { name: "c", license: "GPL-3.0" }, { name: "d" }, { name: "e", license: "LGPL-2.1-only" }]);
    expect(r.counts[0]).toEqual(["MIT", 2]); expect(r.unknown).toBe(1);
    expect(r.copyleft.map((c) => c.name)).toEqual(["c", "e"]);
  });
});
