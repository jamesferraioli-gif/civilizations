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

## What it cannot cover yet

The rules for who dies (survival, sickness, attrition, cataclysm) and for food are not
built. Their numbers are checked in the ruleset, but nothing applies them, so no test can
show the tick obeying them. The simulation uses a stand-in mortality rule, registered the
way the real ones will be. When those parts are built, their handlers drop into the same
simulation and replay tests.
