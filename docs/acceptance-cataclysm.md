# Acceptance: Cataclysm roll and resolution

Status of each "done when" item. The roll is tested in
`packages/rules/src/cataclysm.test.ts`; the record, the lasting effect and the lockout are
tested through the real worker and database in `apps/worker/src/world-rules.test.ts`; the
dashboard check is in `apps/api/src/world/world.test.ts`. They run in CI on every push.

## Done when

| #   | Check                                                                                                                  | Status                |
| --- | ---------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 1   | Over 1,000,000 seeded daily rolls the firing rate is between 0.75 and 0.85 percent                                     | Verified              |
| 2   | After one fires in year Y, none fires in Y+1 to Y+29 and one can fire in Y+30                                          | Verified              |
| 3   | Over 100,000 fired events the tier shares are within 1 point of 70, 25 and 5, and each toll is inside its range        | Verified              |
| 4   | Effect lengths are 1 year for minor, 2 to 4 for major and 5 or more for extinction-level, stored in `effect_years`     | Verified              |
| 5   | The type is one of the six Stone Age events, and Meteor impact never appears as minor in 100,000 events                | Verified              |
| 6   | `GET /api/world/dashboard` has no field revealing the chance, the lockout or a countdown; a test checks the keys       | Verified              |
| 7   | The dead are chosen through the survival selection with cause cataclysm, and the number is within rounding of the toll | **Partly: see below** |

**Item 7.** The dead are chosen through the survival selection with cause cataclysm, and the
_expected_ number is exactly the toll times the living. The actual number varies around it,
because each person has their own die. In the tests a 25 percent toll on 400 people averages
100 dead and ranges from about 80 to 120. Matching the toll to within rounding would need a
fixed quota of deaths, which contradicts the survival card ("each character gets their own
dice roll", item 5 there) and the design document ("the final death count lands near the
toll without matching it exactly"). I followed those. Say so if you want a fixed quota.

## Deliverables

| Deliverable                                                                    | Where                                                                                        |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `rollCataclysm` returning null or a `CataclysmResult`                          | `packages/rules/src/year/cataclysm.ts`                                                       |
| The `cataclysms` table and `worlds.last_cataclysm_year`                        | migrations `0005` and `0006`; see `docs/schema.md`                                           |
| Worker step: roll, select the dead, write the record, store the lasting effect | `cataclysm`, registered in `apps/worker/src/registry.ts`; saved in `packages/db/src/year.ts` |
| Ruleset keys                                                                   | `cataclysm.*`, see `docs/ruleset.md`                                                         |
| Tests                                                                          | `packages/rules/src/cataclysm.test.ts`                                                       |

## How it works

- **Three separate streams** decide whether it fires, how bad it is (tier, toll and length
  of effect), and what it is. A rare tier is no likelier to come with one event than another
  (tested).
- **Every stream is drawn every year,** inside the lockout or not, so a replay never depends
  on what happened before.
- **The lockout is counted in game years,** so a late or repeated run changes nothing.
- **Lasting effect.** A cataclysm sets an output multiplier on the world for its effect
  years: 0.8 for minor, 0.65 for major, 0.5 for extinction-level. The tally multiplies food
  gathered by it. Tested: output is 13 instead of 20 for the years of a major one, then 20.
- **Hidden.** Nothing about a cataclysm is published before it strikes. Afterwards the year's
  result names its type and tier and gives the toll and the deaths.

## Differences from the card

- **The list of Stone Age events is in the code,** not the ruleset: six names and which
  tiers each may take. The numbers are all in the ruleset.
- **The output multipliers and the longest extinction-level effect (8 years) are
  placeholders.** The design says "five or more".
- **No skill reduces the toll yet,** and with one region there is nothing to target. Both
  belong to later parts.
- **Roll inputs are not logged for staff.** Years in which nothing fired leave no trace at
  all. An admin view of rolls belongs with the admin console.
