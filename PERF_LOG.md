# PERF_LOG
(date, scenario, analysis time, layout time, FPS, notes)

## 2026-12-13 M8
Machine: macOS, 12 logical cores, Intel UHD 630 (Metal via ANGLE for GPU runs).
Synthetic repo: `node scripts/genrepo.mjs <dir> 5000 100` = 5000 Python files, 622,728 LOC, 76,139 functions, 12.5k import edges.

| scenario | before | after |
|---|---|---|
| analysis, 5k files / 623k LOC (cold, no git) | 24.4 s (17.3 s Python parse) | 5.7 s total (CLI-measured): parse 4.9 s, graph+risk 0.5 s, layout 0.15 s; no-change refresh 0.12 s |
| recall-agent analysis (652 files) | 3-5 s | unchanged (below parallel threshold effects) |
| render, recall-agent (387 bldgs), real GPU | 60 FPS (vsync cap) | |
| render, synthetic 5000 bldgs, real GPU, default | 60 FPS (vsync cap) | |
| same, low-quality mode | 60 FPS | |
| software GL (SwiftShader, CPU) | 3-6 FPS even for 387 bldgs: fill-rate/bloom bound; only useful for tests, not a perf number | |
| load page -> ready (5k bldgs, 27 MB graph.json) | 1.8 s | |
| JS heap at 5k buildings | 78 MB | |
| full placeBuildings at 5000 | 38 ms (so live animation at half rate above 2000 bldgs) | |

Fix: py/pyast.py uses a multiprocessing pool (parse only) above 150 files; batch size 400 -> 4000.
Caveat: 60 FPS is the vsync ceiling; real headroom not measured. Synthetic repo has 25 services, so file-level view was forced with ?view=file.

## 2026-12-13 cycle 4 (structure analysis)
Synthetic 5k files / 623k LOC: analysis 5.7 s -> 8.0 s (CLI-measured) after adding duplicate-block hashing (~2.3 s), cycles (Tarjan, iterative) and orphans (negligible).

## 2026-12-13 cycle 8
Time-travel timeline, recall-agent, 24 frames: 26.5 s to build (incremental analysis in a clone), 15.2 MB of diffs (forward + backward).

## 2026-12-13 cycle 11 (tree-sitter)
Code City itself (128 files, 66 code): analysis 0.8 s with WASM grammars (exact AST for JS/TS/Go/Java/Rust/C/C++/C#/Ruby/PHP/shell).

## 2026-12-13 cycle 14 (dead names, god files)
Synthetic 5k files: analysis ~8 s -> 10.9 s (identifier counting per file at parse time, cached by mtime).

## 2026-12-13 cycle 27 re-check
Synthetic 5k files, real GPU (Intel UHD 630/Metal): 60 FPS default, 52.8 FPS low-detail toggle path, placeBuildings 38.8 ms, load-to-ready 1.8 s, heap 87 MB; analysis 11.0 s (all analyzers on).

## 2026-12-13 cycle 30 (analysis speed)
node_modules/three (1269 files, real JS): 15.0 s -> 6.7 s. Changes: skip minified/generated blobs (avg line > 300 chars, > 50 KB), tree-sitter walk uses cursor getters and skips strings/comments/irrelevant nodes (output identical on 800 files vs the previous walker), cheap pre-checks in env/sql scanners, redact() compiles its regexes once. Synthetic 5k Python: 11.0 s -> 8.7 s.

## 2026-12-13 cycle 36 (20k files)
Synthetic 20k files / 182k functions: analysis 23.6 s, 912 MB peak RSS, graph.json 78 MB. Found a real bug: client crashed (RangeError, Math.max(...200k nodes)) so the page never became ready; fixed with reduce (also in roads.ts and people.ts). After fix on real GPU: load-to-ready 3.9 s, 60 FPS, placeBuildings 143 ms, heap 290 MB.

## cycle 47
Live/incremental builds reuse the parsed git log while HEAD is unchanged (was a full `git log --numstat` per update).

c53 recall-agent (real GPU): analysis 4.3 s, load-to-ready 376 ms, 60 FPS, heap 23 MB, placeBuildings 5 ms. No regression after cycles 49-52.

c63b CPython Lib/test (1.6k files): refresh 35.2 s -> 12.0 s. Cause: api.ts ran /urlpatterns/.test(whole file) once per line (quadratic); a 350 KB file cost 1.8 s, now 13 ms. Also hoisted a per-line RegExp compile and moved redact to kept hits only.
