import { createRequire } from "node:module";
import path from "node:path";
import type { ApproxResult } from "./lang.js";

/**
 * Real syntax-tree analysis for non-Python languages via WebAssembly tree-sitter grammars (@vscode/tree-sitter-wasm, pinned).
 * Gives exact function boundaries, McCabe complexity and import statements. The analyzed code is only PARSED, never run.
 * `initTreeSitter()` must be awaited once before use (WASM loading is async); until then `analyzeTree` returns null and callers
 * fall back to the regex analyzer (quality "approximate"). Files whose tree contains syntax errors are reported approximate.
 */
type TS = any; // the package ships its own d.ts, but we only touch a small API surface
const require_ = createRequire(import.meta.url);
let TSLib: TS | null = null;
const parsers = new Map<string, { parser: TS; lang: TS }>();
let initPromise: Promise<boolean> | null = null;

/** analyzer language name (+ extension for tsx) -> grammar file */
const GRAMMAR: Record<string, string> = {
  javascript: "javascript", typescript: "typescript", tsx: "tsx", go: "go", java: "java", rust: "rust", csharp: "c-sharp",
  cpp: "cpp", c: "cpp", ruby: "ruby", php: "php", shell: "bash",
};
export const TREE_LANGS = new Set(Object.keys(GRAMMAR));

export function initTreeSitter(): Promise<boolean> {
  initPromise ??= (async () => {
    try {
      const dir = path.dirname(require_.resolve("@vscode/tree-sitter-wasm/package.json")) + "/wasm";
      TSLib = require_(path.join(dir, "tree-sitter.js"));
      await TSLib.Parser.init({ locateFile: (f: string) => path.join(dir, f) });
      for (const g of new Set(Object.values(GRAMMAR))) {
        const lang = await TSLib.Language.load(path.join(dir, `tree-sitter-${g}.wasm`));
        const parser = new TSLib.Parser(); parser.setLanguage(lang);
        parsers.set(g, { parser, lang });
      }
      return true;
    } catch { TSLib = null; parsers.clear(); return false; }
  })();
  return initPromise;
}
export const treeSitterReady = () => parsers.size > 0;

const FUNCTION_TYPES = new Set([
  "function_declaration", "function_expression", "arrow_function", "method_definition", "generator_function_declaration", "generator_function", // js/ts
  "method_declaration", "constructor_declaration", "func_literal", // go/java/c#
  "function_item", "closure_expression", // rust
  "function_definition", "lambda_expression", "local_function_statement", // c/cpp/php/bash/c#
  "method", "singleton_method", "lambda", // ruby
  "anonymous_function", "arrow_function_expression", // php
]);
const DECISION_TYPES = new Set([
  "if_statement", "if_expression", "if_let_expression", "elif_clause", "elsif", "else_if_clause", "unless", "if_modifier", "unless_modifier", "if",
  "for_statement", "for_in_statement", "for_of_statement", "for_expression", "enhanced_for_statement", "foreach_statement", "for_each_statement", "for_range_loop", "for",
  "while_statement", "while_expression", "while_let_expression", "while_modifier", "until", "do_statement", "loop_expression", "while", "until_modifier",
  "case_clause", "switch_case", "switch_section", "switch_expression_arm", "expression_case", "type_case", "communication_case", "match_arm", "case_item", "when", "case",
  "catch_clause", "except_clause", "rescue", "conditional_expression", "ternary_expression", "ternary",
]);
const BOOL_OPS = new Set(["&&", "||", "??", "and", "or", "&&=", "||=", "??="]);
/** Public by language convention: JS/TS `export ...` (up to 3 parents), Go capitalised names. Used so library API is not reported as unreferenced. */
function isExported(node: any, lang: string): boolean {
  if (lang === "go") return /^[A-Z]/.test(nameOf(node));
  if (lang !== "javascript" && lang !== "typescript" && lang !== "tsx") return false;
  let p = node.parent;
  for (let i = 0; i < 3 && p; i++, p = p.parent) if (p.type === "export_statement") return true;
  return false;
}
const OPAQUE = new Set(["comment", "line_comment", "block_comment", "string", "string_literal", "string_fragment", "string_content", "interpreted_string_literal", "raw_string_literal", "regex", "regex_pattern", "template_string_fragment", "char_literal", "character_literal", "number", "integer", "float", "number_literal", "integer_literal", "float_literal"]);
/** node types the walker records something for; every other named node is skipped without creating a Node object */
const INTERESTING = new Set([...DECISION_TYPES, "binary_expression", "binary", "boolean_operator", "logical_expression",
  "class_declaration", "class_definition", "class", "struct_item", "struct_specifier", "interface_declaration", "impl_item", "trait_item", "enum_declaration", "type_declaration", "class_specifier",
  "import_statement", "import_declaration", "import_spec", "use_declaration", "using_directive", "preproc_include", "namespace_use_declaration", "export_statement",
  "call_expression", "call", "command", "include_expression", "require_expression"]);
const NAME_FIELDS = ["name", "declarator"];

interface Fn { name: string; qualname: string; line: number; endLine: number; complexity: number; kind: string; exported?: boolean }

function nameOf(node: TS): string {
  let n = node.childForFieldName?.("name");
  if (!n) {
    const d = node.childForFieldName?.("declarator");
    if (d) { // C/C++: dig to the identifier
      let cur = d; for (let i = 0; i < 6 && cur; i++) { if (/identifier|qualified_identifier|field_identifier/.test(cur.type)) break; cur = cur.childForFieldName?.("declarator") ?? cur.namedChildren?.[0]; }
      n = cur;
    }
  }
  if (n) return String(n.text).slice(0, 80);
  const p = node.parent;
  if (p && (p.type === "variable_declarator" || p.type === "pair" || p.type === "assignment_expression" || p.type === "field_definition" || p.type === "public_field_definition")) {
    const k = p.childForFieldName?.("name") ?? p.childForFieldName?.("key") ?? p.childForFieldName?.("left") ?? p.namedChildren?.[0];
    if (k) return String(k.text).slice(0, 80);
  }
  return "<anonymous>";
}

const unquote = (s: string) => s.replace(/^[`'"]|[`'"]$/g, "");

export function analyzeTree(text: string, lang: string, rel: string): (ApproxResult & { functions: Fn[]; classes: number; syntaxErrors: boolean }) | null {
  if (!parsers.size) return null;
  const gname = lang === "typescript" && /\.tsx$/i.test(rel) ? "tsx" : lang === "javascript" && /\.jsx$/i.test(rel) ? "javascript" : lang;
  const g = parsers.get(GRAMMAR[gname] ?? "");
  if (!g) return null;
  const tree = g.parser.parse(text);
  if (!tree) return null;
  try {
    const functions: Fn[] = [], imports: { module: string; line: number }[] = [], stack: (Fn | null)[] = [];
    let classes = 0;
    const lines = text.split(/\r?\n/);
    const cursor = tree.walk();
    let descended = false;
    // iterative pre/post-order walk
    for (;;) {
      const t = cursor.nodeType; // cursor getters avoid marshalling a Node object across the WASM boundary for every visited node
      if (!descended) {
        if (!cursor.nodeIsNamed) { /* keyword/punctuation tokens share names with statements (e.g. `if`): ignore them */ }
        else if (FUNCTION_TYPES.has(t)) { const node = cursor.currentNode; stack.push({ name: nameOf(node), qualname: "", line: node.startPosition.row + 1, endLine: node.endPosition.row + 1, complexity: 1, kind: t, exported: isExported(node, lang) }); }
        else if (OPAQUE.has(t)) { descended = true; /* strings and comments hold no code: do not walk their children */ }
        else if (!INTERESTING.has(t)) { /* nothing to record for this node type */ }
        else {
          const node = cursor.currentNode;
          const top = stack.length ? stack[stack.length - 1] : null;
          if (top) {
            if (DECISION_TYPES.has(t)) top.complexity++;
            else if ((t === "binary_expression" || t === "binary" || t === "boolean_operator" || t === "logical_expression") && BOOL_OPS.has(String(node.childForFieldName?.("operator")?.text ?? ""))) top.complexity++;
          }
          if (/^(class_declaration|class_definition|class|struct_item|struct_specifier|interface_declaration|impl_item|trait_item|enum_declaration|type_declaration|class_specifier)$/.test(t)) classes++;
          // imports
          if (t === "import_statement" || t === "import_declaration" || t === "import_spec" || t === "use_declaration" || t === "using_directive" || t === "preproc_include" || t === "namespace_use_declaration") {
            const src = node.childForFieldName?.("source") ?? node.childForFieldName?.("path") ?? node.childForFieldName?.("argument") ?? node.childForFieldName?.("name");
            let mod = src ? unquote(String(src.text)) : "";
            if (!mod) mod = String(node.text).replace(/^(import|use|using|#include|namespace)\s+(static\s+)?/, "").replace(/[;\s]+$/, "");
            if (t === "import_declaration" && lang === "go") { /* grouped imports are visited as import_spec */ }
            else if (mod) imports.push({ module: unquote(mod.replace(/^<|>$/g, (c) => (c === "<" ? "<" : ">"))), line: node.startPosition.row + 1 });
          } else if (t === "export_statement" && node.childForFieldName?.("source")) imports.push({ module: unquote(String(node.childForFieldName("source").text)), line: node.startPosition.row + 1 });
          else if (t === "call_expression" || t === "call" || t === "command" || t === "include_expression" || t === "require_expression") {
            const fn = node.childForFieldName?.("function") ?? node.childForFieldName?.("method") ?? node.childForFieldName?.("name") ?? node.namedChildren?.[0];
            const ft = fn ? String(fn.text) : "";
            if (/^(require|require_relative|import|source|\.)$/.test(ft) || (lang === "shell" && (ft === "source" || ft === "."))) {
              const args = node.childForFieldName?.("arguments") ?? node.namedChildren?.[1];
              const first = args?.namedChildren?.[0] ?? args;
              if (first && /string|argument|word|raw_string/.test(first.type)) { const mm = unquote(String(first.text)); imports.push({ module: ft === "require_relative" && !mm.startsWith(".") ? "./" + mm : mm, line: node.startPosition.row + 1 }); }
            }
          }
        }
        if (!descended && cursor.gotoFirstChild()) continue;
        descended = true;
      }
      // leaving a node (post-order)
      if (cursor.nodeIsNamed && FUNCTION_TYPES.has(t)) { const f = stack.pop(); if (f) functions.push(f); }
      if (cursor.gotoNextSibling()) { descended = false; continue; }
      if (!cursor.gotoParent()) break;
      descended = true;
    }
    for (const f of functions) f.qualname = f.name;
    const markers: { line: number; text: string }[] = [];
    let sloc = 0;
    const cm = lang === "shell" || lang === "ruby" ? "#" : lang === "php" ? "//" : "//";
    lines.forEach((l, i) => {
      const s = l.trim();
      if (s && !s.startsWith(cm) && !s.startsWith("*") && !s.startsWith("/*")) sloc++;
      if (/\b(TODO|FIXME|HACK|XXX)\b/.test(l) && (l.includes(cm) || l.includes("/*"))) markers.push({ line: i + 1, text: s.slice(0, 120) });
    });
    functions.sort((a, b) => a.line - b.line || a.endLine - b.endLine);
    const cMax = functions.reduce((m, f) => Math.max(m, f.complexity), 0);
    return { loc: lines.length, sloc, markers, complexity: Math.max(1, cMax), imports, functions, classes, syntaxErrors: tree.rootNode.hasError };
  } finally { tree.delete(); }
}
