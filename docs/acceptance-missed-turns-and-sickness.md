# Acceptance: Missed turns and neglect sickness

Built from the part's summary: "maintains the consecutive missed-turn counter on each living
character, resets it when any action is submitted, and rolls the yearly fatal…" The full
"done when" list was not supplied; check this against the list on the board.

| What                                                                             | Where it is proven                                            |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| A year resolved with nothing submitted adds one to the character's count         | `apps/worker/src/world-rules.test.ts`, `resolve-year.test.ts` |
| Submitting any action sets it to 0 at once, in the same transaction              | `apps/api/src/turn/turn.test.ts`                              |
| A character who submitted keeps a count of 0 through the year                    | `apps/worker/src/world-rules.test.ts`                         |
| Sickness chance: 0 with no misses, 1% on the first, doubling, 64% on the seventh | `packages/rules/src/survival.test.ts`                         |
| Never above 90%: even very long neglect leaves about one chance in ten           | same                                                          |
| The numbers come from the ruleset                                                | same                                                          |
| A player who acts is never made sick                                             | both                                                          |
| Deaths are recorded with the cause `sickness` and the dead rejoin the queue      | `apps/worker/src/world-rules.test.ts`                         |
| The turn screen warns with the count and the multiplier                          | `apps/web/components/turn/turn-screen.test.tsx`               |

Notes:

- The sickness roll is in the attrition step, so it comes before any cataclysm.
- The count used is the one including this year's miss: a first missed turn carries the 1%.
- Sickness is not softened by resting, since a character with a missed turn did not choose
  anything that year.
- A newborn starts at 0.
