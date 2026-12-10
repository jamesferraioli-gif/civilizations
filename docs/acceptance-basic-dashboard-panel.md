# Acceptance: Basic dashboard panel

Built from the part's summary: "the public world dashboard: GET /api/world/dashboard and the
page /dashboard. It shows era, year, world number, living population, queue length…" The
full "done when" list was not supplied; check this against the list on the board.

| What                                                                                                                                                                | Where it is proven                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `GET /api/world/dashboard` returns era, year, world number, living population, cap, queue length, deadline, last year's totals, recent years and discovered regions | `apps/api/src/world/world.test.ts` (exact response) |
| It is public: a signed-out visitor gets exactly what a player gets                                                                                                  | same                                                |
| It contains totals only: no player, lineage, action or gold                                                                                                         | same                                                |
| The dead are not counted as living; undiscovered regions are not listed                                                                                             | same                                                |
| `resolving` is true after the deadline and while a tick run is running                                                                                              | same                                                |
| `/dashboard` shows all of it, with a countdown from server time                                                                                                     | `apps/web/components/world/world-screens.test.tsx`  |
| The page reloads when a year resolves                                                                                                                               | same                                                |
| No resolved year yet, and no world at all, each have their own message                                                                                              | same                                                |

Notes:

- Food, knowledge and stability are not shown because nothing computes them yet. They
  belong to the year tally part and have a place here when it is built.
- Recent years are a table, not a chart.
