# Code City: status report (kept current by the autonomous loop)

Where things stand is in `STATUS.md`; per-cycle history in `CYCLE_LOG.md`; decisions in `DECISIONS.md`; numbers in `PERF_LOG.md`; open ideas in `IMPROVEMENT_BACKLOG.md`.

## What it does now
Live 3D night-city of a repo (file = building, directory = district, function = window, imports = roads, dependencies = bridges). Insight tabs: People, Structure, API, Deps, Infra, Env, Data, Docs, Secrets. Color modes: zone, owner, churn, language, structure, hotspot, uncommitted changes. Guided tour, time travel (24 sampled commits), static export, keyboard shortcuts, bookmarks, color-blind and high-contrast modes, screen-reader live region.
Languages: Python (stdlib `ast`), JS/TS/TSX, Go, Java, Rust, C/C++, C#, Ruby, PHP, shell (tree-sitter WASM), everything else approximate.

## Added in cycles 67-83
Trace tab (Python + JS/TS static call graph, entry detection, animated 3D pulse, honest exact/inferred/unknown/external hops), selection-based road focus, blast radius, ghost orphans, commit-compare, timeline ticks, rim lighting, wider palette, redesigned HUD, FPS auto-degrade, static export includes the trace.

## Things that were NOT done or are limited (say so plainly)
- **pytest / coverage was skipped.** The target repo's tests need product dependencies (pypdf, numpy, ...); installing them exceeds the approved sandbox scope. Failing-tests, lint and coverage factors therefore show "no data". Ruff is never run. "Tested" means only that a test file imports the file (static link), not coverage.
- No outdated/vulnerable package data: that needs network or an offline advisory database. Not faked. License text comes only from lockfiles.
- Secret detection is heuristic (patterns plus entropy); values are never stored, only file:line and a kind.
- Dependency usage is static: "no import seen" is not "unused" (plugins, CLI tools, dynamic imports).
- Dead names, routes, queues, tables and env vars are text-pattern findings and labelled inferred where they are.
- Churn does not follow renames. Time travel is unavailable in static exports. The service view reloads on change instead of animating.
- Duplicate detection is whitespace-insensitive 6-line windows, not semantic.

## Hard-rule audits done (see CYCLE_LOG c39-c43)
- Analyzed repo is read-only; its code is parsed, never executed. Git calls carry `-c` overrides so a hostile `.git/config` (core.fsmonitor etc.) cannot run programs (proved with a marker script).
- Symlinks are never followed (a tracked link to /etc/passwd used to be analyzed).
- The local server only answers loopback Host headers and same-origin POST/WebSocket requests.
- Everything repo-controlled is HTML-escaped in the UI (a file named `<img onerror=...>` used to inject markup).
- Scanners were fed pathological long lines: no regex blow-up.

## Real bugs found by testing on other inputs
- Client crashed on very large repos (`Math.max(...200k)`); fixed, 20k files now 60 FPS.
- Empty repo failed shader compilation; fixed with an explanatory panel.
- Small multi-service dirs were demoted to "aux" and lost API/cycle detection; fixed via manifest rule.
- Long canvas labels were clipped; labels now shrink to fit and scale with city size.
- Analysis was quadratic on big Python files (whole-file regex per line in the API scan): CPython Lib/test took 35 s, now 12 s.
- Test files nested inside product packages (pkg/tests/, test_*.py, *.spec.ts) were counted as product; they are now tests.
- Flat packages (code directly in the repo root, e.g. CPython `asyncio`) were classed aux and lost cycles, hubs and risk; root code now competes like any zone, and root-level `test_*`/`*_test`/`*.spec.*` files are tests.
- The HUD "roads" count is inter-district only; a single-district repo shows 0 even though file imports exist (the edges are in the graph).

## Added limitations (trace and visuals)
- Trace is static: dynamic dispatch shows as unknown; route tables and by-reference handlers are not traceable; only Python and JS/TS.
- Recorded runtime trace replay is not implemented. Planar reflections and depth of field are not done. Edge "bundling" is district-level aggregation.
- Compare works on sampled commits at file level only.
