# Contributing

How the repository is organised and the rules every change follows. `pnpm lint`, `pnpm test`
and CI enforce most of them.

## Package responsibilities

| Package           | Owns                                                   | Must not                                           |
| ----------------- | ------------------------------------------------------ | -------------------------------------------------- |
| `packages/rules`  | Every game formula, as pure functions                  | Import anything with side effects, or hold numbers |
| `packages/config` | Environment loading, the deadline, the worker schedule | Hold game rules                                    |
| `packages/db`     | The connection helper, table definitions, migrations   | Hold game rules or HTTP code                       |
| `apps/api`        | HTTP endpoints, validation, sessions                   | Compute game outcomes itself; it calls `rules`     |
| `apps/worker`     | The scheduled year resolution                          | Compute game outcomes itself; it calls `rules`     |
| `apps/web`        | Screens                                                | Talk to the database; it calls the API             |

Dependencies point one way: apps depend on packages, and `packages/rules` depends on nothing.

## The rules engine stays pure

`packages/rules` may not import a database, network, filesystem or workspace package, read the
clock, or call `Math.random`. Randomness comes from the seeded generator passed in, and the
time comes in as an argument. A year resolved twice from the same seed must give the same
result.

Test files in the package are exempt, so a test may read a fixture from disk.

## Tunable numbers come only from the ruleset

Every number in the game design is a playtest starting value. A formula reads its numbers from
the active ruleset version, which is passed in as an argument. It never writes one down.

- Only 0, 1 and -1 may appear in rules engine code.
- Starting values go in `packages/rules/src/ruleset-defaults.ts`. Add the parameter to the
  schema in `packages/rules/src/ruleset/schema.ts` and document it in `docs/ruleset.md` in the
  same change.
- `packages/rules/src/rng.ts` is also exempt, for the fixed constants of its algorithms. No
  game value belongs there.
- To change a number in a running world, activate a new ruleset version. Do not edit code.

If lint reports a numeric literal, add a named value to the ruleset and read it from there.

Existing databases pick up a new parameter on the next deploy: the seed step publishes a new
ruleset version that adds it at its default and keeps every value already stored.

## Migrations

- **One owner per table.** The part that introduces a table owns its migrations. Another part
  that needs a new column on that table adds its own migration; it never edits an existing one.
- **Never edit a migration that has run on staging.** Add a new one.
- **Name each migration for its owner and purpose.** Generate it with
  `pnpm --filter @civ/db generate --name=<part>-<what>`, for example
  `--name=core-schema-characters`. Drizzle adds the numeric prefix that fixes the order.
- **Write the down file.** Beside every `<name>.sql`, add `<name>.down.sql` with the SQL that
  undoes it. `pnpm db:rollback` refuses to run without it.
- **Production is forward-only.** `db:rollback` and `db:reset` refuse to run there.

CI applies all migrations twice against a real Postgres on every push, so a migration that
cannot be re-run safely fails the build.

## Making a change

1. Create a branch and push it. CI runs on every push.
2. Open a pull request. `checks` and `secret-scan` must pass before it can be merged.
3. Merge. Staging deploys automatically and a smoke test confirms the new version is live.

Before pushing, run `pnpm lint && pnpm typecheck && pnpm test`.

## Secrets

Never commit a secret. Real values live in the Render dashboard and in GitHub Actions secrets.
When a part needs a new environment variable, add it to the loader in
`packages/config/src/env.ts` and to `.env.example` in the same change; a test fails if the two
lists differ.
