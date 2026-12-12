# Demo: what the city revealed about `recall-agent`

Repo: 118 commits (2026-11-23 to 2026-12-05), 3 authors, 652 files, about 50.8k Python LOC, analyzed at commit `ae591aee`. 387 code buildings in 25 districts. Analysis ~2-5 s.

**Shape.** The product (`pra/`, 93 files, ~10.9k SLOC) is dwarfed by its own scaffolding: `tests/` has ~20.1k SLOC, `audit/` ~8.8k and `scripts/` ~4k. The city therefore has three visibly separate zones, and tests/aux are drawn at reduced scale.

**Risk.** Of 93 product files: 45 healthy, 40 watch, 8 high, 0 critical. Repo product score ~54 (watch). Nothing is critical, but a lot of the product sits in the amber band.
Riskiest: `pra/cli.py` 68.7, `pra/providers/gmail.py` 65.1, `pra/engine/core.py` 64.4, `pra/engine/parse.py` 63.4, `pra/engine/render.py` 62.6.

**Hub.** `pra/engine/parse.py` is imported by 58 files, has a function (`parse_query`) with cyclomatic complexity 40, was changed in 12 recent commits and has one author. `pra/errors.py` (52 importers), `pra/http.py` (37), `pra/models_raw.py` (36) and `pra/queries.py` (34) are the other hubs. Changes in these ripple everywhere.

**Complexity outlier.** `pra/agent/harm.py` has a single function with complexity 69.

**Coupling.** The thickest road is `pra/providers → pra` (15 import edges). `pra/cli.py` (fan-out 19) and `pra/telegram/real.py` (18) depend on the most modules.

**Bus factor.** 84 of 93 product files have a single author in the git history.

**Real defect.** 5 `audit/` probes import `pra.models`, which does not exist (stale imports) and show up as broken-import damage.

**Outside world (all inferred from literal evidence, labeled as such).** sqlite, subprocess, Telegram, Google OAuth, Ollama, Google Drive and Gmail. 108 third-party/stdlib packages are on the outer island. WhatsApp and Dropbox are mentioned in the code but have no host literal, so no bridge is drawn.

**Not available.** Test results, coverage and lint: pytest/coverage was skipped (the sandbox rules could not be met without installing the repo's dependencies) and ruff is never run. Those risk factors are dropped, and the static test-gap factor is used instead.
