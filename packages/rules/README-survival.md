# How survival is scored

`src/year/survival.ts` turns a toll into who dies. A toll is the share of the living a
die-off is expected to take. The functions decide who, never how many.

## The formula

Each character gets a **weight**: how exposed they are compared with someone who worked, has
missed no turns and has no protection, who weighs 1.

```
weight = action factor × (1 − protection) × missed-turn multiplier × region factor
```

| Factor                 | Value                                                             | Ruleset key                                         |
| ---------------------- | ----------------------------------------------------------------- | --------------------------------------------------- |
| Action factor          | 0.6 for Rest, 1.15 for Explore, 1 for Work, Build, Learn, Migrate | `risk.restRiskModifier`, `risk.exploreRiskModifier` |
| Protection: resilience | up to 0.2, in proportion to the skill's resilience                | `survival.resilienceWeight`                         |
| Protection: level      | up to 0.15, in proportion to how far the skill is upgraded        | `survival.levelWeight`                              |
| Protection: relevance  | 0.15 when the skill protects against this cause                   | `survival.relevanceBonus`                           |
| Missed-turn multiplier | 2 for each missed turn in a row, multiplied together              | `risk.missedTurnMultiplier`                         |
| Region factor          | the region's own danger, 1 unless the caller says otherwise       | supplied by the caller                              |

A character who migrates is scored in the region they are moving to.

**Luck.** Each die-off draws once how indiscriminate it is, between 0 and 1. That share of
every weight is replaced by the average weight, pulling everyone toward the same chance. For
attrition the draw is always 0 with the starting numbers (`survival.attritionLuckWeight`).
For a cataclysm it averages 0.5 (`cataclysm.indiscriminateShare`), so some disasters spare
the careful and some take people almost at random.

**From weight to chance.** The weights are scaled so the chances add up to the toll times
the number of characters. That makes the expected number of deaths exactly the toll.

**The cap.** No chance goes above 0.90 (`risk.probabilityCap`). When scaling would push
someone past it, they are held at 0.90 and the scale is worked out again for everyone else,
so the total stays at the toll and a die-off with many neglected characters does not
under-kill.

**The dice.** Each character then has their own roll against their chance, from a random
stream keyed by their id. Adding or removing a character never changes anyone else's roll.

## A worked example

Ten people, a toll of 20 percent, so 2 deaths expected. Attrition, no luck.

| Who      | Action  | Missed | Weight    | Chance                  |
| -------- | ------- | ------ | --------- | ----------------------- |
| 7 people | Work    | 0      | 1         | 2 × 1 / 9.75 = 0.205    |
| 1 person | Rest    | 0      | 0.6       | 2 × 0.6 / 9.75 = 0.123  |
| 1 person | Explore | 0      | 1.15      | 2 × 1.15 / 9.75 = 0.236 |
| 1 person | Work    | 1      | 1 × 2 = 2 | 2 × 2 / 9.75 = 0.410    |

The weights add up to 7 + 0.6 + 1.15 + 2 = 9.75. Each chance is the 2 expected deaths shared
out by weight. The chances add up to 2.

Now give one of the workers a fully upgraded, relevant skill with full resilience. Their
protection is 0.2 + 0.15 + 0.15 = 0.5, so their weight is 1 × 0.5 = 0.5: half that of an
unprepared worker, which is the design's target. If they also rest, it is 0.6 × 0.5 = 0.3.

## What is published

`applyToll` returns a record for the year's public result: the toll, the expected and actual
deaths, the luck drawn, the value of each factor, and the average of each factor across
everyone. It names nobody. The per-character breakdown (`FactorBreakdown`) is returned to the
caller but is not published, because a character's action factor would reveal what they
chose, and actions are blind.

## Functions

| Function                | What it does                                                        |
| ----------------------- | ------------------------------------------------------------------- |
| `survivalInputs`        | Builds the scoring inputs for everyone alive in a year's state.     |
| `computeSurvivalScores` | One chance and one factor breakdown per character.                  |
| `selectDead`            | Rolls each character's die and returns the ids of the dead.         |
| `applyToll`             | Does all three on a year's state and returns the record to publish. |
