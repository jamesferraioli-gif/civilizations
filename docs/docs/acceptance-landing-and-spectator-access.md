# Acceptance: Landing page and spectator access

Built from the part's summary: "the public page / with a short explanation of the game, live
era, year and population, and links to sign in or watch. It also enforces the…" (the summary
is cut off there; taken to mean the rule that spectators may watch but not act). The full
"done when" list was not supplied; check this against the list on the board.

| What                                                                                                                                     | Where it is proven                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `/` explains the game in three points and shows live era, year, living and queued                                                        | `apps/web/components/world/world-screens.test.tsx`     |
| A visitor is offered "Sign in to play" and "Watch the world"                                                                             | same                                                   |
| A signed-in player is offered their turn, or the naming page if they have no lineage                                                     | same                                                   |
| The page still works when the world cannot be read                                                                                       | same                                                   |
| A signed-out visitor can read every public API route and none of the private ones                                                        | `apps/api/src/world/world.test.ts`, "spectator access" |
| Signed out: `/`, `/world` (with the dashboard window), `/resolving` and `/status` load; `/home`, `/queue` and `/review` go to `/sign-in` | checked on the running app                             |

Notes:

- The system status table that used to be the front page is now at `/status`, linked from
  the foot of the front page.
- Private means every route under `/api/me`, plus `POST /api/lineage`. That rule is in one
  place, the session hook.
