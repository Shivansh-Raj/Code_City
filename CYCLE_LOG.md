- c14: unreferenced function names (inferred) + god-file labels in Structure tab; recall-agent 7 dead names, 3 large files
- c15: magenta roads for cross-district import cycles; white chips for undeclared third-party packages (unit-tested; no cross-district cycle exists in the two sample repos so not seen on screen)
- c16: 'uncommitted changes' color mode from read-only git status (cyan modified, green new); live-updates with the watcher
- c17: gRPC (.proto), GraphQL root fields, literal queue/topic publish/consume (inferred, needs a broker lib in the file)
- c18: screen-space label collision avoidance (bigger labels win, overlapped fade); legend already scrolls
- c19: guided tour (src/tour.ts), caption panel with back/next, key U
- c20: accessibility: #sr live region announces selection, canvas role=img, high-contrast mode (K / prefers-contrast), focus-visible rings, tablist roles
- c21: author alias merging (mailmap-aware %aN, shared email, case/space variants); emails never stored
- c22: self-refactor of analyze.ts build(): structure + rollups extracted; all tests unchanged and green
- c23: license counts + copyleft family grouping in Deps tab (src/licenses.ts); only lockfile license text is used
- c24: time-travel label shows files added/changed/removed between the sampled commit and now (replayed forward diffs)
- c25: reviewed a Go+TS+Python+compose+SQL+proto fixture. Fixed: small manifest-bearing top dirs were demoted to aux (web frontend lost cycle/API detection); proto/graphql in aux zones now scanned; long labels clipped on canvas (now shrink to fit); empty CLI heading hidden
- c26: metrics.testedBy, detail 'Tests (static link)', Structure 'No test imports them' list (labelled not-coverage)
- c27: service view now live: reloads after 1.5 s debounce when files change; perf unchanged at 5k (60 FPS)
- c28: Docs tab (md/rst path mentions -> links, unresolved paths, most documented), detail 'Mentioned in docs'; recall-agent: 25 docs, 720 links, 35 unresolved (planned/stale)
- c29: static export re-verified via file:// (8 tabs, tour, 0 errors); landmark labels above up to 6 notable roofs (collision-managed)
- c30: perf on node_modules/three; minified files skipped; tree-sitter walk 2x faster with identical output
- c31: reviewed node_modules/three: dead names 142 -> 1 after skipping exported/method/Go-capitalised (library API invisible to name search)
- c32: three.js city review: district/landmark labels were ~10px in big cities; they now scale with world span; __cityApi.labelInfo() exposed for debugging
- c33: audited fastify/ws/chokidar/playwright-core/vitest; fixed secret heuristics (identifier-like values), fastify 4 -> 0 false flags, recall-agent still flags its real fixture
- c34: directories holding infra/schema files (compose, Dockerfile, CI, k8s, terraform, proto) draw a teal always-visible lot with label (archive lots are per-directory aggregates)
- c35: Infra tab: compose service with build context navigates to that directory (src/infraTarget.ts)
- c36: 20k-file stress: fixed client stack overflow; 60 FPS at 20k buildings
- c37: /api/graph trims function nodes per file above 60k nodes (src/payload.ts); synthetic uniform 9 fn/file only drops 78->~55 MB, real repos vary; risk payload per file (~480 B) is the next target
- c38: refreshed docs/img (overview, street, API tab, hotspot) at 2x on the real GPU
- c39: edge cases (empty dir, docs-only, corrupt/symlink-loop py): analyzer fine; client shader failed to compile with 0 buildings (no instanceColor) - fixed, plus 'Nothing to draw yet' panel and a browser test
- c40: self security review: hover tooltip, toasts, bookmarks, HUD title and git author were injected unescaped (a file named <img onerror=...> in an analyzed repo would run script); all escaped now, browser regression test added
- c41: local server rejects non-loopback Host, cross-origin POST and cross-origin WS upgrades (a web page in the same browser could otherwise stream repo changes); tests/security.test.ts
- c42: HARD-RULE audit: plain `git status` runs core.fsmonitor from the analyzed repo's config (proved with a marker script). All git calls now use src/gitsafe.ts overrides + scrubbed env; regression test
- c43: HARD-RULE audit: git-tracked symlink to /etc/passwd was analyzed as a repo file (sloc=132); symlinks are now skipped, tested
- c44: pathological-line probe of all scanners (no slowdown); wrote docs/FINAL_REPORT.md
- c45: ] / [ step selection through the 50 riskiest product files (keyboard path to buildings), tested
- c46: onboarding welcome card (first visit only, skipped for webdriver, remembered in localStorage)
- c47: readGit cached per repo by HEAD sha; live edits no longer re-read the full history
- c48: time-of-day lighting (sky uniforms, fog, ambient) on key N, persisted; building and risk colors unchanged
- c49: analyzed CPython's asyncio package: flat layout put everything in the (root) zone, which was hard-coded aux, so cycles/hubs/risk rollups were empty. Root is now a normal candidate (>=25% of the largest zone's SLOC). asyncio: 1 cycle, 7 hubs
- c50: asyncio flat-repo visual check OK. Idea: draw intra-district import roads for single-district repos (backlog).
- c51: HUD roads wording clarified.
- c52: root test files -> tests role.
- c53: audits + perf recheck clean.
- c54: report refresh.
- c55: nested tests -> tests role (supersedes c52 root-only rule).
- c56: detectServices ignores test files.
- c57: audit only, no code change.
- c58: isTestFile tests.
- c59: more test naming conventions.
- c60: README test-detection note.
- c61: HUD file-imports count.
- c62: decorated functions excluded from dead names.
- c63: methods excluded from dead names for Python.
- c64: api.ts quadratic fix.
- c65: perf audit, no change.
- c66: live server refreshed.
- c67: trace backend.
- c68: trace UI + player.
- c69: top10 default open + heat button.
- c70: selection-based arcs + counts.
- c71: test stability fix.
- c72: HUD redesign.
- c73: minimap viewport + colour match.
- c74: palette variety.
- c75: rim light.
- c76: timeline ticks.
- c77: blast radius.
- c78: ghost mode.
- c79: commit compare.
- c80: fps indicator + auto-degrade.
- c81: static export check.
- c82: trace for JS/TS.
c83: docs refresh, visual check of JS trace (no code change).
c84: home page launcher (src/home.ts, tests/home.test.ts).
c85: clone confirmation; vitest include tests/ only (a clone's tests had been picked up).
c86: home page script had a quote bug (page JS failed to parse, so Build city did nothing); fixed + parse test. 113 green.
c87: time travel frame 0 = empty city.
c88: fix search crash for host-less outbound API entries (found on horizon-rust/horizon, 13k files).
c89: trailer.
c90: trailer v2 with music and slower trace.
