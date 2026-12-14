# Eras

The rules for the fifteen eras: entering one, the transition that follows, each era's own
imbalance, the upkeep floor, and falling back.

| File                  | Holds                                                                       |
| --------------------- | --------------------------------------------------------------------------- |
| `catalogue.ts`        | The era table: the numbers for each era. Documented in `docs/era-tuning.md` |
| `schema.ts`           | The shape of a row, and the named error a bad table raises                  |
| `table.ts`            | `getEra`, `getEraTable`, and the check against the skill catalogue          |
| `advance.ts`          | `checkAdvancement` and the `eraCheck` step                                  |
| `transition.ts`       | The die-off's yearly chance, synchrony, severity and the risk word          |
| `transition-rules.ts` | One rule for each era. Documented in `docs/transition-rules.md`             |
| `regression.ts`       | `checkFloor`, `applyRegression`, `isSkillActive` and the `upkeepFloor` step |
| `collapse.ts`         | The collapse line, and the `collapse` step that ends a world below it       |

## Where the steps run

    tally -> births -> eraCheck -> attrition -> cataclysm, collapse, upkeepFloor -> gold and publish

The era is checked after births and before any die-off, so newborns count in the
population the gateway share is measured against. The floor is measured after everything
that kills, so a civilization cannot escape a fall it has just brought on itself.

## The rules, and the tests that hold them

All in `packages/rules/src/eras.test.ts` unless another file is named.

| Rule                                                                             | Test                                                                                           |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Fifteen eras in the founder's order, each with its gateway skill                 | the era table: has fifteen eras...; gives the first era no gateway...                          |
| Knowledge grows by about half an era; the gateway share rises every era          | the era table: grows the knowledge target...                                                   |
| About 300 years to the Present, and 300 more through the space eras              | the era table: takes about 300 years...; worlds: reaches the Present in about 300 years        |
| Die-off sizes rise every era; Interstellar's bands are narrowest                 | the era table: names each era's transition risk...; narrows the safe bands...                  |
| The table must agree with the skills, and fails by name                          | the era table: agrees with the skill catalogue...; worker `eras.test.ts`: refuses to seed...   |
| All three conditions in the same year, each withheld in turn                     | entering the next era: holds, and says why...; remembers nothing...                            |
| Exactly one era at a time                                                        | entering the next era: advances exactly one era...; worlds: advances one era at a time         |
| Newborns count in the population                                                 | entering the next era: counts this year's newborns...                                          |
| A transition raises output and births                                            | the transition: raises output and births while it lasts                                        |
| The die-off's chance rises every year and no date is stored                      | the transition: has a die-off whose chance rises...; resolves in different years across 10,000 |
| Size is the era's range times luck 0.6 to 1.4, under the 75% cap                 | the transition: sizes the die-off...; worlds: never lets a year's die-off pass the cap         |
| Taking up a skill together costs more than spreading it out                      | the transition: is worse when everyone took up the gateway skill together...                   |
| The example arc: year 10, year 13, about a third                                 | the transition: plays the example arc                                                          |
| Only a risk word is published                                                    | the transition: is published as a level...; API `world.test.ts`: never says when...            |
| Each era's rule, and Modern the largest                                          | each era's own imbalance (thirteen tests)                                                      |
| Four years below the floor does not fall; five does; any year above starts again | the upkeep floor: counts a year below...; does not fall at four...                             |
| Nobody loses a skill; a lost era's skill does nothing                            | the upkeep floor: takes nobody's skill...                                                      |
| A civilization can fall twice, and never below the Stone Age                     | the upkeep floor: can fall again...                                                            |
| A Library keeps knowledge; without one the ruleset's share is lost               | the upkeep floor: keeps all knowledge with a Library...; regains Classical in about 16 years   |
| An era held before is regained sooner                                            | the upkeep floor: regains an era it held before...                                             |
| A civilization below its collapse line ends: nobody survives                     | collapse: ends a civilization...; leaves a civilization on or above its line alone             |
| The line rises every era, and is measured against the recent peak only           | collapse: has no line in the Stone Age...; measures against the recent peak only               |
| The same seed plays the same world                                               | worlds: plays the same world from the same seed                                                |

## Seeds

Every test that rolls dice uses fixed seeds and puts the seed in its failure message, so
a failure can be replayed exactly.

| Test                        | Seeds       |
| --------------------------- | ----------- |
| Reaching the Present        | 1 to 20     |
| The year a die-off comes    | 1 to 10,000 |
| Luck, and the stacking cap  | 1 to 1,000  |
| Together against spread out | 1 to 40     |
| The transition year varies  | 1 to 50     |
| The stress ruleset          | 1 to 5      |
| The example arc             | 112         |
| Regaining Classical         | 11 to 15    |

`eras-test-support.ts` has the seeded world runner these use: `runWorld({ seed, ruleset,
years })` plays a world through the real steps and returns one line per year.

## Running them

    pnpm --filter @civ/rules test -- eras

They run with every other test on each pull request (the `checks` job in CI).
