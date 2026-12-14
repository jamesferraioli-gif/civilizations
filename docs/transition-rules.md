# Transition rules

Entering an era starts a **transition**. While it lasts, everyone produces more
(`eras.transition.outputMultiplier`, 1.25) and births run at the new-age rate. It ends in
a die-off. This page is how that die-off is timed and sized.

Nothing here is shown to players except a risk word (low, elevated, high or severe) and
what is at risk. The game never gives a date, a countdown or a chance, because it has
none to give: the die-off is rolled afresh each year and never stored.

## When it comes

The year an era begins is year 1 of its transition. From year 2 the die-off has a chance
of coming each year, and the chance rises every year until it is certain:

| Year of the transition | 1   | 2   | 3   | 4   | 5   | 6   | 7   | 8   | 9   | 10   |
| ---------------------- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---- |
| Chance that year       | 0%  | 14% | 20% | 26% | 32% | 38% | 44% | 50% | 56% | 100% |

Across many worlds it comes most often in years 2 to 5, and now and then as late as year 10. It comes once. If the civilization falls back an era first, the transition ends with
no die-off: the fall was the price.

Ruleset: `eras.transition.firstYear`, `baseChance`, `growthPerYear`, `certainFromYear`.

## How large it is

    severity = (synchrony x syncWeight + the era's rule x ruleWeight) / (syncWeight + ruleWeight)
    expected toll = era's smallest die-off + (largest - smallest) x severity
    toll = expected toll x the rule's multiplier, if it has one, x luck (0.6 to 1.4)

and never more than 75% of the living in one year, together with everything else that
killed that year. The era's smallest and largest die-off are in `docs/era-tuning.md`.

**Synchrony** is the share of the gateway skill's holders who took it up within the same
two years (`eras.transition.syncWindowYears`), measured in the year the era begins and
fixed from then on. Everyone switching to farming together scores 1. A skill that spread
over a generation scores near 0. A civilization that rushes an era pays for it.

**The era's rule** is below. Each returns a factor from 0 (in balance) to 1, and a label
in plain words. Both are kept with the die-off in `attrition_events.factors`, with the
synchrony, so any die-off can be explained afterwards.

## The fifteen rules

Each rule belongs to the era being entered. Thresholds are in the ruleset under
`transitionRules`, by era.

| Era                           | At risk                                   | What raises it                                                                                                                                                    | In balance when                                                               |
| ----------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 1 Stone Age                   | Starvation in lean years                  | A small band (under 30) with less than a year of food in store, worst in a lean year                                                                              | There is a year of food in store                                              |
| 2 Agricultural                | Famine                                    | Farming above its safe band while herding and hunting together fall under 20%. If the harvest also fails that year, the toll is **tripled**                       | Farming is inside its band and enough still herd or hunt                      |
| 3 Bronze Age                  | Trade dependence                          | Trade above its band, and producers under 40% of the living                                                                                                       | Trade is inside its band and producers are plentiful                          |
| 4 Iron Age                    | Internal conflict                         | Warfare above its band; civil war at 40%                                                                                                                          | Warfare is inside its band                                                    |
| 5 Classical                   | Overextension                             | Administration and Law together below what the population needs: 5% in an empty land, 15% in a full one                                                           | They keep pace with the population                                            |
| 6 Medieval                    | Hunger and disease                        | Medicine under 5% in crowded land                                                                                                                                 | Medicine is at 5%, or the land is empty                                       |
| 7 Renaissance and Exploration | Financial bubbles and new diseases        | Banking above its band (a bubble) and Navigation above 30% (diseases brought home), half each                                                                     | Both are inside their limits                                                  |
| 8 Industrial                  | Pollution, slum disease and labour unrest | Manufacturing and Mining above 50% together; Public health under 5% in crowded land; low stability. A third each                                                  | Industry is moderate, public health is staffed and the civilization is stable |
| 9 Modern                      | Total war                                 | Warfare and Nuclear physics held together: full at 20% and 10%. The toll is multiplied by up to **2**, the largest of any era                                     | Either is absent                                                              |
| 10 Information                | Systemic crashes                          | Global finance or Networks above its band. Flagged `all_regions`: it reaches every region within the year                                                         | Both are inside their bands                                                   |
| 11 Present                    | Climate stress                            | Industrial output added up over every year since the Industrial era (`worlds.accumulated_industry`), less what Renewable energy and Climate engineering take back | Little industry has ever built up                                             |
| 12 Near Future                | Automation dependence                     | Producers under 30%. Past half way it is flagged `food_skill_loss`: few remember how to grow food                                                                 | Producers are at 30%                                                          |
| 13 Interplanetary             | Supply lines                              | People living off-world without Closed ecosystems at 10%                                                                                                          | Nobody lives off-world, or the ecosystems are staffed                         |
| 14 Solar                      | Concentration                             | Megastructures or Stellar engineering above its band with fewer than 4 settled worlds                                                                             | The civilization is spread over 4 worlds                                      |
| 15 Interstellar               | Fragmentation                             | Ships away without Planetary governance at 5%                                                                                                                     | No ships have left, or governance is staffed                                  |

Eras 13 to 15 read how many people live off-world, how many worlds are settled and how
many ships have left. Until planets exist (a later part) every world has one planet, no
ships and nobody off-world, so these three rules read "in balance" and their transitions
are sized by synchrony alone.

Two flags are recorded and not yet acted on: `all_regions` waits for more than one region
to exist, and `food_skill_loss` waits for a decision on what losing the knowledge of food
should do.

## What players see

- On the Dashboard, under "Era progress": "Transition under way · risk elevated" and
  "At risk: Famine." The four words come from the severity above, against
  `eras.risk.elevatedFrom`, `highFrom` and `severeFrom` (0.25, 0.5 and 0.75). The word says
  how bad the die-off would be, never how soon: it does not rise as the years pass, so it
  cannot be read as a countdown. It falls if the civilization corrects the imbalance.
- Among the warning signs: "Farming adoption at 68%, transition risk elevated".
- In the year's review, afterwards: what the die-off was and what lay behind it.

## A worked example

A world enters the Agricultural era in year 10, after a fifth of the population took up
farming in each of three years. Two thirds of its farmers took it up within the same two
years, so synchrony is high and the risk word is elevated or high. The die-off does not
come in year 11 or 12. It comes in year 13 and takes about a third of the living. This arc
is a test (`eras.test.ts`, "plays the example arc"), with seed 112.
