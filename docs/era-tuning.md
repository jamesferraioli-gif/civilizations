# Era tuning

The fifteen eras and every number that belongs to one of them. This table is the era
table in `packages/rules/src/eras/catalogue.ts`, seeded into the `eras` table on every
deploy. A test (`eras.test.ts`, "the tuning document") fails if this page and the code
disagree, so change both together.

Numbers that are not about one era (how a transition's chance grows, how long below the
floor brings a fall, the thresholds inside each era's own rule) are in the ruleset: see
`eras` and `transitionRules` in `docs/ruleset.md`.

## The table

| Era | Name                        | Gateway skill                                       | Knowledge to enter | Gateway share to enter | Minimum years | Floor: people | Floor: core skills | Transition risk                           | Transition die-off | Band narrowing |
| --- | --------------------------- | --------------------------------------------------- | ------------------ | ---------------------- | ------------- | ------------- | ------------------ | ----------------------------------------- | ------------------ | -------------- |
| 1   | Stone Age                   | None                                                | 0                  | 0%                     | 10            | 0             | 0%                 | Starvation in lean years                  | 15% to 26%         | 1.00           |
| 2   | Agricultural                | Farming (`farming`)                                 | 4                  | 30%                    | 16            | 20            | 10%                | Famine                                    | 17% to 28%         | 1.00           |
| 3   | Bronze Age                  | Metalworking (`metalworking`)                       | 6                  | 31%                    | 20            | 25            | 10.5%              | Trade dependence                          | 19% to 30%         | 0.99           |
| 4   | Iron Age                    | Blacksmithing (`blacksmithing`)                     | 9                  | 32%                    | 24            | 30            | 11%                | Internal conflict                         | 21% to 32%         | 0.98           |
| 5   | Classical                   | Engineering (`engineering`)                         | 14                 | 33%                    | 28            | 35            | 11.5%              | Overextension                             | 23% to 34%         | 0.97           |
| 6   | Medieval                    | Masonry (`masonry`)                                 | 20                 | 34%                    | 32            | 40            | 12%                | Hunger and disease                        | 25% to 36%         | 0.96           |
| 7   | Renaissance and Exploration | Navigation (`navigation`)                           | 30                 | 35%                    | 36            | 45            | 12.5%              | Financial bubbles and new diseases        | 27% to 38%         | 0.95           |
| 8   | Industrial                  | Manufacturing (`manufacturing`)                     | 46                 | 36%                    | 40            | 50            | 13%                | Pollution, slum disease and labour unrest | 29% to 40%         | 0.94           |
| 9   | Modern                      | Electricity (`electricity`)                         | 68                 | 37%                    | 44            | 55            | 13.5%              | Total war                                 | 30% to 45%         | 0.93           |
| 10  | Information                 | Computing (`computing`)                             | 103                | 38%                    | 50            | 60            | 14%                | Systemic crashes                          | 32.5% to 47.5%     | 0.92           |
| 11  | Present                     | Artificial intelligence (`artificial_intelligence`) | 154                | 39%                    | 52            | 65            | 14.5%              | Climate stress                            | 35% to 50%         | 0.91           |
| 12  | Near Future                 | Fusion power (`fusion_power`)                       | 231                | 40%                    | 56            | 70            | 15%                | Automation dependence                     | 37.5% to 52.5%     | 0.90           |
| 13  | Interplanetary              | Space colonisation (`space_colonisation`)           | 346                | 41%                    | 60            | 75            | 15.5%              | Supply lines                              | 40% to 55%         | 0.89           |
| 14  | Solar                       | Stellar engineering (`stellar_engineering`)         | 519                | 42%                    | 64            | 80            | 16%                | Concentration                             | 42.5% to 57.5%     | 0.88           |
| 15  | Interstellar                | Interstellar travel (`interstellar_travel`)         | 778                | 43%                    | 68            | 85            | 16.5%              | Fragmentation                             | 45% to 60%         | 0.87           |

How to read a row:

- **Knowledge to enter** and **gateway share to enter** are what the civilization needs
  to enter _this_ era from the one before. In a world sized for more people than the
  ordinary first-era cap, the knowledge target is multiplied by the same scale.
- **Minimum years** is how long _this_ era lasts at least before the next can begin.
- **Floor** is what it takes to keep the era: that many people (scaled the same way) and
  that share of them holding one of the era's core skills.
- **Transition die-off** is the share of the living the era's transition takes, before
  luck (0.6 to 1.4) and the year's cap of 75%.
- **Band narrowing** multiplies every skill's safe band while the civilization is in the
  era.

## Why these values

**Knowledge** starts at 4 for the Agricultural era and each era needs half as much again
(rounded), so the ratio between neighbours stays between 1.4 and 1.6. A world of 400
where about one in eight explores gathers a little under two knowledge a year, which keeps
knowledge ahead of the calendar until the Present and makes it the thing that paces the
space eras: Interstellar needs 778, which such a world could have by about year 450 and in
the simulator's worlds has by about year 600. A world
where few explore is held back by knowledge much sooner.

**Gateway share** starts at 30% and rises a point each era. Later eras need more of the
population to have made the change before the civilization counts as having made it, and
it rises strictly so that no era is easier to enter than the one before.

**Minimum years** add up to 300 for eras 1 to 10, so a civilization that never falls back
reaches the Present in about 300 years, which is about 300 real days. Eras 11 to 15 add up
to another 300, taking a flawless run to about year 600 and leaving room before year 1000
for the falls every real civilization will have. Each era is longer than the last. The
Stone Age is 10 years: long enough to learn the game, short enough that a new world is not
stuck in it.

**The floor** starts at 20 people and a tenth holding core skills, and rises by 5 people
and half a point each era. It is deliberately low: falling back should follow a real
collapse or real neglect of an era's skills, not a bad year.

**Transition die-offs** rise every era. Eras 1 to 8 run from 15% to 40% across the eight,
and eras 9 to 15 from 30% to 60%: the step up at the Modern era is the point where a
civilization gains the means to destroy itself. Within a row, where the die-off lands
between the two ends depends on how lopsided the change was (see
`docs/transition-rules.md`).

**Band narrowing** is 1 for the first two eras, so the bands players already know are
unchanged, and falls by a hundredth each era after. Interstellar's bands are the
narrowest, at 0.87 of their listed width. A larger, more specialised civilization has less
room for error.

**Gateway skills have wide bands.** A gateway skill has to be held by the share in the
table above before the era can begin, so its safe band reaches well above that share: 30
points above for Farming, falling to about 10 points above for Interstellar travel. The
bands are in `docs/skills-catalogue.md`.

## Core skills

An era's core skills are the skills it opens. The floor counts the share of the living
holding any of them.

| Era | Name                        | Core skills                                                                     |
| --- | --------------------------- | ------------------------------------------------------------------------------- |
| 1   | Stone Age                   | Hunting and gathering                                                           |
| 2   | Agricultural                | Farming, Herding, Pottery and storage                                           |
| 3   | Bronze Age                  | Metalworking, Trade, Writing                                                    |
| 4   | Iron Age                    | Blacksmithing, Warfare, Administration                                          |
| 5   | Classical                   | Engineering, Law, Philosophy, Medicine                                          |
| 6   | Medieval                    | Masonry, Guild crafts, Scholarship, Chivalry                                    |
| 7   | Renaissance and Exploration | Navigation, Printing, Banking, Natural science                                  |
| 8   | Industrial                  | Manufacturing, Mining, Steam engineering, Public health                         |
| 9   | Modern                      | Electricity, Mass production, Aviation, Nuclear physics                         |
| 10  | Information                 | Computing, Networks, Biotechnology, Global finance                              |
| 11  | Present                     | Artificial intelligence, Renewable energy, Spaceflight, Climate engineering     |
| 12  | Near Future                 | Fusion power, Robotics, Genetic engineering, Orbital industry                   |
| 13  | Interplanetary              | Space colonisation, Closed ecosystems, Asteroid mining, Terraforming            |
| 14  | Solar                       | Stellar engineering, Megastructures, Planetary governance, Deep-space medicine  |
| 15  | Interstellar                | Interstellar travel, Generation ships, Suspended animation, Stellar cartography |
