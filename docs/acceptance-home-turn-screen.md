# Acceptance: Home turn screen

Status of each "done when" item for this part. The screen is tested in
`apps/web/components/turn/turn-screen.test.tsx` against a stand-in for the API, and the
fields it reads are tested in `apps/api/src/turn/turn.test.ts`. All run in CI. The real page
was also opened in Chrome against the built API and web app, at 360 and 1280 pixels wide.

## Done when

| #   | Check                                                                                                                                                          | Status   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | A player with a living character sees exactly six cards: Work, Explore, Build, Rest, Learn, Migrate, with Work marked as the default when nothing is submitted | Verified |
| 2   | The countdown shows hours, minutes and seconds to the deadline, computed from server time, and is correct when the device clock is an hour wrong               | Verified |
| 3   | Selecting a card calls `PUT /api/me/action` and shows the saved choice; selecting another before the deadline replaces it                                      | Verified |
| 4   | The page shows no data about any other player's choices, and the network responses contain no per-player action fields                                         | Verified |
| 5   | A character with 1 or more missed turns in a row sees a warning with the count and the multiplier; a character with 0 sees none                                | Verified |
| 6   | A first visit shows the NewbornBriefing before the cards are usable; after dismissing it, reloading does not show it again                                     | Verified |
| 7   | A queued player who opens `/home` is redirected to `/queue`; a signed-out visitor is sent to `/sign-in`                                                        | Verified |

Notes on individual items:

- **2.** The offset between server and device time is measured when each response arrives.
  Tested with the device an hour fast and an hour slow.
- **4.** The page requests only `/api/me/turn`, `/api/me/action`, `/api/me/briefing-seen` and
  the public `/api/events`. The API test asserts the exact set of fields in the turn
  response. No population or other totals are shown on this screen yet; the dashboard part
  adds them.
- **5.** The multiplier is worked out by the API from the ruleset (2 to the power of the
  misses) and returned as `missed_turn_multiplier`. The page displays it and computes
  nothing.
- **6.** The dismissal is stored on the character (`briefing_seen`), so it holds across
  devices and is shown again for the player's next life.
- **7.** Checked on the running app. The redirect happens on the server before the page
  renders. The page also redirects if the answer changes while it is open.

## What the screen does

- **Cards.** Each is a button showing its effect and a risk note from the API. The chosen
  card has a tick and "Your choice"; it is not marked by colour alone. A card that cannot be
  chosen stays focusable and gives its reason.
- **Saving.** The choice appears at once. If the server refuses it, the previous choice is
  put back and a message says so.
- **Countdown.** At zero it becomes "The year is resolving" and the cards close.
- **New year.** The page listens to `/api/events` and reloads the turn when a year resolves,
  so yesterday's turn is never shown after midnight. While resolving, it also checks every 15
  seconds.
- **Loading and errors.** A failed load shows an error with a retry and states that nothing
  was chosen.
- **Ended session.** A 401 sends the player to `/sign-in?error=session`, which explains why.

## Empty states until later parts

- **Situation:** always "A quiet year". Conditions and dilemmas render when the API returns
  them (tested with stand-ins), and a dilemma answer is sent in the same request as the
  action.
- **Goals:** "No goals yet."
- **Skill:** "None yet."
- **Briefing:** fixed text and the current era and year. The last-three-events content comes
  with the arrival briefing part.

## Added to the API for this screen

`GET /api/me/turn` gains `lineage`, `character.can_learn_from_year`,
`missed_turn_multiplier`, `briefing_seen`, `goals`, and an `effect` and `risk_note` on each
action. New: `PUT /api/me/briefing-seen`.

## Differences from the plan

- **Next.js, not Vite.** The route is `apps/web/app/home/page.tsx`. Components are in
  `apps/web/components/turn/`: `ActionCards`, `DeadlineCountdown`, `SituationPanel`,
  `CharacterStatus`, `MissedTurnWarning`, `GoalsList`, `NewbornBriefing`, and the `useTurn`
  hook, which uses TanStack Query.
- **No link to `/resolving`.** That page belongs to a later part. The resolving message is
  shown in place.
- **Session-expired page.** The sign-in page with a message, not a separate page.
- **Mobile layout** was checked in a real browser at 360 pixels: no sideways scrolling.
  There is no automated layout test.
