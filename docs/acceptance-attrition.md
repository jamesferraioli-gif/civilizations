# Acceptance: Attrition (parts 35, 36 and 41)

Part 35, attrition triggers engine; part 36, attrition sizing and selection; part 41,
attrition and cataclysm tests. The rules are tested in `packages/rules/src/attrition.test.ts`;
the record, ordering with the cataclysm, and replay through the real worker and database in
`apps/worker/src/world-rules.test.ts`; the warning signs in `apps/api/src/world/world.test.ts`.

## How it works

Every year, after births and before the cataclysm roll, each of five triggers measures an
imbalance and rolls its own seeded die:

| Trigger                    | Imbalance                                                        | Live now          |
| -------------------------- | ---------------------------------------------------------------- | ----------------- |
| `food_shortage_or_surplus` | How far food in store is below 1 year or above 4 years of eating | Yes               |
| `low_stability`            | How far stability is below 50                                    | Yes               |
| `density`                  | How far the living exceed what their region holds                | Yes               |
| `era_transition`           | Share of people adopting a new era, while one is under way       | After part 43     |
| `skill_out_of_band`        | How far a skill's share is outside its band                      | After parts 22–26 |

Chance = base + growth × imbalance, capped. Fired triggers each give an expected toll from
their range (scaled by severity, and by era for transitions), summed and capped at 75
percent, then multiplied by luck (0.6 to 1.4). The dead are chosen by the survival scoring,
cause `attrition`, with a floor of 0.1 percent so nobody is ever safe. Each year writes one
`attrition_events` row (triggers, expected toll, luck, final toll, and each person's risk
and roll); the public summary carries only the risk levels, which triggers fired, the toll
and the deaths.

## Done when

| Check                                                                                   | Status   |
| --------------------------------------------------------------------------------------- | -------- |
| Every trigger is evaluated every year from its own seeded stream                        | Verified |
| A trigger with no imbalance never fires; chance grows with imbalance up to its cap      | Verified |
| Same seed and state give the same triggers, toll and dead; a rerun changes nothing      | Verified |
| Stacked tolls never exceed the stacking cap, and luck stays in its range                | Verified |
| Transition tolls interpolate from the early range to the space range by era             | Verified |
| Selection uses the survival scoring; weaker characters die more often, nobody is immune | Verified |
| Attrition runs before the cataclysm, and the cataclysm acts on the survivors            | Verified |
| Long seeded runs keep attrition and cataclysm rates within the design's bands           | Verified |
| The dashboard shows risk levels with reasons, never a date or a chance                  | Verified |

## Not used

The cards suggest fast-check and Testcontainers. The same properties are checked with
seeded loops over many seeds, and the database tests use the project's existing Postgres
test setup, so no new test dependencies were added.

## Hard times (after review)

Added after playtesting showed a world could barely fail. Tested in
`packages/rules/src/hard-times.test.ts` and, through the database, in
`apps/worker/src/world-rules.test.ts`.

- **Hunger kills directly.** A shortfall always costs lives: a third of the missing share
  starves (30% short, a tenth die), the exposed first by weighted lot. Cause `starvation`.
- **No children in a famine,** and half the usual births while stability is below 50.
- **Stability answers to more than food:** missed turns above 10% of players, crowding and a
  hoarded surplus pull it down. Crowding counts only where there is somewhere to move.
- **Famine risk is proportional:** lean stores are a mild warning; real hunger strikes most
  years.

Balance, from seeded worlds of 300 (the tests check these):

| Play                                       | Result                                                   |
| ------------------------------------------ | -------------------------------------------------------- |
| Good: 55% work, 5% miss                    | Grows to about 440 in 10 days                            |
| Three hungry years (25% work), empty store | Loses about a third, then recovers                       |
| Neglect: 10% work, 30% miss                | Lives off its stores a week, then collapses within weeks |
| Nobody works                               | Under 20 within about 10 days                            |
