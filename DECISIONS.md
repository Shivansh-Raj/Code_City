# DECISIONS
- Live-change screenshots run against a throwaway COPY of recall-agent in the scratchpad (target/ is read-only input).
- M7 visual review: live screenshots (screenshots/m7live-*) show the new file rising with a cyan pulse and real knock-on effects of deleting pra/errors.py (broken-import damage + risk shifts in audit probes). Critique: toast stack of 6 covered the scene -> capped at 4 + "N more". Deleted-file crumble is too brief to catch with screenshots (slot is gone within ~1s); accepted.
- M8: perf is dominated by the Python AST walk -> multiprocessing pool inside py/pyast.py (parse-only, still `-I`, scrubbed env) instead of Node worker_threads (a worker would just spawn the same Python). Alternatives: tree-sitter (later, for other languages), caching on disk (not needed: refresh is 0.12 s).
- M8: FPS measured on real GPU via ANGLE/Metal headless (`GPU=1 node scripts/perf.mjs`). SwiftShader numbers are not representative. Rendering is already a single InstancedMesh per kind with shader-side windows, so no extra LOD meshes; labels fade by distance. Per-frame live animation throttled above 2000 buildings.
- CLI: `code-city <x>`: path -> bare name (searched in cwd, target/, parent, ~/Projects, ~/Code, ~) -> owner/name or GitHub URL (cloned into Code_City/target/, full history, hooks disabled, chmod a-w). Bare names are never guessed on GitHub (owner unknown). Clones go inside the project folder to honor "no edits outside project".
- Final visual review (2x DPR, GPU): edges are crisp (MSAA on, no jaggies seen), no blur. Fixed: Top-10 panel covered the main district (now collapsed by default, state kept across live updates); fly-to distance too close (windows read as huge flat panels) -> +45%. Removed a repo-specific `pra/` prefix strip in the Top-10 list. Remaining nits (backlog): hard horizon line where fog-colored ground meets sky in low street views; district labels overlap at shallow angles.
- Cycle 1 (deps): lock files (`*.lock.txt`, package-lock.json) are no longer dropped by the default ignore so versions can be read; they show as archive lots. "Declared but unused" is only reported as "no import seen" (static, alias-aware, tooling excluded for node) - never as "unused". Undeclared check skips names equal to any first-party file/dir name (sys.path-style local modules). Go/Rust: declared only, usage "unknown". Vulnerable/outdated: NOT shown (no offline advisory data; will not fake).
- Cycle 2 (API): pattern scan, not dataflow. Route-table literals `("POST","/x")` count as `detected` only in files that look like servers, else `inferred`. Duplicate routes (ROUTES + HANDLERS tables) merged in the panel. Bare URL literals -> `inferred` host chips (docs/mail links included: they are real references but not proven calls). Hosts matching an existing runtime rule reuse that chip. Gates are a roof halo (a ring on the facade was hidden by neighbors).
- Cycle 3 (secrets): heuristic (known token formats + keyword assignment with entropy >= 3.2). Skipped as non-credentials: URLs, paths, hyphenated words, keys ending in url/path/dir/name... Real-run result on recall-agent: 1 flag, in a test fixture (a fake token); earlier false positives (TOKEN_URL, SECRETS_FOLDER) fixed. A hit forces risk >= high+5 for that file. Test file builds its fake secrets at runtime so the repo never holds secret-looking literals. Found + fixed during testing: endpoint `path` leaked a `?key=` query string -> query strings are now dropped.
- Cycle 3 (infra): panel only; no YAML dependency (indent-aware line parser). Visual infra district deferred (backlog).
- Cycle 4: cycles only among product files' `import` edges; "orphan" is worded "no static importer" (never "dead") because entry points/plugins load dynamically. Duplicates: 6-line normalized windows, pair needs >= 2 windows (>= 7 lines). recall-agent result: 0 cycles, 8 duplicate pairs (largest: pra/agent/dates.py vs pra/engine/dates.py, 29 lines), 6 files without importer. Structure mode colors are not amber/red (reserved for risk).
- Cycle 5: key-person = top author >= 90% of >= 3 commits AND (fan-in >= 10 or complexity >= 15) AND >= 40 SLOC (trivial single-author files are not "risk"). recall-agent: SHIVA owns 89/93 product files (10.8k of 10.9k SLOC), 20 key-person files, top hotspots cli.py, engine/core.py, engine/parse.py. Author names are not alias-merged (stated in the panel).
- Cycle 7: export inlines the built client (no CDN, no network at view time) and replaces meta.root by the folder name; layout/graph contain only repo-relative paths. Escaping: `<` and U+2028/2029 in the embedded JSON.
- Cycle 8 (time travel): `git clone --local --no-hardlinks` into .cache/<repo>/timeline-clone (never `git checkout`/`worktree` on the source), hooks disabled, removed afterwards. Layouts are derived BACKWARD from the live layout so the final frame equals the live city and positions stay stable. Sampling: <= 24 first-parent commits evenly. Live diffs arriving while in the past are dropped and trigger a reload on return (state consistency over cleverness). Cost: 26 s, 15 MB for 24 frames of recall-agent.
- Cycle 9: risk colors became shared uniforms (riskPalette) so one switch recolors windows, heat-map, beacons, outlines and legend. CB pair = #f0e442 / #ff3fa4 (hot pink collides with churn/hotspot magenta only in those non-risk color modes; accepted). Reduced motion freezes uTime for effects and makes camera moves instant. Onboarding = one toast hint (`?`), not a modal.
- Cycle 10: summaries are string templates over measured metrics (no LLM): every clause is testable against the graph. Fixed during review: directory fly-to framed from inside the buildings (now scales with tallest building) and a directory-count bug (counted files as directories).

## Cycle 11: tree-sitter via @vscode/tree-sitter-wasm@0.3.1
Chose the prebuilt WASM bundle (no native compile, no network at runtime; published 2026-04-07, >14 days old). Anonymous keyword tokens are ignored (named nodes only) to avoid double-counting complexity. Files with syntax errors are marked quality=approximate. Python keeps the stdlib ast path. Imports resolved per language in src/analyzer/imports.ts; unresolved are external, stdlib vs third-party labelled.
- Lesson: never chain commit after 'vitest | tail' (exit code is tail's). Use set -o pipefail or check output.

## Cycle 22: partial refactor only
Extracted computeStructure and rollupMetrics (pure moves). Left nodes/edges assembly in build(): it shares ~15 locals, extraction would need a context object and is riskier than its value. web/src/main.ts buildCity left untouched (no unit coverage of it beyond browser tests).

## Cycle 25: zone role rule
A top-level dir with a package manifest/Dockerfile within 2 levels stays product even if < 25% of the largest zone's SLOC. Why: multi-service repos have small but real services.

## Cycle 31: dead-name scope
For non-Python languages, exported functions and class members are never reported as unreferenced (public API of a library has callers outside the repo). Python still reports methods since tests/scripts in-repo usually call them.

## Cycle 40: analyzed repos are untrusted input for the UI too
Every repo-controlled string (paths, names, git authors, commit subjects) must pass escH/esc before innerHTML. Server already binds 127.0.0.1 only.

## Cycle 41: why Origin/Host checks on a localhost server
WebSockets ignore CORS, so any open website could connect to ws://127.0.0.1:port/live and read repo diffs; DNS rebinding could read /api/graph. Both are now refused.

## Cycle 42: git is also 'executing repo code'
git honors core.fsmonitor/core.pager/diff.external from the repo's own config. Every git invocation now passes -c overrides (command line beats repo config) and drops GIT_EXTERNAL_DIFF/GIT_PAGER/GIT_SSH_COMMAND/GIT_ASKPASS. The final report should mention this hardening.

## Cycle 49: root zone
(root) used to be always aux. Flat packages (single dir of modules) then had no product code. Now (root) competes like any zone; helper scripts at the root of a big repo still fall below the 25% bar.
- c52: ROOT_TEST_RE applies only to the (root) zone; test files inside product dirs are still not split out (static test-link covers them).
- c55: isTestFile generalises the c52 rule to any product zone; dir nodes keep their zone role.
- c62: any Python decorator excludes a function from dead names (conservative: fewer false positives over completeness).
- c63: precision over recall for dead names: methods are reached via attributes/dynamic dispatch (getattr, _handle_* patterns), so only top-level functions are reported.
- c67 trace: calls to names the repo never defines (builtins, library methods) are omitted, not drawn as unknown. obj.method() with unknown receiver is 'inferred' only when exactly one repo method has that name (and it is not a common container/str method); with several it is 'unknown'. Computed callees are 'unknown'. A bare name never resolves to a method of the enclosing class (class scope is not visible to bare names). Route-table HTTP endpoints have start=null (handler chosen at runtime): shown, but not traceable. Trace is Python-only for now (tree-sitter languages next).
- c68: function-to-function hops inside one file are shown as a loop over the building (windows are not mapped to individual functions, so no window is claimed). Trace panel lists hops; click seeks.
- c71: gate commits on the vitest summary line (grep 'failed'), never on a chained echo. Browser tests share a 3-worker cap.
- c82: JS route handlers passed by reference (app.get('/x', handler)) have start=null (not traceable). Entry files by name are 'inferred'. Default imports resolve only by same-name function or the file's single exported function (inferred).
Pushed main to github.com/Shivansh-Raj/Code_City at user's explicit request (README features section added).
