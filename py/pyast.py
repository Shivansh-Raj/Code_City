#!/usr/bin/env python3
"""Code City Python helper: static analysis of Python files with the stdlib `ast`.

Reads a JSON list of absolute file paths on stdin, prints {stdlib:[...], files:[...]} on stdout.
It only PARSES files (ast.parse); it never imports or executes the analyzed code.

Per file: loc, sloc, imports, functions (with McCabe complexity), classes,
marker counts (TODO/FIXME/HACK/XXX) and an `error` string if parsing failed.
"""
import ast
import os
import json
import re
import sys

MAX_BYTES = 2_000_000
MARKER_RE = re.compile(r"#.*\b(TODO|FIXME|HACK|XXX)\b")
FUNC_NODES = (ast.FunctionDef, ast.AsyncFunctionDef)


def complexity(fn):
    """McCabe cyclomatic complexity of one function, nested defs excluded."""
    score = 1
    stack = list(ast.iter_child_nodes(fn))
    while stack:
        n = stack.pop()
        if isinstance(n, FUNC_NODES + (ast.Lambda, ast.ClassDef)):
            continue  # nested scopes are scored on their own
        if isinstance(n, (ast.If, ast.For, ast.AsyncFor, ast.While, ast.IfExp,
                          ast.ExceptHandler, ast.Assert)):
            score += 1
        elif isinstance(n, ast.BoolOp):
            score += len(n.values) - 1
        elif isinstance(n, ast.comprehension):
            score += 1 + len(n.ifs)
        elif hasattr(ast, "match_case") and isinstance(n, ast.match_case):
            score += 1
        stack.extend(ast.iter_child_nodes(n))
    return score


def collect(tree):
    imports, functions, classes = [], [], []

    def walk(node, prefix, in_class):
        for ch in ast.iter_child_nodes(node):
            if isinstance(ch, FUNC_NODES):
                q = prefix + ch.name
                functions.append({
                    "name": ch.name, "qualname": q, "line": ch.lineno,
                    "endLine": getattr(ch, "end_lineno", ch.lineno),
                    "complexity": complexity(ch),
                    "kind": "method" if in_class else "function",
                    "decorated": bool(ch.decorator_list),
                })
                walk(ch, q + ".", False)
            elif isinstance(ch, ast.ClassDef):
                q = prefix + ch.name
                classes.append({"name": ch.name, "qualname": q, "line": ch.lineno,
                                "endLine": getattr(ch, "end_lineno", ch.lineno)})
                walk(ch, q + ".", True)
            else:
                walk(ch, prefix, in_class)

    for n in ast.walk(tree):
        if isinstance(n, ast.Import):
            for a in n.names:
                imports.append({"module": a.name, "level": 0, "names": [], "line": n.lineno})
        elif isinstance(n, ast.ImportFrom):
            imports.append({"module": n.module or "", "level": n.level,
                            "names": [a.name for a in n.names], "line": n.lineno})
    walk(tree, "", False)
    return imports, functions, classes


def analyze(path):
    out = {"path": path, "loc": 0, "sloc": 0, "imports": [], "functions": [],
           "classes": [], "markers": [], "error": None}
    try:
        with open(path, "rb") as fh:
            raw = fh.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            out["error"] = "skipped: file larger than %d bytes" % MAX_BYTES
            return out
        text = raw.decode("utf-8", errors="replace")
        lines = text.splitlines()
        out["loc"] = len(lines)
        out["sloc"] = sum(1 for l in lines if l.strip() and not l.strip().startswith("#"))
        out["markers"] = [{"line": i + 1, "text": l.strip()[:120]}
                          for i, l in enumerate(lines) if MARKER_RE.search(l)]
        tree = ast.parse(text, filename=path)
        out["imports"], out["functions"], out["classes"] = collect(tree)
    except SyntaxError as e:
        out["error"] = "SyntaxError line %s: %s" % (e.lineno, e.msg)
    except Exception as e:  # never crash the batch
        out["error"] = "%s: %s" % (type(e).__name__, e)
    return out


if __name__ == "__main__":
    paths = json.load(sys.stdin)
    stdlib = sorted(getattr(sys, "stdlib_module_names", []))
    if len(paths) > 150:
        # parse-only workers (ast.parse never executes the analyzed code); big repos are CPU bound
        import multiprocessing as mp
        with mp.Pool(min(8, os.cpu_count() or 1)) as pool:
            files = pool.map(analyze, paths, chunksize=40)
    else:
        files = [analyze(p) for p in paths]
    json.dump({"stdlib": stdlib, "files": files}, sys.stdout)
