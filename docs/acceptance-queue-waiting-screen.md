# Acceptance: Queue waiting screen

Built from the part's summary: "the page at /queue for players whose character is dead or
not yet born. It shows queue position and the projected birth year against the current
year." The full "done when" list was not supplied, so this records what was built and how it
is proven. Check it against the list on the board.

| What                                                                                                    | Where it is proven                                 |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `/queue` shows place in line (N of M), projected birth year and the current year                        | `apps/web/components/world/world-screens.test.tsx` |
| The projection is labelled an estimate and worded as a wait in years and real days                      | same                                               |
| A full world shows "Unknown" and says nobody can be born until there is room                            | same                                               |
| A dead player sees their last life: years lived, born, died, cause                                      | same, and `apps/api/src/world/world.test.ts`       |
| The page moves to `/home` by itself when the player is born                                             | `world-screens.test.tsx`                           |
| A living player who opens `/queue` goes to `/home`; signed out to `/sign-in`; unnamed to `/lineage/new` | checked on the running app, and in both test files |
| `GET /api/me/queue`: position by `joined_at` then id, live projection, 404 with a `state` otherwise     | `apps/api/src/world/world.test.ts`                 |
| The response names nobody else in the line                                                              | same                                               |

Notes:

- The projection is worked out when the page is opened, from the present population, so it
  is right for someone who joined a minute ago. It uses the same function as the stored
  `queue_entries.projected_birth_year`.
- The page refreshes when a year resolves (it listens to `/api/events`).
- Not built here: predictions and foresight for queued players, which are their own part.
