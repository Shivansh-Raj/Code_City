import { beforeAll, describe, expect, it } from "vitest";
import { RepoAnalyzer } from "../src/analyzer/analyze.js";
import { analyzeTree, initTreeSitter } from "../src/analyzer/treesitter.js";
import { makeRepo, rm } from "./helpers.js";

beforeAll(async () => { expect(await initTreeSitter()).toBe(true); });

describe("tree-sitter analysis", () => {
  it("McCabe complexity and function boundaries per language (keyword tokens are not double counted)", () => {
    const ts = analyzeTree("export function f(a: number) { if (a > 1 && a < 5) { return 1 } for (const i of [1]) {} return a ? 1 : 2; }\nconst g = (z: number) => { while (z) { z-- } };\nclass A { m() { try { } catch (e) { } } }\n", "typescript", "a.ts")!;
    expect(ts.functions.map((f) => `${f.name}:${f.complexity}`)).toEqual(["f:5", "g:2", "m:2"]);
    const go = analyzeTree("package m\nfunc A(x int) int { if x > 1 { return 1 }; for i := 0; i < 3; i++ { }; switch x { case 1: case 2: }; return 2 }\n", "go", "a.go")!;
    expect(go.functions[0]).toMatchObject({ name: "A", complexity: 5 });
    expect(analyzeTree("fn a(x: i32) -> i32 { if x > 1 { 1 } else { match x { 1 => 2, _ => 3 } } }\n", "rust", "a.rs")!.functions[0].complexity).toBe(4);
    expect(analyzeTree("class A { void m(int a) { if (a > 1 && a < 3) { for (;;) {} } } }\n", "java", "A.java")!.functions[0].complexity).toBe(4);
    expect(analyzeTree("def m(a)\n  if a && b then 1 end\nend\n", "ruby", "a.rb")!.functions[0].complexity).toBe(3);
    expect(analyzeTree("int f(int a) { if (a) return 1; for (int i=0;i<3;i++){} return 0; }\n", "cpp", "a.cpp")!.functions[0].complexity).toBe(3);
    expect(analyzeTree("function broken( {{{", "javascript", "x.js")!.syntaxErrors).toBe(true);
  });

  it("builds a multi-language graph: exact functions, internal import edges across Go/Java/Rust/C/JS, stdlib vs third-party externals", () => {
    const repo = makeRepo({
      "go.mod": "module example.com/app\n\ngo 1.22\n",
      "cmd/main.go": 'package main\nimport (\n\t"fmt"\n\t"example.com/app/internal/util"\n\t"github.com/gin-gonic/gin"\n)\nfunc main() { fmt.Println(util.A()); gin.Default() }\n',
      "internal/util/util.go": "package util\nfunc A() int { return 1 }\n",
      "java/src/main/java/com/acme/Main.java": "package com.acme;\nimport com.acme.model.User;\nimport java.util.List;\nimport org.apache.commons.lang3.StringUtils;\nclass Main { void run() { if (true) {} } }\n",
      "java/src/main/java/com/acme/model/User.java": "package com.acme.model;\nclass User {}\n",
      "rust/src/main.rs": "use std::fmt;\nuse crate::engine::run;\nuse serde::Serialize;\nfn main() { run(); }\n",
      "rust/src/engine.rs": "pub fn run() { if true {} }\n",
      "c/main.c": '#include <stdio.h>\n#include "util.h"\nint main() { return 0; }\n', "c/util.h": "int u(void);\n",
      "web/app.ts": 'import fs from "node:fs";\nimport { a } from "./lib";\nimport _ from "lodash";\nexport const x = () => a();\n', "web/lib.ts": "export const a = () => 1;\n", "web/esm.ts": 'import { a } from "./lib.js";\nexport const b = a;\n',
    });
    try {
      const an = new RepoAnalyzer(repo); an.refresh();
      const g = an.build();
      const has = (from: string, to: string, kind = "import") => g.edges.some((e) => e.from === from && e.to === to && e.kind === kind);
      expect(has("cmd/main.go", "internal/util/util.go")).toBe(true);
      expect(has("java/src/main/java/com/acme/Main.java", "java/src/main/java/com/acme/model/User.java")).toBe(true);
      expect(has("rust/src/main.rs", "rust/src/engine.rs")).toBe(true);
      expect(has("c/main.c", "c/util.h")).toBe(true);
      expect(has("web/app.ts", "web/lib.ts")).toBe(true); expect(has("web/esm.ts", "web/lib.ts")).toBe(true); // "./lib.js" resolves to lib.ts
      const cat = (id: string) => g.nodes.find((n) => n.id === id)?.extCategory;
      expect(cat("ext:stdlib:fmt")).toBe("stdlib"); expect(cat("ext:thirdparty:github.com/gin-gonic/gin")).toBe("thirdparty");
      expect(cat("ext:stdlib:java.util")).toBe("stdlib"); expect(cat("ext:thirdparty:org.apache")).toBe("thirdparty");
      expect(cat("ext:stdlib:std")).toBe("stdlib"); expect(cat("ext:thirdparty:serde")).toBe("thirdparty");
      expect(cat("ext:stdlib:fs")).toBe("stdlib"); expect(cat("ext:thirdparty:lodash")).toBe("thirdparty");
      const run = g.nodes.find((n) => n.id === "rust/src/engine.rs")!;
      expect(run.quality).toBe("exact"); expect(run.metrics.functions).toBe(1); expect(run.metrics.complexity).toBe(2);
      expect(g.nodes.filter((n) => n.kind === "function" && n.path === "java/src/main/java/com/acme/Main.java").map((n) => n.name)).toEqual(["run"]);
    } finally { rm(repo); }
  });
});

describe("minified detection", () => {
  it("flags very long average lines only", async () => {
    const { looksMinified } = await import("../src/analyzer/analyze.js");
    expect(looksMinified("a".repeat(5000))).toBe(true);
    expect(looksMinified("let x = 1;\n".repeat(500))).toBe(false);
  });
});

describe("dead names ignore public API", () => {
  it("skips exported functions and class methods in TS, flags a private unused one", async () => {
    const { RepoAnalyzer } = await import("../src/analyzer/analyze.js");
    const { makeRepo, rm } = await import("./helpers.js");
    const repo = makeRepo({
      "pkg/package.json": "{}", "pkg/lib.ts": "export function publicApiThing() { return 1; }\nfunction privateUnusedThing() { return 2; }\nfunction usedHelper() { return 3; }\nexport class Box { unusedMethodName() { return usedHelper(); } }\n",
    });
    try {
      const a = new RepoAnalyzer(repo); a.refresh();
      expect(a.build().meta.quality!.dead!.map((d) => d.name)).toEqual(["privateUnusedThing"]);
    } finally { rm(repo); }
  });
});
