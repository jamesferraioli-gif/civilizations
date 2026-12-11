# Acceptance: Survival score and selection

Built from the part's summary: "a pure function set in the rules-engine package that turns a
toll (share of living characters who die) into one personal death chance per character…" The
full "done when" list was not supplied; check this against the list on the board.

All in `packages/rules/src/year/survival.ts`, tested in `packages/rules/src/survival.test.ts`.

| What                                                                                              | Status                       |
| ------------------------------------------------------------------------------------------------- | ---------------------------- |
| With nobody different, everyone's chance is the toll                                              | Verified                     |
| The chances always add up to the toll times the living, so the expected deaths are the toll       | Verified                     |
| Resting halves a character's chance; exploring raises it by a tenth                               | Verified                     |
| Each missed turn in a row doubles it; seven in a row is 128 times                                 | Verified                     |
| No chance is ever above 90%; what the cap takes is shared among the rest                          | Verified                     |
| Nobody is certain to die and nobody is certain to survive                                         | Verified                     |
| Each character gets their own roll; the death count lands near the toll, not on it                | Verified (400 seeded worlds) |
| The resting die about half as often as the working                                                | Verified (200 seeded worlds) |
| A cataclysm can weigh personal risk less (`indiscriminateShare`)                                  | Verified                     |
| The published record gives the toll, expected and actual deaths and the factors, and names nobody | Verified                     |
| The same seed gives the same dead                                                                 | Verified                     |

Notes:

- **How the chance is built.** Each character has a weight: 1, times 0.5 if they rested,
  times 1.1 if they explored, times 2 for each missed turn. Chances are the weights scaled
  so they add up to the toll.
- **Risk is relative.** Because the total is fixed by the toll, a neglectful majority makes
  the careful safer, and if everyone rests nobody gains.
- **Skills and resilience are not in it yet.** The design lists skill level and relevance to
  the cause among the factors; they join the weight when skills exist.
- Cataclysms use it now. Attrition will when it is built.
