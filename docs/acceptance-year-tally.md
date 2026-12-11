# Acceptance: Year tally of food and stability

Status of each "done when" item. All are proven in `packages/rules/src/tally.test.ts` with
fixed worked examples and no database. Saving and reading back is proven in
`apps/worker/src/world-rules.test.ts`. They run in CI on every push.

## Done when

| #   | Check                                                                                                                                      | Status   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| 1   | Each Work adds the ruleset's work food; each Rest adds the smaller rest food; Learn and Migrate add 0                                      | Verified |
| 2   | Each Explore subtracts the explore cost and draws one discovery roll; a discovery adds knowledge; the same seed gives the same discoveries | Verified |
| 3   | Each Build adds one labour unit and no food; with no project the labour is recorded as unspent                                             | Verified |
| 4   | Consumed is the living times food per person; the reserve is old plus produced minus consumed, never below 0 and never above the cap       | Verified |
| 5   | `foodReserveLow` is true when the new reserve is less than one year of consumption, and is what attrition will read                        | Verified |
| 6   | Stability moves by the ruleset formula within 0 to 100; a deficit year lowers it and a surplus year raises it                              | Verified |
| 7   | Characters with no submitted action are counted as Work                                                                                    | Verified |

Notes:

- **2.** Each explorer rolls on their own stream, keyed by character id, so adding a
  character changes nobody else's roll.
- **4.** The cap is `stoneAge.reserveCapYears` (5): a region keeps at most five years of what
  its people eat, and the rest is recorded as spoiled. The card says "reserve cap" without a
  unit; years of consumption scales with the population where a fixed number would not.
  The explore cost comes out of the balance as well.
- **5.** The boundary is tested: a reserve of exactly one year is not low. The dashboard
  shows the same test, worked out from the present, as a "Food is running low" warning.
- **7.** The default action is filled in when the year is loaded, so the tally sees Work.

## The worked examples in the tests

| World                           | Gathered | Explore cost | Eaten | Result                       |
| ------------------------------- | -------- | ------------ | ----- | ---------------------------- |
| 10 Work, 3 in store             | 20       | 0            | 10    | 13 in store                  |
| 2 Work, 8 Rest                  | 6        | 0            | 10    | 4 short, 0 in store          |
| 4 Work, 6 Explore, 10 in store  | 8        | 3            | 10    | 5 in store                   |
| 5 Learn, 5 Migrate, 30 in store | 0        | 0            | 10    | 20 in store                  |
| 10 Work, 45 in store            | 20       | 0            | 10    | 50 in store, 5 spoiled (cap) |
| Nobody                          | 0        | 0            | 0     | nothing, and not flagged low |

## Deliverables

| Deliverable                                                             | Where                                                 |
| ----------------------------------------------------------------------- | ----------------------------------------------------- |
| `tallyYear` returning food, knowledge, stability, labour and indicators | `packages/rules/src/year/tally.ts`                    |
| Stone Age values and thresholds in the ruleset                          | `stoneAge.*` and `stability.*`, see `docs/ruleset.md` |
| `TallyResult`, with per-action counts used only for totals              | same file. The counts are never published.            |
| Unit tests with fixed worked examples                                   | `packages/rules/src/tally.test.ts`                    |

## Differences from the card

- **Signature.** `tallyYear(state, ruleset, stream)`: each character's action is already in
  the state, so there is no separate actions argument.
- **Production lookup** is `foodProduced(action, era, ruleset)`, keyed by action and era for
  later eras and skills to extend.
- **Fixed precision.** Food is rounded to a thousandth of a unit at every step.
- **Cataclysm after-effects** are read here: while one lasts, food gathered is multiplied by
  the world's output multiplier.
- **A shortfall kills nobody.** That is the attrition part's job; the tally only records it.
