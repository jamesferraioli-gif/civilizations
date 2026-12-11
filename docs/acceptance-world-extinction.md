# Acceptance: World extinction and new world

Built from the part's summary: "worker-side step in the daily resolution that detects zero
living population, closes the current world with a final record, and opens the next…" The
full "done when" list was not supplied; check this against the list on the board.

All proven in `apps/worker/src/world-rules.test.ts`, against a real database.

| What                                                                                        | Status                                    |
| ------------------------------------------------------------------------------------------- | ----------------------------------------- |
| When everyone alive at the start of a year dies in it, the world ends                       | Verified                                  |
| The world is marked `ended` with an end time, and stays on its last year                    | Verified                                  |
| Its final record holds years lasted, furthest era, what finished it and its last population | Verified                                  |
| The next world opens: next number, year 1, Stone Age, an untouched homeland                 | Verified                                  |
| Everyone is in the new world's queue: those already waiting first, in order, then the dead  | Verified                                  |
| Nobody is born in the year a world ends                                                     | Verified                                  |
| It all happens in the resolving transaction, with the tick run marked finished              | Verified                                  |
| The `year-resolved` event says the world ended                                              | Verified                                  |
| Running the ended year again changes nothing                                                | Verified                                  |
| The new world's first year resolves normally and its founding band is born                  | Verified                                  |
| A replay opens the same new world (same seed)                                               | Verified                                  |
| A world with even one survivor does not end                                                 | Verified                                  |
| A new world nobody has been born into yet is not treated as extinct                         | Verified                                  |
| The dashboard says which world came before and what ended it                                | `world.test.ts`, `world-screens.test.tsx` |

Notes:

- **What counts as extinct.** Everyone who began the year is dead by its end. Births happen
  earlier in the year than deaths, so without this rule the year's newborns would keep a dead
  world going; they are sent to the new world's queue with everyone else.
- **Small worlds end easily,** as the design intends. A world with one living player ends
  the day that player dies.
- **The queue carries over whole.** Nobody loses their place.
- The final record is kept on the `worlds` row. The hall of worlds part reads it from there.
