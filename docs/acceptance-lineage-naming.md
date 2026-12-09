# Acceptance: Lineage naming flow

Status of each "done when" item for this part. Items 2 to 7 are proven by
`apps/api/src/lineage/lineage.test.ts`, which runs the real API against a real Postgres 16
with several connections, so the simultaneous requests truly overlap. The name rules are
tested in `packages/config/src/lineage-name.test.ts` and the page's error states in
`apps/web/components/lineage-form.test.tsx`. All run in CI on every push. The whole flow was
also run through the built web app and API on a local machine, which is how item 1 and the
page redirects were checked.

## Done when

| #   | Check                                                                                                                                                       | Status   |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | A signed-in user with no lineage who opens `/home` is redirected to `/lineage/new`                                                                          | Verified |
| 2   | A valid unused name returns 201, creates exactly one `lineages` row and one `queue_entries` row for the active world, and the browser goes to `/queue`      | Verified |
| 3   | A name used by another lineage, differing only by case or surrounding spaces, returns 409 "That lineage name is taken" and creates no rows                  | Verified |
| 4   | Names under 3 or over 24 characters, or with characters other than letters, digits, spaces, apostrophes and hyphens, return 400 and the page shows the rule | Verified |
| 5   | A second `POST /api/lineage` from the same user returns 409 and the name is unchanged; no endpoint edits the name                                           | Verified |
| 6   | Two simultaneous requests for the same name from different users give one 201 and one 409, never two rows                                                   | Verified |
| 7   | A signed-out `POST /api/lineage` returns 401                                                                                                                | Verified |

Notes on individual items:

- **1.** Page redirects are not covered by an automated test; they were checked by hand
  against the running app. `/queue` behaves the same way as `/home`.
- **3 and 6.** The unique index on `lower(name)` decides, not a look-up before the insert.
  The index already existed from the core schema, so this part adds no migration. Item 6 is
  run ten times per test run.
- **5.** `PUT`, `PATCH` and `DELETE` on `/api/lineage` return 404. Two simultaneous
  submissions from one user also give one 201 and one 409.

## The name rules

Defined once, in `packages/config/src/lineage-name.ts`, and used by both the page and the API.

1. Spaces at either end are removed and runs of spaces inside become one. A curly apostrophe
   becomes a plain one.
2. 3 to 24 characters, counted after that tidying.
3. Only the letters A to Z in either case, digits, spaces, apostrophes and hyphens. Accented
   and non-Latin letters are refused, so look-alike characters cannot imitate another name.
4. At least one letter.
5. Not on the blocked list in the active ruleset (`lineage.blockedNames`). The whole name or
   any one word of it must not match an entry.

Rule 4 is an addition to the brief: without it `---` and `12345` would be valid names.

## Responses

| Case                       | Status | `code`                                |
| -------------------------- | ------ | ------------------------------------- |
| Created                    | 201    | (returns the name and queue position) |
| Name breaks a rule         | 400    | `INVALID_LINEAGE_NAME`, with `rule`   |
| Name taken                 | 409    | `LINEAGE_NAME_TAKEN`                  |
| User already has a lineage | 409    | `LINEAGE_ALREADY_NAMED`               |
| Signed out                 | 401    | `NOT_SIGNED_IN`                       |
| No active world            | 503    | `NO_ACTIVE_WORLD`                     |

Every error has the same `{ code, message }` shape as the sign-in routes.

## Also covered

- `GET /api/me` now returns `lineage: { name }` or `null`, read from the `lineages` row.
- With no active world, neither row is created.
- The page warns, before submitting, that the name is permanent and public.
- The ruleset gains `lineage.blockedNames`. An existing database picks it up as a new ruleset
  version on deploy, with no existing value changed.

## Differences from the plan

- **Where the rule lives.** `packages/config`, not the rules engine: the web app already
  depends on it, and the rules engine is reserved for game formulas.
- **Queue position.** There is no position column. Order is `joined_at`, then `id`, as the
  schema defines it; the response reports the position worked out from that order.
- **Form library.** One field, so the page uses a plain controlled input and the shared rule
  instead of React Hook Form.
- **`/queue` is a placeholder.** It shows the lineage name. Place in line and projected birth
  year belong to the births and rebirth queue part.
- **Blocked list.** The starting list only holds names that would pass for the game or its
  staff. Offensive words should be added before real players arrive.
- **After signing in.** A returning player with a lineage still lands on `/home`, as the
  sign-in part specifies. Only a player who opens `/lineage/new` again is sent to `/queue`.
