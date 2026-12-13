# STATUS
Read this first after any context loss.

## Done
M1–M7 (analyzer, layout, risk, renderer, interaction, live updates). See CODE_CITY_PLAN.md progress log.

## In progress
Part 1 complete (M7 close-out, M8, CLI, README+demo, final visual review). Part 2 loop: cycle 1 (dependency manifests) DONE; cycle 2 (API surface) DONE; cycle 3 (secrets + infra panel) DONE; cycle 4 (structure) DONE; cycle 5 (people/hotspots) DONE; cycle 6 (insight tabs + search) DONE; cycle 7 (static export + PNG) DONE; cycle 8 (time travel) DONE; cycle 9 (accessibility, shortcuts, bookmarks) DONE; cycle 10 (summaries) DONE; cycle 11 = tree-sitter (WASM) grammars for JS/TS/Go/Java/Rust.

## Next
1. M8 perf (synthetic 5k files) -> PERF_LOG.md
2. CLI bin/code-city.mjs (+ name resolution/clone)
3. README + demo summary
4. Final visual review at 2x DPR
5. Part 2 loop from IMPROVEMENT_BACKLOG.md

## Run / test
- `npm run build:web && npx tsx src/cli.ts target/recall-agent --no-open --port=4173`
- `npx tsc --noEmit && npx vitest run`
- Screenshots: `node scripts/shoot.mjs <url> screenshots/<prefix> overview`
- Live-change test copies the target to the scratchpad (never edit target/).


Cycle 11 (tree-sitter multi-language) DONE. Cycle 12 = SQL/data-flow (tables, migrations) + env var inventory.

Cycle 12 (env inventory) DONE. Cycle 13 = SQL tables/migrations (data flow).

Cycle 14 (dead function names + very-large-file labels) DONE. Cycle 15 = cycle edges on roads + dependency bridges by declared status.

Cycle 15 (cycle roads + undeclared-package chips) DONE. Cycle 16 = diff view between two commits / changed-since-last-commit overlay.

Cycle 16 (uncommitted-changes color mode) DONE. Cycle 17 = queues/gRPC/GraphQL in API surface.

Cycle 17 (queues, gRPC, GraphQL in API surface) DONE. Cycle 18 = label collision avoidance + horizon seam polish.

Cycle 18 (label collision avoidance) DONE. Cycle 19 = guided tour (narrated, from measured findings).

Cycle 19 (guided tour) DONE. Cycle 20 = screen-reader/high-contrast accessibility pass.

Cycle 20 (a11y: screen-reader live region, high-contrast mode K, focus rings, tab roles) DONE. Cycle 21 = author alias merging.

Cycle 21 (author alias merging) DONE. Cycle 22 = refactor Code City's own god functions (build(), buildCity) behind tests.

Cycle 22 (refactor: computeStructure + rollupMetrics extracted from build(); complexity 120 -> 96) DONE. Cycle 23 = unused declared deps in the city + license summary view.

Cycle 23 (license summary in Deps tab, lockfile-only) DONE. Cycle 24 = Python license/version info from requirements pins? (no: offline) -> instead service-level live updates or diff between two commits.

Cycle 24 (time travel shows net 'vs now' file changes) DONE. Cycle 25 = test on a second kind of repo: build a local multi-service fixture (compose + Go + TS) and review.

Cycle 25 (multi-language fixture review) DONE. Cycle 26 = service-level view live updates? / refresh docs.

Cycle 26 (test-to-code static links, untested list) DONE. Cycle 27 = perf re-check at 5k + GPU numbers; then service-view live updates.

Cycle 27 (service view reloads on change; perf re-check OK) DONE. Cycle 28 = static export includes new tabs? verify; then weather/time-of-day.

Cycle 28 (docs-to-code links, unresolved path mentions) DONE. Cycle 29 = static export check with all new tabs; weather/time-of-day only if time.

Cycle 29 (static export verified with all tabs + landmark labels for riskiest/most-imported/API-entry files) DONE. Cycle 30 = open.

Cycle 30 (analysis speed on real JS: 15 s -> 6.7 s) DONE. Cycle 31 = try other node_modules packages (TS, Go-free) for correctness review.

Cycle 31 (dead-name precision on libraries: skip exported + class members) DONE. Cycle 32 = visual review of three.js city.

Cycle 32 (label sizes scale with city span; three.js city reviewed) DONE. Cycle 33 = open.

Cycle 33 (secret false positives on real libs: CONSTANT_CASE/snake_case/urn values) DONE. Cycle 34 = open.

Cycle 34 (infrastructure lots: teal, always visible, labelled) DONE. Cycle 35 = open.

Cycle 35 (compose services jump to their build directory) DONE. Cycle 36 = open.

Cycle 36 (20k-file scale test; spread-overflow crash fixed) DONE. Cycle 37 = open (idea: omit function nodes from graph payload above N to cut 78 MB).

Cycle 37 (payload trim above 60k nodes: 6 most complex functions per file) DONE. Cycle 38 = open.

Cycle 38 (README screenshots refreshed at 2x with new UI) DONE. Cycle 39 = open.

Cycle 39 (empty-repo robustness: shader crash with 0 buildings fixed + empty-state message, tested) DONE. Cycle 40 = open.

Cycle 40 (security: escaped repo-controlled strings in tooltip/toast/bookmark/HUD/time-travel label; XSS regression test) DONE. Cycle 41 = open.

Cycle 41 (server hardening: Host check vs DNS rebinding, Origin check on POST and WebSocket) DONE. Cycle 42 = open.

Cycle 42 (git hardening: analyzed repo's .git/config can no longer execute programs) DONE. Cycle 43 = open.

Cycle 43 (symlinks never followed) DONE. Cycle 44 = open.

Cycle 44 (ReDoS probe clean; docs/FINAL_REPORT.md written for the wake-up report) DONE. Cycle 45 = open.

Cycle 45 (keyboard walk through riskiest files: ] and [) DONE. Cycle 46 = open.

Cycle 46 (first-visit welcome card) DONE. Cycle 47 = open.

Cycle 47 (git log cached by HEAD for live updates) DONE. Cycle 48 = open.

Cycle 48 (lighting moods night/dusk/dawn on N; data colors untouched) DONE. Cycle 49 = open.

Cycle 49 (flat repos: root-level code can be product) DONE. Cycle 50 = open.

Cycle 50 (visual re-check of flat asyncio after root-zone change: renders, 132 import edges, 0 errors; HUD 'roads' counts inter-district roads only so a flat package shows 0) DONE. Cycle 51 = open.

Cycle 51 (HUD says 'roads (between districts)' so flat repos with file imports are not misread as 'no imports') DONE. Cycle 52 = open.

Cycle 52 (root-level test_*/*_test/*.spec files in flat repos get role=tests; test added; 98 tests green) DONE. Cycle 53 = open.

Cycle 53 (audit of stdlib email/unittest/importlib/concurrent + vite: sane zones, no false secrets; perf recheck 60 FPS) DONE. Cycle 54 = open.

Cycle 54 (FINAL_REPORT updated for cycles 49-53) DONE. Cycle 55 = open.

Cycle 55 (REAL BUG: tests/ dirs and test_*/*_test files nested in product packages were counted as product, inflating risk and the untested list; now role=tests via isTestFile; test added; 99 green) DONE. Cycle 56 = open.

Cycle 56 (tests/ dirs are no longer listed as product subsystems; visual check of nested-tests fixture: tests sit as a reduced-scale sub-district; 99 green) DONE. Cycle 57 = open.

Cycle 57 (audit: nested test files add no dead-name or risk noise; risk scores sane on recall-agent) DONE. Cycle 58 = open.

Cycle 58 (isTestFile edge-case test: lookalikes like latest.py/contest/ are not tests; 100 green) DONE. Cycle 59 = open.

Cycle 59 (test-file conventions for Ruby *_spec.rb/_test.rb and Java/Kotlin/C#/PHP *Test(s)/IT classes; lookalikes Latest/Contest excluded; 100 green) DONE. Cycle 60 = open.

Cycle 60 (README documents test-file detection rules) DONE. Cycle 61 = open.

Cycle 61 (HUD shows district roads and file-import count separately; flat repos no longer look import-free) DONE. Cycle 62 = open.

Cycle 62 (Python decorated functions are never reported as unreferenced names; pyast emits decorated, metrics.decorated; test added; recall-agent dead count unchanged at 7; 100 green) DONE. Cycle 63 = open.

Cycle 63 (Python class methods are no longer listed as dead names, like other languages; recall-agent 7 -> 2 real top-level candidates, stdlib http 27 -> 1; README + test; 100 green) DONE. Cycle 64 = open.

Cycle 64 (REAL PERF BUG: scanApi tested the whole file for 'urlpatterns' on every line = quadratic; stdlib Lib/test analysis 35 s -> 12 s; regression test; 101 green) DONE. Cycle 65 = open.

Cycle 65 (perf audit: no other whole-text-per-line scanners; playwright-core, three/src, @types, typescript analyze in ~1-2 s; remaining Lib/test cost is Python ast subprocess) DONE. Cycle 66 = open.

Cycle 66 (restarted the live city on :4300 with the current analyzer and web build) DONE. Cycle 67 = open.

Cycle 67 (REQUEST TRACE step 1: Python call graph from ast calls + import bindings, entry points (http routes/decorators, do_* handlers, handler names, __main__), exact/inferred/unknown/external call kinds with file:line, meta.trace; 3 tests; 104 green; recall-agent: 2633 calls = 1086 exact, 691 inferred, 673 external, 183 unknown) DONE. Cycle 68 = Trace tab UI.

Cycle 68 (REQUEST TRACE step 2: Trace tab + 3D player. Entry list, play/pause/step/speed, hop breadcrumb, hop list with file:line, solid cyan exact / dashed violet inferred / dashed '?' unknown / island-bound external arcs, pulse + landing ring, everything else dims, roads and bridges hidden while tracing, Space toggles; src/trace.ts expandTrace (depth 10, 150 hops, repeats not re-walked); browser test; 108 green; screenshots c68) DONE. Cycle 69 = trace polish + other languages.

Cycle 69 (A6: Top-10 riskiest open by default when the window is tall enough, state sticks; visible 'risk heat' button in the HUD toggling the heat layer; screenshot c69) DONE. Cycle 70 = A2 selection-based arcs.

Cycle 70 (A2: roads and bridges are faint in the overview (0.4x opacity, half-strength particles); selecting a building/district/package lights its connections (1.9x) with import/use count labels on the 10 strongest and fades the rest to 8%; screenshots c70a/c70b) DONE. Cycle 71 = A4 side panel redesign.

Cycle 71 (stability: commit 2278f97 went in with 3 browser tests red under parallel load (my chained commit did not gate on the result). Cause: too many software-GL browsers at once + a duplicate test port. Fix: vitest.config maxWorkers 3, unique port for smoke; 108 green twice in a row) DONE. Cycle 72 = A4 side panel redesign.

Cycle 72 (A4 side panel: padded fixed-width HUD, stat grid (buildings/districts/high-risk/roads/imports/bridges), 2-column toolbar, one scrollable tab bar placed under the toolbar, collapsible Layers/Filters below, HUD height follows the free space above the top-10/minimap stack so nothing overlaps; screenshots c72; 108 green) DONE. Cycle 73 = A7 minimap viewport rectangle + click-to-fly.

Cycle 73 (A7: minimap shows the camera's ground footprint as a polygon, re-bakes when the colour mode changes so it matches the city, pointer cursor + click-to-fly; A3 label LOD was done in earlier cycles (span-scaled district/landmark labels, screen-space collision avoidance, far fade)) DONE. Cycle 74 = A1 colour variety.

Cycle 74 (A1: 14-hue service palette (sky, violet, teal, lilac, mint, indigo, cyan, purple, sea-green, periwinkle...), no amber/red/hot pink; legend follows automatically; screenshot c74) DONE. Cycle 75 = A5 ground/bloom/rim.

Cycle 75 (A5: cool rim light on building silhouettes (never amber/red); fog, bloom, horizon glow and grid already existed; NOT done: planar reflections and depth of field (cost vs. label legibility), logged in backlog) DONE. Cycle 76 = A8 timeline markers + animated growth.

Cycle 76 (A8: timeline commit markers: one tick per sampled commit, height = files changed (from real diffs), hover title with date/subject, click to jump, current tick lit and past ticks brighter; growth animation already existed; screenshot c76) DONE. Cycle 77 = blast radius.

Cycle 77 (C: blast radius. src/blast.ts (importers BFS, cycle safe, product/tests split), detail-panel section with counts + 'highlight on map' spotlight of everything that depends on the file; static imports only, labelled; 2 tests; screenshot c77) DONE. Cycle 78 = dead-code/orphan ghosting.

Cycle 78 (C: ghost mode layer: product files nothing imports or holding never-referenced names fade to ghosts (darker, fewer lit windows), the rest brighten slightly; screenshot c78) DONE. Cycle 79 = diff of two commits.

Cycle 79 (C: compare two points in history: pick any sampled commit, see net files added/changed/removed between it and the point on screen (composed from the recorded diffs), 'highlight changes' lights those files; scripts/cmpshot.mjs; screenshot c79; limitation: sampled commits only, file level) DONE. Cycle 80 = FPS/quality indicator with auto-degrade.

Cycle 80 (C: FPS/quality indicator bottom-left (click toggles low quality); sustained <24 fps for 3 s switches to low-quality mode once with a toast, never in automated browsers; 110 green) DONE. Cycle 81 = Trace for JS/TS/Go via tree-sitter, or district summaries.

Cycle 81 (static export verified with the new features: trace tab, player and hop list work from file:// with 0 errors (150 hops capped); scripts/statictrace.mjs; export 3.4 -> 4.0 MB because of meta.trace) DONE. Cycle 82 = trace for JS/TS.

Cycle 82 (REQUEST TRACE for JS/TS: tree-sitter walker records call sites and import bindings (named/default/namespace/require), calls.ts resolves them through the language's import resolver; this.x() inferred, unique-method inference, computed = unknown, packages = external hops; entries = routes with inline handlers + entry files by name; anonymous functions get per-line ids; Code_City itself: 752 exact / 24 inferred / 16 unknown / 113 external; test added) DONE. Cycle 83 = trace in Go/Java? or UI polish.
Cycle 83: README + FINAL_REPORT refreshed for cycles 67-82; c83 JS-trace visual check done.
Cycle 84: home page (code-city with no args): saved cities + build from path/name/GitHub URL, ⌂ Home link in HUD. 113 tests green.
Cycle 85: home page asks before cloning (needsClone confirm); button re-enabled; vitest ignores target/. 113 green.
Cycle 86: fixed home page script syntax error; test parses page script.
Cycle 87: time travel starts from an empty city (frame 0, before the first commit), then the first commit. history.ts + client label + tests. 113 green.
Cycle 88: client crash on repos whose outbound queue/publish API entries have no host (horizon): search label fell back to undefined.toLowerCase(). Fixed in ui.ts.
Cycle 89: trailer pipeline (scripts/trailer.mjs deterministic capture with fake clock, scripts/encode.swift H.264 via AVFoundation), 48s 1080p mp4 + post copy in trailer/.
Cycle 90: trailer v2: trace segment slowed (3 hops, 2 s each, camera framed on those buildings), synthesized ambient music (scripts/music.py) muxed in (scripts/mux.swift). __cityApi.tracer test hook added.
