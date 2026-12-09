# Acceptance: Core database schema

Status of each "done when" item for this part. Every item is proven by
`packages/db/src/schema.test.ts`, which rebuilds a real Postgres 16 from nothing and runs in CI
on every push.

## Done when

| #   | Check                                                                                                          | Status   |
| --- | -------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | After `pnpm db:migrate` on an empty database, exactly the nine tables exist                                    | Verified |
| 2   | Two lineages whose names differ only by case fail with a unique violation                                      | Verified |
| 3   | A second action for the same character and year fails; changing the existing row succeeds                      | Verified |
| 4   | A character needs a region, and the region must belong to the character's world                                | Verified |
| 5   | `characters` has `gold` and `missed_turns` defaulting to 0, and no other table holds gold                      | Verified |
| 6   | `pnpm db:seed` leaves one active world in year 1, era 1, with one discovered region; a second run adds nothing | Verified |
| 7   | Only one `ruleset_versions` row can be active, by a partial unique index                                       | Verified |

One caveat on item 1: the brief says "with the column names listed in the blueprint". The
blueprint was not available during the build, so the columns come from this part's own
write-up. `docs/schema.md` lists every column; compare it against the blueprint.

## Beyond the brief

Constraints added because the design states the rule, or because later parts rely on it:

- A lineage has at most one living character at a time.
- Only one world can be active at a time.
- Gold and missed turns cannot be negative.
- A death needs both a year and a cause, and the year cannot be before the birth year.
- `status` on a character is derived by the database and cannot be written.
- Emails are unique ignoring case. An email may be blank only on a deleted account, which is
  what account deletion needs.
- A test fails if any table other than `characters` gains a column with "gold" in its name.

The migration has a down file, and a test rolls it back to an empty database and applies it
again.

## Where the build differs from the brief

| Brief                                            | Repository                                                |
| ------------------------------------------------ | --------------------------------------------------------- |
| Migration files in `packages/api/migrations`     | `packages/db/migrations`                                  |
| node-pg-migrate, five migrations                 | Drizzle, one migration generated from `schema.ts`         |
| Kysely types exported from `packages/api/src/db` | Drizzle's typed query layer and row types, from `@civ/db` |
| `year_results (world_id, year desc)` index       | Served by the unique `(world_id, year)` index             |

Three decisions the brief left open:

- **Lineage record columns.** The brief's list is cut off after "discoveri…". The table has
  `lives`, `longest_life`, `eras_witnessed`, `die_offs_survived`, `goals_completed`,
  `discoveries` and `titles`.
- **Dilemma answers** were stored as `common` or `safe`. The action submission part changed them to `a` or `b`.
- **The seed runs on every deploy**, after the migrations, so staging always has a world. It
  only adds what is missing.

## Effect on staging

When this part is merged, the next deploy creates the nine tables in the staging database and
seeds world 1 with its homeland. Nothing reads them yet.
