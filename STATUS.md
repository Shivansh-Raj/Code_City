# STATUS
Read this first after any context loss.

## Done
M1–M7 (analyzer, layout, risk, renderer, interaction, live updates). See CODE_CITY_PLAN.md progress log.

## In progress
Part 1 step 0: live-change screenshots (M7 close-out).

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
