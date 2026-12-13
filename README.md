# Code City

A live 3D night-city of a software repository. Every building, road and flickering window comes from real analysis of the repo: static parsing, git history and import graphs. Nothing is invented; anything inferred is labeled *inferred*.

![overview](docs/img/city-overview.png)

## Features

- **The city:** file = building (height from size or complexity), directory = district, function = window, import = road, external dependency = bridge to an outer island. Risk is the only thing that glows amber or red.
- **Risk and quality:** a documented risk formula (churn, complexity, size, secrets, test links), dead-name and orphan "ghost" mode, import cycles in hot pink, duplicate code, large files, risk heat map.
- **Request trace:** pick an entry point (HTTP route, `__main__`, CLI, JS entry) and watch a pulse follow the static call graph building to building with file:line. Exact, inferred, unknown and external hops look different; nothing is invented. Python and JS/TS.
- **Blast radius:** select a file to light everything that depends on it, with count-labelled import roads.
- **Time travel:** scrub from an empty city through up to 24 commits, with commit ticks and a compare view between two points in history.
- **Insight tabs:** Trace, People (key-person files), Structure, API surface, Deps, Env, Data, Docs, Secrets (file:line only, never values).
- **Live:** a file watcher pushes diffs; buildings rise, crumble and shift without moving the camera.
- **Home page:** `npx code-city` with no arguments opens saved cities or builds one from a path, name or GitHub URL (asks before cloning).
- **Sharing and access:** single-file static HTML export, color-blind-safe palette, reduced-motion mode, FPS indicator with auto-degrade.
- **Safe by design:** the analyzed repo is read-only and its code is parsed, never executed; the local server only answers loopback requests.
- **Languages:** Python (exact, stdlib `ast`), JS/TS/TSX, Go, Java, Rust, C/C++, C#, Ruby, PHP and shell (tree-sitter), others approximate.

## Setup and usage

```bash
npm install
npx code-city                       # home page (no repo given): open a saved city or build one from another repo
npx code-city <repo-path | name | owner/name | github-url>     # analyze, serve, open the browser, watch for changes
npx code-city export <repo> [--out=city.html]   # one self-contained HTML file (no server; absolute paths removed)
# options: --no-open  --no-watch  --port=4173      (also: npm run analyze -- <repo> writes .cache/<repo>/graph.json)
```

- A bare name is searched in the current dir, `target/`, the parent dir, `~/Projects`, `~/Code` and `~`.
- `owner/name` or a GitHub URL is cloned into `target/` (full history, hooks disabled, then made read-only). It is never pushed anywhere.
- The analyzed repo is **read-only input**. Its code is only *parsed* (Python `ast.parse` in an isolated, scrubbed-env process); it is never imported or executed. Git calls carry `-c` overrides so a hostile repo's own `.git/config` (fsmonitor, pager, external diff) cannot run programs.
- Optional `code-city.config.json` in the analyzed repo (or see `src/config.ts`) sets risk weights, thresholds, height scale and ignores.
- Tests: `npx tsc --noEmit && npx vitest run` (analyzers per language and feature, layout, risk, world, live updates, time travel, export, accessibility and a live browser test).

## Metaphor legend

| Repo thing | City thing |
|---|---|
| directory / package | district (flat plate, labeled) |
| file (or service, in service view) | building; height = `1.1·√SLOC` (true LOC in the panel) |
| functions | windows (lit windows ≈ functions) |
| tests / scripts / audit | separate zones at reduced scale; excluded from product risk. Test files inside product code (a `tests/` dir, `test_*.py`, `*_test.go`, `*.spec.ts`, `*_spec.rb`, `FooTest.java` …) are treated as tests too |
| non-code files | flat "archive" lots (hidden by default) |
| infra / schema files (compose, Dockerfile, CI, k8s, terraform, proto) | teal flat lots, always visible, labeled |
| notable files (riskiest, most imported, first HTTP entry) | small name labels above their roofs |
| import coupling | elevated roads with traffic particles (direction = import direction) |
| third-party packages, runtime systems | bridges to the outer island (runtime systems are *inferred* from literal evidence) |
| issues (complexity, broken imports) | dark / flickering windows, smoke, sparks |
| risk | amber = watch, red + lean + sway + roof beacon = high. Amber and red are used **only** for risk |
| live edit | cyan pulse = new/edited, red pulse + crumble = deleted |

Interaction: click a building for the detail panel, `/` to search (fly-to), layers, filters, color modes (zone / owner / churn / language / structure / hotspot / uncommitted changes), a guided tour (`U`), insight tabs (People, Structure, API, Deps, Infra, Env, Data, Docs, Secrets), minimap, top-10 riskiest with a tour, low-quality mode, a risk heat-map layer, and a file-level / service-level toggle (default: file-level when fewer than ~20 services are detected).

![detail](docs/img/detail-go_pra_engine_parse_py.png)
![heat](docs/img/heat-overview.png)
![insight tabs](docs/img/tabs-api.png)
![hotspot color mode](docs/img/hotspot.png)

## Risk formula

Per file (0–100), transparent and configurable:

```
score = max( 100 · Σ(wᵢ·nᵢ) / Σ(w of factors that have data),   40 · max(n_complexity, n_size, n_failingTests) )
```

| factor | weight | normalization `nᵢ` (0..1) |
|---|---|---|
| complexity (max McCabe) | .22 | absolute ramp 5 → 15 |
| size (SLOC) | .12 | absolute ramp 150 → 800 |
| churn (30 days before the newest commit) | .18 | percentile rank × clamp(raw/5) |
| coupling (fan-in + fan-out) | .16 | percentile rank × clamp(raw/10) |
| authors | .05 | min(1, (n−1)/4) |
| debt (TODO/FIXME markers) | .05 | min(1, markers/5) |
| test gap (static: no test-zone file imports it) | .12 | 0/1, scaled for trivial files |
| failing tests | .20 | **no data** unless safely sandboxed (see below) |
| lint | .10 | **no data** (never run) |

Factors with no data are dropped and the rest re-normalized; the panel lists them. Absolute thresholds mean a healthy repo can look calm. Bands: watch ≥ 35, high ≥ 60, critical ≥ 80. Directory/repo rollup = 0.6·SLOC-weighted mean + 0.4·max (repo score counts product files only).

**Pytest/coverage:** only allowed on a throwaway copy, with no network, a scrubbed env and a timeout. For the demo repo this was **skipped** (its tests need the product's dependencies, which would have to be installed), so failing-tests, lint and coverage show "no data" and the static test-gap factor is used instead.

## JSON schema (summary)

`.cache/<repo>/graph.json` (full reference: [docs/SCHEMA.md](docs/SCHEMA.md)):

- `nodes[]`: `{id, kind: repo|dir|file|function|external, path, lang, role: product|tests|aux, service, metrics{…}, risk{score, level, factors[]}, owners[]}`
- `edges[]`: `{from, to, kind: import|external|http|process|config, confidence: detected|inferred, evidence[]}`
- `issues[]`: `{nodeId, source: todo|parse-error|broken-import|complexity, severity, line}`
- `meta`: repo, commit, zones, services, risk config, git window, `seq`, unparsable files.

`layout.json` holds deterministic treemap rectangles per node plus road/bridge/island geometry. Live updates are `{type:"diff", seq, graph, layout, notes}` messages on `ws://…/live`.

## Dependencies and API surface

- **Dependencies panel** (HUD): reads `requirements*.txt/.in`, lock files (`*.lock.txt`, `package-lock.json`), `pyproject.toml`, `package.json`, `go.mod`, `Cargo.toml`. Shows direct vs transitive, versions, scope, license (when the lock has it), declared-but-no-import-seen and imported-but-undeclared packages. Selecting a package on the outer island shows where it is declared.
- **API surface panel**: HTTP/WebSocket routes the repo exposes (decorators, route tables, express/go routers), scheduled jobs, CLI entry points, and outbound hosts, each with file:line. Buildings that expose routes get a green halo. Pattern-based: routes built dynamically at runtime are not visible, and bare URL literals are labeled *inferred*.

- **Secret-looking strings**: pattern + entropy heuristic over code and config files (`.env`, yaml, json, …). Only `file:line` and a kind label are stored; the value is never kept, logged or sent to the browser, and evidence snippets and URL query strings are redacted. A file with one is rated high risk.
- **Infrastructure panel**: Dockerfiles, compose services, GitHub/GitLab/CircleCI workflows (jobs, triggers, cron schedules), Kubernetes kinds, Makefile targets and Terraform resources, with file:line. (Panel only; not drawn in the city yet.)

- **Structure panel + color mode**: import cycles (Tarjan SCC over product imports), duplicated blocks (whitespace-insensitive 6-line windows), files with no static importer (entry points and dynamically loaded plugins look like this too, and the panel says so) and hubs.

- **People & hotspots panel + color mode**: per-author footprint, key-person files (one author wrote >= 90% of an important file) and hotspots (change frequency x complexity). Only shown when git history exists.

## Request trace, blast radius and analysis views

**Trace tab.** Entry points (HTTP routes with inline handlers, `do_GET`-style methods, `__main__` guards, JS/TS entry files) are expanded into a static call graph for Python and JS/TS. A glowing pulse hops building to building with file:line, play/pause/step/speed and a breadcrumb; everything else dims. Exact hops are solid, inferred hops (`self.x`, unique method names, default imports) are dashed violet, unresolved or dynamic calls end in a "?" stub, external calls go to the island. Nothing is invented: names the repo never defines are omitted. Route tables and handlers passed by reference are listed as "not traceable". Replaying a recorded runtime trace is **not implemented**.

**Selection.** Selecting a file lights its import roads with count labels and shows its **blast radius** (reverse-import dependents; lit on the city). Layers add **ghost** mode (orphans darkened) and cycle highlighting. The timeline shows commit ticks and can **compare** two sampled commits (file level). An FPS indicator auto-degrades quality below 24 fps. `scripts/cmpshot.mjs` and `scripts/statictrace.mjs` are screenshot/export check helpers.

## Accessibility and shortcuts

Layers → **color-blind-safe risk colors** (yellow / hot pink instead of amber / red; risk is also encoded by lean, beacons and numbers) and **reduced motion** (on by default when the OS asks for it: no sway, drifting particles or animated camera). Preferences, and **★ saved camera views** (per repo), persist in localStorage. Press **?** for shortcuts: `/` search, `R` reset view, `B` save view, `1-9` jump to a saved view, `H` heat-map, `D` damage, `G` gates, `C` cycle color mode, `T` time travel, `M` reduced motion.

## Docs
The Docs tab links .md/.rst files to the repo files they mention (backticked or plain paths; bare names only if unique) and lists paths that match nothing: stale docs or planned files. Static text matching.

## Test links
Detail panel lists test files that import a product file; the Structure tab lists sizeable product files no test imports. This is import evidence only, not coverage.

## Dead names and large files
Structure tab: function names that appear exactly once in the repo (inferred; dynamic calls and public APIs are invisible). Class methods, exported functions and decorated Python functions are never listed, since frameworks and callers outside the repo reach them by name and files with >=600 SLOC, >=40 functions or complexity sum >=250.

## Environment variables
The Env tab lists variables read by code (`os.environ`, `process.env`, `os.Getenv`, `env::var`, `System.getenv`, ...) against those declared in `.env.example`, compose `environment:` and Dockerfile `ENV`/`ARG`. Names and file:line only; values are never read into the graph. Static patterns, so dynamically built names are missed.

## Languages
Python uses the stdlib `ast` (exact). JS/TS/TSX, Go, Java, Rust, C/C++, C#, Ruby, PHP and shell use tree-sitter WASM grammars (exact complexity, functions, classes, imports; marked approximate if the file has syntax errors). Imports resolve to internal files (Go modules, Java packages, Rust `crate::`, C includes, ESM `./x.js`->`x.ts`) or to external packages. Other languages fall back to a line-based approximation.

## Time travel

HUD → **⏱ time travel** scrubs through up to 24 sampled commits (first-parent history). The server checks them out one by one in a **throwaway local clone** under `.cache/` (hooks disabled, nothing executed, the original repo is never touched), analyzes each, and sends forward/backward diffs. Buildings keep their positions, so scrubbing shows files rising and crumbling as history unfolds; "now" returns to the live city (live updates are held back while you are in the past). Needs git history; not available in static exports. For the 118-commit demo repo it takes about 26 s to prepare and moves ~15 MB.

## Sharing

`code-city export <repo>` writes `.cache/<repo>/city.html`: the whole client, graph and layout in a single file (3.4 MB for the demo repo) that opens from disk. It is a snapshot (no live updates, no "open in editor"). The **📷 save PNG** button in the HUD saves the current view.

## Live updates

A file watcher re-parses only changed files and pushes a diff; existing buildings never move. New files rise, deleted ones crumble, risk glow/lean shifts smoothly, the camera is untouched. (File-level view only.)

## Performance

See [PERF_LOG.md](PERF_LOG.md). A synthetic 5,000-file / 623k-LOC Python repo analyzes in ~6 s and renders at 60 FPS (vsync cap) on an integrated Intel GPU.

## Known limits

Python gets exact analysis; other languages use regex heuristics (`quality: approximate`). Git renames are not followed. Churn reflects commits, so uncommitted edits change size/complexity/damage but not churn. Time travel is not implemented yet; see [IMPROVEMENT_BACKLOG.md](IMPROVEMENT_BACKLOG.md).
