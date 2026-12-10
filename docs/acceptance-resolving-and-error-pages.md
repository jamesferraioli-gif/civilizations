# Acceptance: Year resolving and error pages

Built from the part's summary: "builds the /resolving holding screen shown between the 00:00
UTC deadline and the moment the year's results are published, plus the 404, 50…" (cut off;
taken to mean the 404 and 500 pages). The full "done when" list was not supplied; check this
against the list on the board.

| What                                                                                    | Where it is proven                                                    |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `/resolving` shows "Year N is resolving" while the year is closed                       | `apps/web/components/world/world-screens.test.tsx`                    |
| When the year resolves it shows "Year N has begun" with links to the turn and the world | same                                                                  |
| Opened with `?next=/home`, it returns there by itself once the year has resolved        | same                                                                  |
| `next` is only ever a path on this site                                                 | same                                                                  |
| The turn screen and dashboard link to it once the countdown reaches zero                | same, and `turn-screen.test.tsx`                                      |
| An unknown address shows a 404 page with the right status                               | checked on the running app                                            |
| A page that fails shows a 500 page with "Try again", and says saved actions are safe    | `apps/web/app/error.tsx`, `global-error.tsx`; not triggered in a test |

Notes:

- The resolving screen is open to everyone and uses only the public dashboard.
- It watches `/api/events`, and also checks every 15 seconds in case an event is missed.
- The 500 pages were built and compile, but nothing in the test suite forces a page to
  crash, so they have not been seen rendering.
