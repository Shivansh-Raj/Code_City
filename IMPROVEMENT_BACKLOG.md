# IMPROVEMENT BACKLOG (highest value first)
1. [DONE cycle 2: routes, cron, CLI, outbound hosts, gates] TODO: message queues/websocket servers/gRPC/GraphQL, outbound call method+path joins via variables (needs dataflow)
2. [DONE cycle 1: manifests, lock versions, direct/transitive, unused/undeclared, license from package-lock] TODO: Go/Rust usage, outdated/vulnerable from lock-only data, dependency bridges colored by declared status
3. [DONE cycle 3: secrets heuristic + redaction] TODO: env var / config key inventory, secrets in git history (never read history contents)
4. [DONE cycle 4: cycles, orphans, hubs, duplicates] TODO: function-level dead code, god-file label, draw cycle edges on roads
5. [DONE cycle 5: key-person list, hotspots, hotspot color mode, author footprint] TODO: author aliases merge, per-directory bus factor on the district plate. Bus-factor + hotspot overlays
6. [PARTIAL cycle 3: infra panel] TODO: draw infra as its own district, compose service graph as roads
7. tree-sitter grammars for JS/TS/Go/Java/Rust/SQL/shell
8. [DONE cycle 7: `code-city export`, PNG button]
9. Time travel, commit diff view, "changed since last commit"
10. [DONE cycle 9: color-blind palette, reduced motion, shortcuts + help, bookmarks] TODO: screen-reader summary of the selected building, focus rings on HUD controls, high-contrast theme
11. [DONE cycle 10: template summaries for files/dirs, tested against measured values] TODO: narrated tour reading the summary aloud/in a caption
12. Weather / time-of-day lighting
13. Horizon: soften ground/sky seam in low street views
14. Label collision avoidance at shallow camera angles
15. [DONE cycle 6: insight tabs with count badges] TODO: legend collapses to what is currently shown (onboarding legend first-run overlay)
16. [DONE cycle 6: search covers routes, hosts, deps, infra; secrets deliberately not indexed]

- [x] Cycle 11: tree-sitter grammars (JS/TS/Go/Java/Rust/C/C++/C#/Ruby/PHP/shell)
- [x] SQL parsing for tables/migrations (data flow)
- [x] Env var / config-key inventory
- [x] Env var / config-key inventory (cycle 12)
- [x] function-level dead names + god-file label (cycle 14)
- [x] cycle edges on roads, bridges by declared status (cycle 15)
- [x] changed-since-last-commit overlay (cycle 16). Still open: diff between two arbitrary commits (timeline slider covers sampled commits)
- [x] queues/gRPC/GraphQL (cycle 17). Schema files only count when their zone has code (else zone role is aux)
- [x] label collision avoidance (cycle 18). Horizon seam + weather/time-of-day deferred: cosmetic, low value vs accuracy features
- [x] narrated guided tour (cycle 19)
- [x] screen-reader + high-contrast (cycle 20). Not done: keyboard navigation of buildings themselves (search + tabs are the keyboard path)
- [x] author alias merging (cycle 21)
- [~] refactor god functions: analyze.build 120->96, main.ts buildCity untouched (cycle 22)
- [x] license summary (cycle 23). Outdated/vulnerable: impossible offline; not faked
- [x] commit-vs-now summary in time travel (cycle 24). Arbitrary A-vs-B commit compare still open
- [x] test-to-code static links + untested list (cycle 26)
- [x] docs linked to code (cycle 28)
- [x] landmarks (cycle 29)
- [x] infrastructure district (lots) (cycle 34). Compose service-to-service roads still open
- [ ] payload: 78 MB graph at 20k files; lazy-load function nodes per file
- [x] onboarding legend card (cycle 46)
- [x] time-of-day lighting (cycle 48); weather effects intentionally skipped (noise, no data meaning)
- Flat single-district repos show 0 roads though file imports exist; consider intra-district roads.

## Round 2 (user list)
A visual: A1 color variety, A2 selection arcs + bundling, A3 label LOD, A4 panel redesign, A5 ground/bloom/DoF, A6 risk heat + top-10 open default, A7 minimap viewport+click-to-fly, A8 timeline markers/animated growth.
B trace: B1 entry points, B2 AST call graph (py first, then tree-sitter langs), B3 pulse animation + controls, B4 dashed unknown jumps (never invent), B5 recorded trace replay (sandbox rules).
C analysis: blast radius, ghosting dead/orphans, diff of two commits, district summaries, FPS auto-degrade. (Already done: cycles highlight, hotspots, color-blind, reduced motion, static export.)
Order: B first (new capability), then A, then C leftovers.
- A5 leftovers: ground reflections (needs mirrored instanced pass) and selection depth-of-field (blurs labels); revisit only if frame budget allows.
