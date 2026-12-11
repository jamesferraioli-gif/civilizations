# Acceptance: Survival score and selection

Status of each "done when" item. All are proven in `packages/rules/src/survival.test.ts`,
with no database. They run in CI on every push. The formula, with a worked example, is in
`packages/rules/README-survival.md`.

## Done when

| #   | Check                                                                                                                                  | Status   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | For a fixed seed, world, year and inputs, two runs return identical dead lists and identical breakdowns                                | Verified |
| 2   | A character at 128 times the risk has a chance of at most 0.90 at any toll, and 1,000 random inputs find none above 0.90               | Verified |
| 3   | At toll 0.20, Rest is strictly lower than Work and Explore strictly higher; Work, Build, Learn and Migrate are equal                   | Verified |
| 4   | A fully prepared character has 0.45 to 0.55 times the chance of an unprepared Work character at toll 0.10, on the defaults             | Verified |
| 5   | Over 10,000 seeded runs at toll 0.10, nobody always dies or always survives, and the average deaths are within 3% of the toll          | Verified |
| 6   | A Migrate character is scored in the region they stand in at resolution, with origin and destination of different danger               | Verified |
| 7   | With cause cataclysm and a different protective skill list, different skills count as relevant, and luck weighs more than in attrition | Verified |

Notes:

- **4.** The ratio is 0.498: resting (0.6) times one minus full protection (0.17).
- **5.** 40 people with a mix of actions and missed turns; every one of them died in some
  runs and lived in others.
- **6.** A migrant is scored with the region they are moving to. The region's danger is
  passed in by the caller; density itself belongs to the regions part.
- **7.** Attrition's luck weight is 0 on the defaults, so personal risk counts in full. A
  cataclysm draws how indiscriminate it is each time, averaging one half.

## Deliverables

| Deliverable                                    | Where                                          |
| ---------------------------------------------- | ---------------------------------------------- |
| `computeSurvivalScores` and `selectDead`       | `packages/rules/src/year/survival.ts`          |
| Ruleset keys with a table explaining each      | `survival.*` and `risk.*` in `docs/ruleset.md` |
| `FactorBreakdown` per character and a summary  | same file; the summary is `SelectionRecord`    |
| Test suite with a 10,000-run statistical check | `packages/rules/src/survival.test.ts`          |
| README with the formula and a worked example   | `packages/rules/README-survival.md`            |

## Differences from the card

- **Where the numbers live.** The rest and explore factors, the missed-turn base and the cap
  were already in the ruleset under `risk.*`, so they stay there. `survival.*` holds the new
  ones. The defaults for rest and explore are now the card's 0.6 and 1.15.
- **Signatures.** `selectDead(scores, stream)`: the scores already carry the toll, and the
  dice come from a stream per character, not one shared generator.
- **No baseline parameter.** Chances are scaled to the toll, so a common baseline cancels out.
- **The per-character breakdown is not published.** It is returned to the caller, but only
  the averages go into the year's public result. A character's action factor would reveal
  what they chose, and actions are blind.
- **The cap loop** runs until nobody new is capped, at most once per character, not a fixed
  five passes. The total then equals the toll exactly, which five passes would not guarantee.
- **An existing database keeps its old rest and explore values** (0.5 and 1.1 on staging),
  because an upgrade only adds what is missing. A new database starts with 0.6 and 1.15.
