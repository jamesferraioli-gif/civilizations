# The daily email

Each time a year opens, every player is emailed what happened in the year just ended, how
the world stands, where they stand, and buttons that make this year's move without opening
the game.

## What it says

- **This year's card.** The situation the year is lived under, as the turn screen shows
  it: a quiet year's card, a condition and what it changes, or a dilemma and its two
  answers. Left out when no card was dealt. It never says which answer is for the common
  good or how anyone has answered. See `docs/situations.md`.
- **Last year.** The same sentences the Last year window gives for why the year went as it
  did, then people (start, births, deaths by cause, end) and food (gathered, eaten, in
  store). In a new world's first year: how the last world ended.
- **The world now.** How many are alive against what the land can hold, how many are
  waiting to be born, the era, stability, food in store, knowledge, the era section's
  summary line, the collapse line and how far above or below it the civilization is, and
  each warning sign.
- **You.** For a living player: what they chose last year (or that the turn was missed),
  gold earned, gold and skill held. For a player waiting to be born: that their character
  died, if it did last year, and their place in the line with the year they can expect to
  be born.
- **Your move.** One button each for the moves open to them out of Work, Explore, Build
  and Rest, with what each does to the food store, and how many hours are left.

All of it is what the game already shows that player. Nothing is about any other player,
and numbers are whole.

Learn and Migrate are not offered as buttons, because each needs a further choice (which
skill, which region). The email links to the game for those.

## How it looks

A dark masthead with the year and the era, then the year's card, then, for a living
player, the moves: they are what the email is for. Each move is a full-width button with what it does to the
food store written on it. Below come last year (the reasons, then four figures: alive at
the start and end, born, died), the world now as tiles with bars for stability and how
full the land is, warnings as coloured callouts, and the player's own lines.

It is built for mail apps, which are far stricter than browsers: tables and inline styles
only, no stylesheet, script, image or web font, and it is told to stay light so dark mode
does not recolour it badly. It reads at 320 pixels wide and stops growing at 600. The
plain-text version says the same things for mail apps that show no HTML.
`apps/api/src/email/html.ts` draws it; `compose.ts` decides what it says.

## Making a move from it

A button opens `/email/turn` on the web app, with that move already picked. The player
presses **Submit** and the move is saved. They can pick another and submit again until the
year closes. No sign-in is needed.

In a dilemma year the page also shows the dilemma and its two answers. The player picks
one, or none, and the one **Submit** saves the move and the answer together. The email
itself shows the answers but has no link that answers: an answer is only ever sent by the
button on the page. A move sent without an answer keeps any answer already given, here
or in the game.

It takes two presses, not one, on purpose. Mail software opens the links in an email to
scan them, some of it with a full browser. If opening a link made the move, a scanner would
play a turn for every player every day, and nobody would ever miss one. So opening the page
only reads where the turn stands, and the move is made by the button. The sign-in email
works the same way for the same reason.

## The token

Each email's links carry a token made for that one email: 32 random bytes. Only its
SHA-256 hash is stored (`turn_emails.token_hash`).

| With the token, someone can                                 | They cannot                                    |
| ----------------------------------------------------------- | ---------------------------------------------- |
| Choose Work, Explore, Build or Rest for that player         | Sign in, or read anything about the account    |
| ...and answer that year's dilemma, while the year is open   | Choose Learn or Migrate                        |
| Turn that player's daily email off, or back on, at any time | Act for any other player, or in any other year |

So a forwarded email lets someone else play one ordinary move for the sender that year,
and answer that year's dilemma for them, and nothing more. The email says so, and asks not to be forwarded.

## Who gets it, and when

Everyone who has named a lineage, has an email address, and has not turned it off. Never
a computer-run lineage, and never a deleted account. Players waiting to be born get it
too: it is how they hear what is happening and when they can expect to return.

It is sent by the API service, which already has the mail settings, so no new setting or
secret is needed anywhere. The API sends:

- when the worker announces that a year has resolved,
- every five minutes, in case that moment was missed,
- and once when it starts, in case a year resolved while it was down.

Each player is claimed in `turn_emails` before their email is written, with one row for
each player, world and year. However many times the sender runs, and on however many
servers at once, a player gets one email for a year. Nothing is sent once a year's
deadline has passed or the worker has started on it.

An email the mail provider refuses is recorded as `failed` and is not tried again that
year. The log line `email.turn.batch` gives how many were sent and how many failed, and
never an address.

Emails go out in batches of up to 100, through the provider's batch endpoint.

## Turning it off

- **In any email:** "Stop these emails" opens a page with one button. Mail apps that show
  their own unsubscribe button use the `List-Unsubscribe` header, which works in one
  press.
- **In the game:** a switch in the player's own lineage window, "Email me each day".

Both set `users.reminder_opt_in`. It is on for everyone until they turn it off. Turning it
off changes nothing else: a missed turn still counts as missed.

## Routes

| Route                          | Who              | What                                                                                                                       |
| ------------------------------ | ---------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/email/turn`         | anyone, by token | With no move: where the turn stands and the year's card. With a move (and, in a dilemma year, `dilemma_answer`): saves it. |
| `POST /api/email/unsubscribe`  | anyone, by token | Turns the email off. Token in the body or as `?t=`.                                                                        |
| `POST /api/email/resubscribe`  | anyone, by token | Turns it back on.                                                                                                          |
| `GET`, `PUT /api/me/reminders` | signed in        | Whether the caller gets it; turns it on or off.                                                                            |

Nothing here answers a `GET` with a token, so opening a link can change nothing.

## Trying it locally

With no mail settings, the API logs each email it would send as an `email.logged` line,
with the full text and its links. Open a link from the log to try the page.
