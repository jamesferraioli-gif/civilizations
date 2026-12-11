# Acceptance: Year tally of food and stability

Built from the part's summary: "the rules-engine step that totals the year's actions into
food produced and consumed, knowledge from Explore discoveries, project labour from…" The
full "done when" list was not supplied; check this against the list on the board.

| What                                                                                 | Where it is proven                                           |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| Work gathers 2 food, Rest 0.25; Build, Learn and Migrate none; all from the ruleset  | `packages/rules/src/tally.test.ts`                           |
| Each person eats 1; each explorer costs 0.5 more                                     | same                                                         |
| A surplus goes into the region's reserve; a deficit draws it down, never below zero  | same                                                         |
| What the reserve cannot cover is recorded as a shortfall                             | same                                                         |
| Each region feeds itself                                                             | same                                                         |
| Each explorer has a 2% chance of a discovery; each discovery is 1 knowledge          | same (400 seeded worlds)                                     |
| Build actions are counted as labour                                                  | same                                                         |
| Stability rises 5 in a fed year and falls by up to 40 in a hungry one, kept in 0–100 | same                                                         |
| The dead are not counted; nobody is killed or changed by the tally                   | same                                                         |
| Only totals are published, never how many chose each action                          | same                                                         |
| Food, knowledge and stability are saved and carried into the next year               | `apps/worker/src/world-rules.test.ts`                        |
| The dashboard shows food in store, knowledge and stability                           | `apps/api/src/world/world.test.ts`, `world-screens.test.tsx` |

Notes:

- **A shortfall kills nobody yet.** What hunger costs in lives is the attrition part. Until
  then a hungry year only lowers stability.
- **Stability is new.** The design names it but gives no numbers; the three values in the
  ruleset are placeholders.
- **Labour has nowhere to go** until shared projects exist. It is counted and published.
- **A discovery pays no gold and opens no region yet.** Those are the explore and regions
  parts. Knowledge accumulates toward the next era for the era part to read.
- Food is stored in part units now (`regions.food_reserve` became a decimal).
