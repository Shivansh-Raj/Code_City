# CODE_CITY_PLAN.md

Target: https://github.com/Shivansh-Raj/recall-agent, cloned at `target/recall-agent` (HEAD 2026-12-05).
Status: **Plan approved with revisions (see "Revision 1" below). Implementation in progress.**

## Revision 1 (post-approval changes; these override the sections they touch)

1. **Granularity**: if fewer than ~20 services are detected, default to a **file-level city** (file = building, directory/subsystem = district, function = window). Service-level view (§2) stays as a UI toggle. recall-agent detects ~10 services, so it defaults to file-level.
2. **Height**: replaced `log2` with a power scale `h = clamp(k·sloc^0.5, hMin, hMax)`; true LOC always in the panel; complexity switch kept. Constants tuned from screenshots (M3).
3. **Risk**: complexity and size use **fixed configurable thresholds** (e.g. cyclomatic > 10 is bad regardless of other files); percentiles only for churn and coupling. A healthy-repo fixture must produce a mostly calm city (test added).
4. **Pytest/coverage**: only if run on a throwaway **copy**, with **no network**, a **scrubbed env** (no credentials), a **throwaway venv outside the repo**, and a **timeout**. If any cannot be guaranteed, skip and mark those factors "no data". No ruff. The final report states which path was taken.
5. **Milestone order** changed: thin end-to-end slice first (analyzer, deterministic layout, plain Three.js buildings and districts), then risk visuals, roads/bridges, interaction, polish, live updates (see §7, rewritten below).
6. **Mandatory visual review** with Playwright screenshots at first render, at the roads/bridges/risk milestone, and at the final milestone: self-critique, fix, re-screenshot at least once, and show them in the report.
7. Answers: project lives in `/Users/ssts/Projects/Code_City` (git init, `target/` ignored); `tests/` + `audit/` are separate zones excluded from product-risk rollups with a layer toggle; non-code files are "archive" lots hidden by default; `target/The_Hollow_Road` deleted; time travel deferred until after the final milestone.

---

## 1. What I found in the repo

| Fact | Value |
|---|---|
| What it is | "PRA", a read-only personal retrieval assistant over Gmail, Drive and Dropbox, reached via Telegram. Local LLM (Ollama), SQLite store, document extraction. Python 3.12. GPL-3.0 |
| Shape | **Single Python application with one package (`pra/`)**, not a monorepo or microservices. No Dockerfile, compose, k8s, CI or pyproject |
| Tracked files | 654 total: 381 `.py`, 181 `.txt`, 46 `.json`, 25 `.md`, 2 `.sql`, 1 `.swift`, 3 `.sh` |
| Python LOC | ~50.8k total. Product code `pra/` ≈ 10.0k. `tests/` 23.9k (89 files). `audit/` 9.2k (149 files). `scripts/` 4.4k (39). `spikes/` 0.65k (11) |
| `pra/` subsystems (py files / LOC) | `engine` 17/2888, `telegram` 15/2197, `docs` 15/1391 (+`extractors/`), `agent` 9/876, `providers` 4/706, `store` 5/675, `botcore` 7/508, `querycheck` 3/239, `tokentest` 3/712, plus ~14 root modules (`api.py`, `cli.py`, `http.py`, ...) |
| History | 118 commits, 2026-11-23 to 2026-12-05 (about 2 weeks, 3 authors: SHIVA 86, "PRA Auditor" 19, "PRA Lead" 13). Nearly all churn is recent, so churn will not discriminate well on its own |
| Imports | `pra.*` absolute imports (551 lines, mostly tests). Third-party: pypdf, python-docx, openpyxl, python-pptx, numpy, pytest. Many stdlib: subprocess, urllib/http, sqlite3, threading, concurrent |
| External runtime systems | Gmail API, Drive API, Dropbox, Telegram Bot API, WhatsApp Cloud API, Ollama (local HTTP), SQLite. Found by scanning `urllib`/`http.client`/`subprocess`/`sqlite3` usage in `pra/providers`, `pra/telegram`, `pra/agent/ollama.py`, `pra/store/db.py` |
| Tests | `unittest`/pytest style, 89 files, no coverage tooling configured, no linter or type-checker config |
| TODO/FIXME/HACK | 0 in `.py` (low-signal input for this repo) |
| Toolchain here | Python 3.12.10, Node 26, npm. No pytest, coverage or tree-sitter installed |

`audit/` is the repo's own adversarial evidence (probes, hostile samples, `audit/out` = 189 artifacts). It is not product code, so it is shown, but as a separate zone.

## 2. Service vs module for this repo

The prompt's "service" does not exist as a deployable unit here, so I define it explicitly and label it in the UI as **"subsystem (inferred)"**.

- **Zone (island/ward)** = top-level role: `product` (`pra/`), `tests/`, `audit/`, `scripts/`, `spikes/`, `docs`/`fixtures` (non-code, collapsed to a single flat "archive" lot).
- **Service → Building** = each direct sub-package of `pra/` (`engine`, `telegram`, `agent`, `docs`, `providers`, `store`, `botcore`, `querycheck`, `tokentest`), plus one synthetic building **`pra (core)`** for root-level modules. Rule is generic: *a directory that is a Python package (has `__init__.py` or ≥2 `.py` files) directly under the repo's primary package root becomes a service*. For non-product zones each top-level dir (`tests`, `audit`, `scripts`, `spikes`) is one building.
- **Module → district** = directories inside a service (e.g. `pra/docs/extractors`). Where a service has no subdirs, its districts are empty and the building stands alone; files are floors.
- **File → floor/slab**, **function/class → window** (one per top-level function or method).
- Detection is config-driven (`code-city.config.json: serviceRoots`) with auto-detect fallback (workspaces, `services/*`, `apps/*`, `packages/*`, Dockerfile/compose/k8s presence), so the tool is not hardwired to this repo.

## 3. Tech stack and why

- **One Node/TypeScript toolchain** for CLI, analyzer, server, and front end: a single `npm`-installable `code-city <path>` command.
- **Python parsing**: a small stdlib-`ast` helper (`analyzer/py/pyast.py`, run via `python3`, batch mode, JSON out). It gives exact imports, function/class spans, cyclomatic complexity and never needs a tree-sitter install for the main language. Zero new Python deps.
- **Other languages**: `web-tree-sitter` (WASM) grammars for TS/JS/Swift/SQL etc. when requested. Fallback: regex line-counter (LOC + import regex) labeled `approximate`. Only 1 `.swift` and 2 `.sql` files here, so this path is mostly exercised by tests, not the demo.
- **Server**: Fastify + `ws` (WebSocket), `chokidar` file watcher.
- **Front end**: Vite + TypeScript + Three.js, `InstancedMesh`, `postprocessing` (bloom, vignette), analysis in a Web Worker for layout.
- **Tests**: Vitest (analyzer + server), Playwright headless smoke test for the renderer.
- **Alternatives rejected**: pure-Python analyzer + separate JS front end (two toolchains, harder one-command UX); tree-sitter for Python (less exact complexity, extra native/WASM load for no gain).
- New dependencies are in Code City's own repo, not the analyzed repo. Target repo is never modified (read-only, git commands only).

## 4. Architecture

```
code-city <path>
  ├─ analyzer (Node)        walk → classify → parse (py helper / tree-sitter / regex) → git → tool reports → graph.json
  ├─ risk engine            pure function: metrics + config weights → score + explanation
  ├─ layout engine          deterministic treemap (seeded) → positions.json (cached, stable keys)
  ├─ server (Fastify + ws)  GET /graph, /file?path=, WS /live  (diff messages)
  ├─ watcher (chokidar)     debounce → re-analyze changed files only → recompute affected edges/risk → diff
  └─ web (Vite + Three.js)  loads graph+layout, renders city, applies diffs with animation
```

**Data model (`graph.json`, schemaVersion 1)**, documented in `docs/SCHEMA.md` and validated with JSON Schema in tests:
- `nodes[]`: `{id, kind: zone|service|module|file|function|external, path, name, lang, parent, metrics{loc, sloc, complexity, functions, classes, fanIn, fanOut, churn30d, churnTotal, authors, todo, ...}, risk{score, level, factors[{name, raw, normalized, weight, contribution}]}, issues[], provenance}`
- `edges[]`: `{from, to, kind: import|http|grpc|queue|config|external, weight, direction, confidence: "detected"|"inferred", evidence[{file,line}]}`
- `issues[]`: `{id, nodeId, line, severity 1-5, source: todo|linter|typecheck|test|complexity|parse-error, message}`
- `meta`: repo, commit, generatedAt, analyzerVersion, config hash, list of unparsable files, tool report availability.
- **Incremental protocol**: `{type:"diff", seq, nodesUpsert[], nodesRemove[], edgesUpsert[], edgesRemove[], riskChanged[]}`. Node IDs are path-based and stable.

**Edge detection for this repo**: import edges (AST, `confidence: detected` since imports are exact, but labeled `kind: import` = coupling, not runtime calls). Runtime service edges (Gmail/Drive/Telegram/Ollama) are detected by evidence patterns (URL host literals, client module use) in `pra/providers/*`, `pra/telegram/*`, `pra/agent/ollama.py`, and shown with `confidence: inferred` and file:line evidence. `subprocess` use is shown as an edge to a "child process" external node. Nothing is invented: no evidence means no road.

## 5. Metaphor mapping and formulas

All constants live in `code-city.config.json`. Defaults below.

**Geometry**
- Building height = `h = clamp(log2(1 + sloc) × 1.6, 1, 40)` (log scale so `engine` and `querycheck` both stay readable; the true LOC shows in the panel). Switchable to complexity.
- Footprint (area) = `√(files + 0.5 × functions)`, laid out by **squarified treemap**, seeded by sorted path, so it is deterministic. Districts are treemap cells with visible boundary curbs.
- Floors = files (stacked slabs inside the building, tallest-LOC proportional). Windows = functions (one lit window per function, window brightness = recency of change).
- Layout stability: positions are cached by node ID. New nodes are placed in a reserved gap in their parent cell. Existing nodes never move on updates. Full re-layout only on explicit "Re-layout".

**Roads and bridges**
- Road = service→service edge, width = `0.1 + 0.9 × min(1, log2(1+w)/log2(1+wmax))` where `w` = number of distinct import statements (or call sites for detected HTTP). Particles flow along direction; count ∝ width. Dashed/dimmer for `inferred`.
- Bridge = dependency edge to an `external` node. Outer island split into three rings: stdlib (grey), third-party packages (cool blue/violet), external runtime systems (Gmail, Ollama, ...) (teal). Distinct from the main city.

**Color language** (restrained; amber/red reserved for risk/damage)
- Base hue = **zone/layer**: product cyan, tests green-teal, audit violet, scripts slate, spikes grey-blue. Language is a trim-light color on the roof edge. Legend is in-app and in the README.
- Amber/red is used only for risk heat, issues, and damage.

**Risk score (0-100)**, computed per file, rolled up to modules and services:
```
risk = 100 × Σ(w_i × n_i) / Σ(w_i)    n_i ∈ [0,1], percentile-ranked within the repo unless noted
```
| Factor | raw input | normalization | default weight |
|---|---|---|---|
| complexity | max & mean cyclomatic per file | percentile of (0.6·max + 0.4·mean) | 0.22 |
| size | SLOC | percentile | 0.12 |
| churn | commits touching file in last 30d (fallback: all history, since repo is 2 weeks old) | percentile | 0.18 |
| coupling | fanIn + fanOut (internal import graph) | percentile | 0.16 |
| authors | distinct authors | min(1, (n-1)/4) | 0.05 |
| debt markers | TODO/FIXME/HACK/XXX | min(1, n/5) | 0.05 |
| lint/type issues | weighted by severity | min(1, weighted/10) | 0.10 (only if tool output exists) |
| test gap | no test file imports/names the module AND/OR coverage<threshold | 1 − coverage, or binary if no coverage data | 0.12 |
| failing tests | any failing test mapped to file | 0 or 1 | 0.20 (only when reports exist) |

Factors with no data source are **dropped and weights renormalized**, and the panel says so ("coverage: no data"). Risk bands: <35 healthy, 35-60 watch (amber), 60-80 high (orange-red), ≥80 critical (red). Every score displays its top factors with contributions ("why").

Service/module risk = `0.6 × LOC-weighted mean of file scores + 0.4 × max file score`.

**Damage and instability (all data-driven)**
- Issues → cracks/broken windows at the owning function's window; severity sets count and spark/smoke emission. Parse errors → boarded window.
- Risk ≥ 60 → sway amplitude `= 0.6° × (risk−60)/40` (disabled in low-quality mode), pulse rate ∝ risk, beacon on roof when ≥ 80.
- Healthy (risk < 35, tests present) → steady, cool light, no animation.

## 6. Data sources actually available here

- **Static**: Python AST (all `.py`), regex fallback for `.swift`, `.sql`, `.sh`. Non-code files (txt/json/pdf/md) become low "archive" lots, counted but not parsed (with a toggle).
- **Git** (`git log --numstat`, `--format`): churn, authorship, last-touched. Works on a 118-commit history.
- **Tool output**: none configured in the repo. I will **run pytest with coverage in a throwaway venv in the scratchpad only if you approve** (it needs installing pytest/coverage, and the repo's own rules require owner approval to add dependencies; this does not touch the repo). Otherwise those factors show "no data". Lint: I can optionally run `ruff` the same way. Both are off by default.
- Analyzer also accepts existing reports if present: JUnit XML, `coverage.json`, ruff/eslint/tsc JSON.
- **Ignore**: `.gitignore`, `node_modules`, `.venv*`, `__pycache__`, build/dist, vendored, plus configurable globs. Note `audit/out/*` (189 files) is tracked, so it will render as archive unless filtered.

## 7. Milestones (REVISED order; each has a testable outcome)

1. **M1 Analyzer core**: walker, ignores, classification, `pyast.py`, graph JSON + schema doc. *Test*: recall-agent gives 381 `.py` nodes, `pra.*` imports resolved, 0 crashes, unparsable files logged, schema validates.
2. **M2 Deterministic layout**: treemap (district = directory, building = file, zones separated). *Test*: two runs byte-identical; no overlaps; stable after adding a file.
3. **M3 Thin slice render**: Vite + Three.js, plain lit buildings + district boundaries, orbit camera, power-scale height, local server. *Test*: Playwright screenshot, canvas non-blank, building count = graph. **Visual review #1** (tune skyline).
4. **M4 Git + risk engine**: churn/authors, hybrid absolute/percentile formulas, config weights, explanations, optional sandboxed pytest/coverage. *Tests*: per-factor units, weights, renormalization, healthy-repo-is-calm.
5. **M5 Edges + risk visuals + roads/bridges/outer island + bloom/night look**. **Visual review #2.**
6. **M6 Interaction**: detail panel, search + fly-to, layers, filters, minimap, top-10, open-in-editor, service/file view toggle, legend.
7. **M7 Live updates**: watcher, incremental re-analysis, WS diffs, animation, stable camera/layout.
8. **M8 Performance/LOD/low-quality mode** (synthetic 5k-file repo).
9. **M9 CLI, README, demo summary.** **Visual review #3 (final).**
10. **Stretch**: time travel.

## 8. Risks, unknowns, performance

- **Fits poorly with "services"**: single app. Mitigated by the explicit, labeled, configurable definition in §2. Roads between subsystems are import coupling, not network calls. The UI says so.
- **Churn weakly informative** (2-week history): fallback to all-time and the panel says "window = 13 days". Time travel partly offsets it.
- **Test code dominates LOC (~47% of Python)**: tests are a separate zone and excluded from product-risk rollups by default, but show up as the "test gap" factor.
- **Unsafe content**: `audit/` contains hostile samples. The analyzer only reads text and never executes repo code. The AST helper uses `ast.parse` only, with a per-file size/time limit.
- **Large repos**: analysis streamed with a worker pool, per-file results cached by content hash; the renderer uses `InstancedMesh` per building class, LOD swapping floors/windows by camera distance, frustum culling, merged static geometry for districts, bloom downscaled in low mode. Function-level windows only generated within a distance budget.
- **Headless verification**: I can screenshot via Playwright, so I can verify visually rather than claim it.
- **Python 3 required** on the machine analyzing Python repos; if absent, falls back to regex (labeled approximate).

## 9. Assumptions

- The analyzed repo is read-only input; no network access beyond `npm install` for Code City's own dependencies.
- The dev machine is macOS with Python ≥3.9 and Node ≥20 (true here).
- "Open in editor" uses the `vscode://file/` URL scheme by default (configurable).
- A static web client served by the local server, bound to `127.0.0.1` only.

## 10. Open questions (recommended default in bold)

1. Where should the Code City project live? **`/Users/ssts/Projects/Code_City` itself (git init there), with `target/` gitignored**. 
2. May I install pytest + coverage (and optionally ruff) into a throwaway venv outside the repo, to feed real test and coverage data into risk? **Yes, pytest + coverage only.** If no, the coverage and failing-test factors are dropped and labeled "no data".
3. Should `tests/` and `audit/` be shown as districts? **Yes, as separate zones, excluded from product risk rollups, visible via a layer toggle.**
4. Should non-code files (181 `.txt`, 189 audit outputs, PDFs) appear? **As flat "archive" lots, hidden by default.**
5. Building height from LOC or complexity? **Log-scaled SLOC, switchable in the UI.**
6. The earlier-cloned `target/The_Hollow_Road` was from the interrupted first request. **Leave it unused; delete if you like.** I did not analyze it.
7. Time travel: **defer as stretch after M10.**

---
## Progress log / deviations
- **M4 (risk)**: implemented per Revision 1 (absolute thresholds for complexity/size/debt/authors; percentile only for churn and coupling, damped by `raw/floor`; hard-threshold floor so crossing an absolute limit reaches the "watch" band). Churn window is anchored at the newest commit, not the wall clock.
- **Sandboxed pytest/coverage: SKIPPED.** The sandbox itself (copy + scrubbed env + timeout + no network) is feasible, but recall-agent's tests need its product dependencies (pypdf, numpy, ...), which would need installs beyond the approved "pytest/coverage only", and running without them yields import failures that are environment noise, not code failures. So `failingTests`, `lint` and coverage are reported as "no data" and dropped from the score. The static "test gap" factor (is a product file imported by any test file?) is used instead and labeled as static evidence, not coverage.
- **M5 (visuals)**: roads are aggregated per district (service) pair instead of per file, because 1,018 file-level import edges would be an unreadable tangle; they are drawn as elevated arcs with directional traffic particles (not ground-routed streets). Bridges go from districts to outer-island chips. Runtime systems come only from literal evidence (URL hosts, `sqlite3`/`subprocess` imports) in product code and are all labeled `inferred`. WhatsApp and Dropbox have no host literal in recall-agent, so no road is drawn for them. Windows: lit windows ≈ number of functions (probability = functions / window cells), with faint glass for unlit ones. Visual reviews: 5 screenshot iterations (`screenshots/m5a..m5f`).
- **M6 (interaction)**: detail panel (path, owners, LOC/SLOC, complexity, churn, risk factors "why", issues, imports/imported-by links, VS Code link), search (`/`) with animated fly-to, filters (language, risk, recently changed, author), color modes (subsystem, ownership, churn, language), minimap, top-10 + guided tour, layer toggles. **Service-level view** is a second deterministic layout (`layout.serviceView`) selected by `?view=service` (page reload, camera not preserved). Not done: free-flight "fly-through" mode beyond the animated fly-to and the top-10 tour.

### M7 – live updates
- Incremental analyzer (mtime+size parse cache), graph diff, stable incremental layout (existing rects never move; new files use directory slack, then ancestor free space, then an overflow strip), chokidar watcher (350 ms debounce) and a `/live` WebSocket.
- Client: slot-based instances; new buildings rise with a cyan pulse, deleted ones crumble with a red pulse, risk glow/lean lerps, toasts describe changes; camera never reset. A seq gap triggers a full reload.
- Deviation/limit: service-level view does not live-update (shown in HUD). Churn follows commits, so uncommitted edits change size/complexity/damage but not churn.
- Tests: `tests/live.test.ts` (backend) and `tests/livebrowser.test.ts` (Playwright edit/add/delete).
