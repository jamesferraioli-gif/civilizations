# The admin window

A window in the world view, next to Dashboard and You, that only the owner is offered and
only the owner can load. It shows how many people and computer-run lineages there are, who
is taking their turn, and whether the daily run and the daily email happened.

## Who can see it

Whoever signs in with an email address listed in `ADMIN_EMAILS` on the **API** service
(`civ-staging-api` in Render): addresses separated by commas, any capitals. Blank, the
default, means nobody. Holding a session for an address means having signed in with it (an
emailed code or Google), so the list cannot be claimed by typing an address somewhere.

- `GET /api/me` includes `"admin": true` for an admin and no such field for anyone else.
- `GET /api/me/admin/stats` answers 404 to a signed-in player who is not an admin, as any
  address that does not exist would, and 401 to someone signed out.
- The Admin button is drawn only when `/api/me` said so. Opening `?panel=admin` by hand as
  anyone else shows "Nothing here."

The answer holds counts and lineage names. It never holds an email address.

**It tells people from computer-run lineages**, which nothing a player can see ever does.
Keep `ADMIN_EMAILS` to people who are meant to know.

## What it shows

Read in one go by `loadAdminStats` (`packages/db/src/admin-stats.ts`). It refreshes every
minute while open.

| Group                 | Number                                  | What it counts                                                                 |
| --------------------- | --------------------------------------- | ------------------------------------------------------------------------------ |
| People                | Players                                 | Accounts, not deleted, that have named a lineage                               |
|                       | Alive now / Waiting                     | Of those, with a living character or a place in the queue, in the active world |
|                       | New in the last day / week              | Accounts created in that time, named or not                                    |
|                       | Signed in, never named                  | Accounts with no lineage                                                       |
|                       | Deleted accounts                        | Accounts whose owner deleted them                                              |
|                       | Daily email off                         | Accounts that turned the daily email off                                       |
| Computer-run lineages | In the game / Alive / Waiting / Retired | As for people. Retired ones made room for a person.                            |
|                       | People among the living                 | People alive as a share of everyone alive                                      |
| Turns (people only)   | Chosen so far                           | Living people with an action saved for the year being lived                    |
|                       | Skipped last year                       | People alive that year with no action saved: they played their default         |
|                       | Missed N or more in a row               | Living people by `characters.missed_turns`                                     |
|                       | The table                               | The last seven resolved years: alive, chose, skipped                           |
| The world and the run | Year, era, stability, knowledge, living | From the active world                                                          |
|                       | Last year resolved                      | How long ago. Past 25 hours it warns: check the worker.                        |
| Daily email           | Sent / Failed / Not sent yet            | This year's rows in `turn_emails`                                              |
| Names to look at      |                                         | People's lineage names the family-safe filter would refuse today (up to 50)    |

A person counts as alive in year Y when they were born in or before Y and had not died
before it. Someone who died while Y resolved, or left during it, still counts for Y.

Computer-run lineages always have an action saved, so they are left out of every turn
number.
