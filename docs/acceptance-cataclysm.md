# Acceptance: Cataclysm roll and resolution

Built from the part's summary: "rolls the hidden daily cataclysm check in step 5 of the year
resolution, picks its tier, toll and Stone Age type, applies deaths through the…" The full
"done when" list was not supplied; check this against the list on the board.

| What                                                                                           | Where it is proven                                    |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Each year has a 0.8% chance of a cataclysm                                                     | `packages/rules/src/survival.test.ts` (200,000 years) |
| Tiers split 70% minor, 25% major, 5% extinction-level                                          | same                                                  |
| Tolls stay in range: 5–10%, 15–30%, 40–70%                                                     | same                                                  |
| The type is one of the six Stone Age events; a meteor is never minor                           | same                                                  |
| After one strikes, none can strike for 30 years                                                | same, and `apps/worker/src/world-rules.test.ts`       |
| Deaths go through the survival selection, weighted more evenly than attrition                  | `survival.test.ts`                                    |
| It falls only on those who survived attrition that year                                        | `world-rules.test.ts`, `year.test.ts`                 |
| Events that damage food destroy the same share of stored food                                  | both                                                  |
| It is hidden beforehand and published afterwards: type, tier, toll, expected and actual deaths | `world-rules.test.ts`                                 |
| A year without one leaves no trace                                                             | both                                                  |
| The same random numbers are drawn whether or not it fires                                      | `survival.test.ts`                                    |
| The dashboard and the year in review name the cataclysm                                        | `world.test.ts`, `world-screens.test.tsx`             |

Notes:

- **Lasting effects are not built.** The design gives minor, major and extinction-level
  events one, two to four, and five or more years of reduced output. Here the damage is the
  deaths and the lost food in the year it strikes. The rest is the event catalogue part.
- **No skill reduces the toll yet,** since there are no skills.
- **Everywhere at once.** With one region, regional targeting has nothing to choose.
- The Stone Age list has six events. Plague and solar storm arrive in later eras.
- `cataclysm.indiscriminateShare` (0.5) is a placeholder for "random chance carries more
  weight than in attrition".
