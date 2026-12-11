# Acceptance: Missed turns and neglect sickness

Status of each "done when" item. The functions are tested in
`packages/rules/src/neglect.test.ts`; the counter and the deaths are tested through the real
worker and database in `apps/worker/src/world-rules.test.ts` and through the API in
`apps/api/src/turn/turn.test.ts`. They run in CI on every push.

## Done when

| #   | Check                                                                                                                                          | Status   |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | `missedTurnMultiplier` returns 1, 2, 4, 8, 16, 32, 64, 128 for 0 to 7 missed turns, with the cap applied to the final chance                   | Verified |
| 2   | `sicknessChance` returns 0.01 for 1 missed turn, 0.02 for 2, 0.64 for 7, and never more than 0.90 for 8 or more                                | Verified |
| 3   | A character with 0 missed turns has chance 0 and is never selected in a 10,000-run test                                                        | Verified |
| 4   | A character who submitted any action, including Rest, has `missed_turns` 0 after that year resolves                                            | Verified |
| 5   | A character with no submitted action is played as Work, has `missed_turns` increased by 1, and dies only by sickness, attrition or a cataclysm | Verified |
| 6   | With the same seed, world and year, the sickness rolls give the same dead on a replay                                                          | Verified |

Notes:

- **1.** The multiplier itself is not capped (ten misses is 1,024). The 0.90 cap is on the
  chance it feeds, in the survival scoring and in the sickness chance.
- **4.** Submitting clears the count at once, in the same transaction as the action, and
  records `last_action_year`. The resolver also sets it to 0 for anyone with an action row.
- **5.** The default Work played for a missed turn is never stored as an action, so it can
  never reset the count.
- **6.** Tested in the rules and through the database. Each character has their own die.

## Deliverables

| Deliverable                                                                       | Where                                                          |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `missedTurnMultiplier`, `sicknessChance`, `rollNeglectSickness`                   | `packages/rules/src/year/neglect.ts`                           |
| The resolution step                                                               | `neglectSickness`, registered in `apps/worker/src/registry.ts` |
| Migration: `characters.last_action_year` and the `(world_id, missed_turns)` index | `0006_neglect-and-cataclysms`                                  |
| Test suite covering the doubling table for 0 to 10 misses                         | `packages/rules/src/neglect.test.ts`                           |

## How it fits the year

- **Counting.** A miss is counted only when the year resolves, after the deadline. A player
  who submits at 23:59 is not neglected.
- **Idempotent.** The count is written in the resolving transaction. A failed year that is
  run again does not count the miss twice (tested).
- **Order.** Sickness is the first thing in the attrition step, so someone it takes is not
  also in the pool for attrition or a cataclysm.
- **The dead rejoin the queue** at the back, with the cause `sickness`.

## Differences from the card

- **Ruleset keys.** The base of 2, the 1 percent and the 0.90 cap were already in the ruleset
  as `risk.missedTurnMultiplier`, `risk.sicknessBaseChance` and `risk.probabilityCap`. No
  `neglect.*` copies were added.
- **No inserted default action.** The card describes the scheduler inserting a Work row for
  a missed turn. Here the default is filled in when the year is loaded and nothing is
  stored, which is what keeps it from resetting the count.
