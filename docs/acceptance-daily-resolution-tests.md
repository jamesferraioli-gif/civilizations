# Acceptance: Daily resolution tests

Built from the part's summary: "an automated test suite proving the daily tick is
deterministic and obeys the founder's numbers. It covers the rules-engine package and the…"
The full "done when" list was not supplied; check this against the list on the board.

Every test below runs in CI on every push. Run them all with `pnpm test`.

## Determinism

| What                                                                                 | Where                                            |
| ------------------------------------------------------------------------------------ | ------------------------------------------------ |
| The same seed gives the same 200 years, to the last character                        | `packages/rules/src/simulation.test.ts`          |
| A different seed gives a different history                                           | same                                             |
| One year replays exactly from the same starting state                                | same                                             |
| A whole world played twice through the database matches in every row the tick writes | `apps/worker/src/replay.test.ts`                 |
| A failed year, run again, rolls the same numbers                                     | `apps/worker/src/resolve-year.test.ts`           |
| Each step has its own random stream; one step's rolls never shift another's          | `packages/rules/src/year.test.ts`, `rng.test.ts` |

## The founder's numbers

| What                                                                           | Where                                   |
| ------------------------------------------------------------------------------ | --------------------------------------- |
| The starting ruleset holds the design's values                                 | `simulation.test.ts`, `ruleset.test.ts` |
| Births never exceed 5 percent of the living a year, rounded up                 | `simulation.test.ts`, `births.test.ts`  |
| The population never passes the cap and is never negative                      | `simulation.test.ts`                    |
| Near extinction, one birth a year                                              | same                                    |
| One gold a year to each survivor; a new life starts with none                  | same                                    |
| One life per lineage: nobody is both living and queued, and no lineage is lost | same                                    |
| Step order, idempotence, rollback, the double-worker lock, catch-up            | `apps/worker/src/resolve-year.test.ts`  |

## Added with the tally, survival, sickness, cataclysm and extinction parts

| What                                                                              | Where                                                  |
| --------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Food produced, needed, short and stored; knowledge; stability                     | `packages/rules/src/tally.test.ts`                     |
| A toll becomes personal chances that add up to it; rest halves, each miss doubles | `packages/rules/src/survival.test.ts`                  |
| Sickness: 1% on the first miss, 64% on the seventh, never above 90%               | same                                                   |
| Cataclysms: 0.8% a year, 70/25/5 tiers, toll ranges, 30-year lockout              | same                                                   |
| The simulation and the database replay now run the real rules                     | `simulation.test.ts`, `apps/worker/src/replay.test.ts` |
| A world that dies out ends and the next begins                                    | `apps/worker/src/world-rules.test.ts`                  |

## What it cannot cover yet

Attrition (famine, density, low stability, era transitions) is not built, so nothing in a
test shows the tick obeying its numbers. The simulation uses a stand-in for it, registered
the way the real rule will be.
