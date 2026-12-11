# Acceptance: World extinction and new world

Status of each "done when" item. The pure checks are tested in
`packages/rules/src/extinction.test.ts`; everything else through the real worker and
database in `apps/worker/src/world-rules.test.ts`. They run in CI on every push.

## Done when

| #   | Check                                                                                                                                               | Status   |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | When a tick leaves nobody living, the world has status `ended`, `ended_at` set and a `final_record` with `years_lasted`, `furthest_era` and `cause` | Verified |
| 2   | `final_record.cause` names what finished the world: the cataclysm type, the attrition trigger or neglect sickness                                   | Verified |
| 3   | A new world exists with number one higher, year 1, era 1, status active and exactly one discovered homeland                                         | Verified |
| 4   | Every queue entry of the ended world is in the new one with the same lineage and the same relative order; none lost or duplicated                   | Verified |
| 5   | A world of 5 killed by a toll that takes all five ends in that tick, by the same code as a world of 5,000                                           | Verified |
| 6   | Running the same tick twice produces only one new world                                                                                             | Verified |
| 7   | The old world's year results and characters remain readable and unchanged after the new world starts                                                | Verified |

Notes:

- **1.** "Nobody living" means there were people when the year began and all of them are
  dead. Births come earlier in the year than deaths, so the year's would-be newborns are not
  born into a dead world; they go to the new world's queue with everyone else. A new world
  that nobody has been born into yet is empty, not extinct.
- **2.** The cause is the one that took the most in the final year. Tested with a cataclysm
  and with sickness. Attrition triggers will name themselves the same way when they exist.
- **4.** The queue rows themselves are moved (same ids, same joining times), then the old
  world's dead join at the back. Foresight and projected birth years are reset.
- **5.** The test lifts the 0.90 cap and sets the toll to everyone, then runs the ordinary
  cataclysm step. Nothing in the code looks at population size before applying a toll.
- **7.** There is no chronicle yet. The old world's year results, characters, tick runs and
  world row are compared before and after the new world plays three years.

## Deliverables

| Deliverable                                                       | Where                                                                           |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `checkExtinction` and `buildFinalRecord`                          | `packages/rules/src/year/extinction.ts`                                         |
| Closing the world and opening the next, in the tick's transaction | `saveYear` and `openNextWorld` in `packages/db/src/year.ts`                     |
| `createWorld`                                                     | `packages/db/src/year.ts`                                                       |
| Final record in `worlds.final_record`                             | `years_lasted`, `furthest_era`, `cause`, plus `last_population` and `knowledge` |
| Tests: one-year wipe-out and queue carry-over                     | `apps/worker/src/world-rules.test.ts`, "world extinction"                       |

## How it works

- **One transaction.** The final year's result, the world closing and the new world opening
  commit together with the rest of the year, under the resolver's lock. There is never a
  moment with two active worlds or none.
- **The new world's seed** is worked out from the old world's seed and its last year, so a
  replay opens the same new world (tested).
- **Everything about the new world comes from the active ruleset:** terrain, capacity,
  starting stability.
- **Furthest era** is the highest any year reached. Each year's result now records its era,
  so a world that fell back still gets credit for how far it went (tested).
- **Events.** The stream sends `year-resolved` with `world_ended: true`, then `world-ended`.
- **The dashboard** says which world came before and what finished it.

## Differences from the card

- **Where the code is.** The close-and-create step is in the database package's save, which
  the worker calls inside its transaction, not in a separate `worker/src/steps` file. It
  needs to write in the same statement sequence as the deaths.
- **`createWorld(tx, { number, seed, ruleset, now })`** takes the seed and the transaction
  as well as the number and ruleset.
- **The first world** is still created by the seed command, which also repairs a missing
  homeland. Later worlds use `createWorld`.
