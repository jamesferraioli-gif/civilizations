# Acceptance: Year in review screen

Built from the part's summary: "the private page /review and its endpoint GET /api/me/review.
After each year resolves, a signed-in player sees a summary of their own year…" The full
"done when" list was not supplied; check this against the list on the board.

| What                                                                                                                                      | Where it is proven                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `GET /api/me/review` returns the latest resolved year: the caller's action, whether it was submitted, gold earned, and the world's totals | `apps/api/src/world/world.test.ts` (exact response) |
| A missed turn is shown as the default action, played for them                                                                             | same, and `world-screens.test.tsx`                  |
| A death shows its cause and no gold                                                                                                       | same                                                |
| Born that year, waiting in the queue, and not yet joined are told apart                                                                   | same                                                |
| `?year=N` reviews an earlier year, with links to the years either side                                                                    | same                                                |
| One player never sees another's action                                                                                                    | `apps/api/src/world/world.test.ts`                  |
| 404 for a year not yet resolved, 400 for a bad year, 401 signed out                                                                       | same                                                |
| `/review` is private: signed-out visitors go to `/sign-in`                                                                                | checked on the running app                          |

Notes:

- Gold earned is the year's survivor payment. A gold ledger with other sources is its own
  part; this reads from it when it exists.
- The review covers the current world only.

## Addition: why the year went as it did

The world section now ends with a **Why** list, written by `explainYear` in
`packages/db/src/explain.ts` from the year's published totals: food grown against food
needed and what the store covered, how many starved, why fewer children were born, which
die-off struck and what brought it on, deaths from sickness, and what moved stability
("Stability fell from 80 to 42: hunger -30 and missed turns -8"). It never names anyone or
gives a chance. To make this possible the tally now publishes stability's breakdown
(`tally.stability.changes`) and births publishes `heldBack` (`famine`, `unrest` or null).
Years resolved before this change say less. Tested in `packages/db/src/explain.test.ts`,
the worker's starvation test and the web review tests.
