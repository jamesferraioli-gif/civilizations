# Privacy, terms and accounts

What the game promises the people who play it, and where in the code each promise is kept.
Read this before changing sign-in, the daily email, lineage names or anything that stores
something about a person. If the code changes, the privacy page must change with it.

**These pages were written to match the code, not reviewed by a lawyer. Have one read
`/privacy` and `/terms` before the game is advertised widely.** The pages name no company:
add the operating business's legal name and address if your lawyer asks for them.

## The pages

| Page       | File                            | Linked from                                    |
| ---------- | ------------------------------- | ---------------------------------------------- |
| `/privacy` | `apps/web/app/privacy/page.tsx` | The foot of every page, sign-in, naming, terms |
| `/terms`   | `apps/web/app/terms/page.tsx`   | The foot of every page, sign-in, naming        |

`LEGAL_UPDATED` in `apps/web/lib/legal.ts` is the date both pages show. Change it whenever
their words change.

**Contact address.** Both pages say where to write. Set `CONTACT_EMAIL` on the web service
in Render (it is not a secret). Until it is set, the pages say to reply to any email from
the game, which only works if the `EMAIL_FROM` inbox is read.

## What each statement on the privacy page rests on

| The page says                                        | Where it is true                                                                     |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| We collect an email address, and a Google id if used | `users` table: `email`, `google_id`. Nothing else about the person.                  |
| The lineage name is public                           | Search, lineage cards, records.                                                      |
| This year's move is never shown to others            | `docs/world-view.md`: only last year's action is published.                          |
| One sign-in cookie, no tracking cookies              | `apps/api/src/auth/plugin.ts`. No analytics or advertising code exists.              |
| The internet address is kept briefly                 | `magic_link_tokens.requested_ip`, removed when the link expires.                     |
| Error reports go to us                               | Sentry, with tracing off (`tracesSampleRate: 0`).                                    |
| Who else handles it                                  | Render (hosting, database), Upstash (Redis), Resend (email), Sentry, Google sign-in. |
| No chat, no contact between players                  | There is no route that carries one player's words to another.                        |

Adding an analytics tool, a new email provider, a chat feature, or a new stored field about
a person makes the page wrong. Update the page in the same change.

## Minimum age

You must be 13 or older to have an account. The number is `MINIMUM_AGE` in
`packages/config/src/age.ts`; the sign-in page, the naming page, the API's message and both
policy pages all read it from there. Thirteen is the age under which United States law
(COPPA) requires a parent's consent before a child's email address is collected. Some
countries set the line higher, up to 16.

The game is for anyone of that age, not only families. Nothing on the site addresses
children or parents; advertising it to families is a separate matter from what the site
says, but see the note at the top about a lawyer's review before doing so.

- The sign-in page states the minimum age, with links to both pages.
- Naming a lineage (the one-time step that makes someone a player) needs a ticked box: "I am
  13 or older, and I accept the terms and privacy policy." `POST /api/lineage` refuses
  without `"ageConfirmed": true` (`AGE_CONFIRMATION_REQUIRED`).
- The moment is recorded in `users.age_confirmed_at`. It is null for accounts made before
  this was added; they were not asked. (The column was first named `adult_confirmed_at`; migration `0016_age-confirmed` renamed it.)
- The terms ask anyone under 18 to have a parent or guardian's permission.

This is a statement by the account holder, not a check of their age. If anyone reports that
a child under 13 made an account, delete it (below).

## Lineage names

The name is the only thing a player writes that others see. The rules are in
`packages/config/src/lineage-name.ts`, used by the naming page and by the API.

- **Reserved names** (staff, the game itself) come from the ruleset: `lineage.blockedNames`.
- **Offensive names** are refused by a built-in list, `lineage-name-words.ts`. Strong words
  are caught anywhere in the name, with spaces and hyphens removed, digits read as letters
  ("sh1t") and held-down letters read as one ("shiiit"). Shorter words that also sit inside
  innocent names are caught only as whole words, so "Cassidy", "Therapist" and "Essex" pass.
- The naming page tells players not to use a real name.

The filter is a first line. It will miss things, and a few innocent names (a town like
Scunthorpe) are refused. Names made before the filter are not rechecked. A name cannot be
changed, so the remedy for a bad one is to delete the account.

## Deleting an account

**By the player.** On their profile (the You window), "Delete my account": they type
`delete my account` and confirm. The same control is on the naming page, for someone who
signed in and went no further.

**By you, for someone else** (a parent's request, a bad name). There is no admin screen
yet. Open the `civ-staging-api` Shell in Render and run:

```
node packages/db/dist/delete-account.js someone@example.com
```

It prints `"status":"deleted"`, or `"not_found"` if no live account has that address. It
does exactly what the player's own button does. To find the address behind a bad lineage
name:

```
psql "$DATABASE_URL" -c "select u.email from users u join lineages l on l.user_id = u.id where lower(l.name) = lower('<the name>')"
```

**What `DELETE /api/me` does** (`deleteAccount` in `packages/db/src/account.ts`), in one
transaction:

| Erased at once                                    | Kept, with no way back to the person                           |
| ------------------------------------------------- | -------------------------------------------------------------- |
| Email address and Google link                     | The account row, emptied and marked deleted                    |
| Every session (signed out everywhere)             | The lineage's past lives and moves, so the world's history and |
| Emailed sign-in links and codes, daily-email rows | counts still add up                                            |
| The lineage name, replaced by `Departed #<id>`    | The lineage's record numbers, on a lineage no one can see      |

The living character leaves the world at once (cause `departed`, as when a computer-run
lineage makes room), the player leaves the queue, and the lineage is retired: never listed,
searched, shown on a card or emailed. The same email address can sign up again; it gets a
new account and a new lineage, and the old name is free.

Backups keep deleted data until they age out. If point-in-time recovery is on, that is the
length of its window.

## Rolling back

`0015_accounts.down.sql` restores the rule that only computer-run lineages can be retired.
To do that it un-retires any deleted player's lineage, which makes `Departed #<id>` visible
again in lists. Their email addresses stay erased.
