# Test matrix: gold and skills

Each rule the founder set for gold and skills, and the tests that prove it. Three suites:

- **Rules**: `packages/rules/src/gold-skills.test.ts` (pure, no database)
- **Worker**: `apps/worker/src/gold-skills.test.ts` (a year resolved by the deployed steps, on Postgres)
- **API**: `apps/api/src/skills/gold-skills.int.test.ts` (requests against the real routes, on Postgres)

The API tests build their world with the fixture builder in
`apps/api/src/testing/fixtures.ts`: a world in a chosen era and year, and players of a
chosen age, gold and skill. Ages are game years, never the clock. All three suites run in
CI on every pull request with the rest of the tests.

| Rule                                                                   | Rules                                                                                                                                                                          | Worker                                                                               | API                                                                                                                 |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Gold is destroyed on death                                             | destroys the gold of the dead, pays them nothing, and keeps balance equal to the ledger                                                                                        | destroys a dead character's gold and skill, and starts their next life with nothing  | death: takes the gold and the skill, leaves no credit, and the next life starts with nothing                        |
| Skills are lost on death; a new life starts with none                  |                                                                                                                                                                                | same test                                                                            | same test                                                                                                           |
| No learning in the first three years (ages 0, 1, 2 refused; 3 allowed) | blocks a child: born in year 10, refused in year 12 and allowed in year 13                                                                                                     |                                                                                      | refuses a character aged 0, 1 and 2, and allows one aged 3; born in year 10: refused in year 12, allowed in year 13 |
| Farming is free in the Stone Age                                       | makes Farming free in the Stone Age for a character with no gold                                                                                                               | teaches free Farming in the Stone Age to a character with no gold                    | teaches free Farming in the Stone Age to a character with no gold                                                   |
| Every other skill costs 5 gold                                         | charges 5 gold for any other skill: refused with 4, allowed with 5; the catalogue test "makes Farming and the starting skill free, and everything else 5 gold, then 15 and 40" | takes 5 gold for a skill, leaving 0, and writes a learn_spend entry                  | fails with 4 gold, and with 5 succeeds and leaves 0                                                                 |
| Upgrades cost 15, then 40; no third upgrade                            | upgrades for 15 and then 40, and never a third time                                                                                                                            | upgrades for 15 and then 40                                                          | upgrades for 15, then 40, and refuses a third upgrade                                                               |
| Learning a new skill replaces the old one                              | takes effect when the year closes: gold spent, old skill replaced, level back to 1                                                                                             | replaces the old skill: exactly one skill, back at level 1, gold reduced by the cost | replaces the old skill: one skill, level 1, gold down by the cost                                                   |
| Nobody earns gold in the Stone Age                                     | pays nothing at all in the Stone Age                                                                                                                                           | writes no gold entry at all in a Stone Age year                                      |                                                                                                                     |
| 1 gold for a year survived; none for Rest                              | pays 1 for a year survived after the Stone Age, and nothing for a year of rest                                                                                                 | pays 1 gold to a survivor who worked or explored after the Stone Age, none for rest  |                                                                                                                     |
| A discovery pays 10 gold                                               | pays 10 for a discovery and 5 for a goal, on top of the year; pays the discoverer 10 gold, credits their lineage, and names them for the chronicle                             | pays 10 gold for a discovery on top of the year, and credits the lineage             |                                                                                                                     |
| A completed goal pays 5 gold, once                                     | pays 5 gold once on completion, and nothing after death                                                                                                                        | counts a survived year, and pays 5 gold and credits the lineage on completion, once  | shows progress in the year in review after a year resolves                                                          |
| Work in a food deficit pays 1 extra                                    | pays 1 extra for Work in a year that grew less food than it needed, and only then                                                                                              | pays 1 extra for Work in a food deficit, and none in a year without one              |                                                                                                                     |
| The common-good side of a dilemma pays 1 extra only if it carries      | pays 1 extra for the common-good answer only when that side carries                                                                                                            |                                                                                      |                                                                                                                     |
| Gold cannot be traded or gifted                                        |                                                                                                                                                                                | spends through one function that refuses to go below zero                            | has no route that moves gold between characters, whatever is sent to it; keeps gold out of every public response    |
| A retried year never pays twice                                        |                                                                                                                                                                                | never pays twice: resolving the same year again changes nothing                      | charges once for a double press, and nothing if the player changes their mind                                       |
| Discovery chance 2%, doubled under Clear skies                         | finds between 1,800 and 2,200 discoveries in 100,000 explorations at 2%; doubles the chance under Clear skies                                                                  |                                                                                      |                                                                                                                     |
| A fully prepared character is about half as likely to die              | makes a fully prepared character about half as likely to die, over 10,000 rolls                                                                                                |                                                                                      |                                                                                                                     |
| Adoption outside the safe band adds risk                               | the "adoption shares and safe bands" tests                                                                                                                                     | publishes each skill's share against its band with the year                          | GET /api/world/adoption tests                                                                                       |

The literal amounts (1, 5, 10, 15, 40) are asserted once each, so a ruleset or catalogue
edit cannot move them without a test failing.

## Not testable yet

- **Donating gold to a project** (`POST /api/projects/:id/donate`) does not exist until the
  Shared Projects parts. The route scan above will cover it when it does: it sends another
  character's id to every route and checks that no balance moves.
- **A dilemma** cannot arise in play until the situations parts. The common-good bonus is
  tested in the rules with a resolved dilemma passed in.
- **Clear skies** is a situation, likewise tested by passing the condition in.

## Checking the tests themselves

Each of these changes was made by hand and the named test failed, then the change was undone:

| Change                              | Test that failed                                             |
| ----------------------------------- | ------------------------------------------------------------ |
| `gold.discoveryPay` 10 to 9         | pays 10 for a discovery and 5 for a goal                     |
| Farming's cost 0 to 5               | makes Farming and the starting skill free                    |
| `births.childhoodYears` 3 to 2      | blocks a child: born in year 10                              |
| `skills.maxUpgradeLevel` 2 to 3     | upgrades for 15 and then 40, and never a third time          |
| `survival.relevanceBonus` 0.15 to 0 | makes a fully prepared character about half as likely to die |
