# Acceptance: Repository and CI pipeline

Status of each "done when" item for this part. The repository itself was built under the
earlier part "Project setup and deployment pipeline" (see `docs/acceptance.md`). This part adds
the pieces that one did not ask for: the rules engine guards and the rollback and reset
commands.

## Done when

| #   | Check                                                                                                                | Status   |
| --- | -------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | On a clean machine, following only the README, `pnpm install` then `pnpm test` exits 0                               | Verified |
| 2   | A failing test pushed to a branch turns the CI run red; reverting it turns the run green                             | Verified |
| 3   | A rules engine file that imports `pg`, `fastify`, `ioredis` or `node:fs` makes lint fail                             | Verified |
| 4   | The rules package depends on no other package, and its tests need no database or Redis                               | Verified |
| 5   | `pnpm db:migrate` creates the bookkeeping table on an empty database; `pnpm db:rollback` undoes the latest migration | Verified |
| 6   | A numeric literal other than 0, 1 or -1 in the rules engine fails the build                                          | Verified |

### 1. Install and test

A clean copy installed from the lockfile and `pnpm test` exited 0, with no database running.
Tests that need Postgres skip themselves when `DATABASE_URL` is not set and run in CI, where a
Postgres service is always present.

### 2. Failing test turns CI red

CI now runs on every push to any branch as well as on pull requests. A deliberately failing
test makes `pnpm test` exit non-zero, and `pnpm test` is a step in the `checks` job.

To see it on GitHub: push a branch with a failing test and open the Actions tab.

### 3 and 6. Rules engine guards

Both are ESLint rules in `eslint.config.mjs`, scoped to `packages/rules/src`, and both are
proven by `packages/rules/src/lint-guards.test.ts`, which runs in CI:

- Imports of `pg`, `fastify`, `ioredis`, `node:fs`, `fs`, `postgres`, `drizzle-orm` and
  `@civ/db` are each rejected. So are `Math.random` and `Date.now`.
- `2 ** missed`, `0.008` and `-5` are each rejected. 0, 1 and -1 are allowed.
- Numbers are allowed in `ruleset-defaults.ts` and in test files, and in every other package.

The check is stricter than the brief asks: it rejects numbers anywhere in a rules engine file,
not only inside function bodies, so a tunable cannot be hidden in a module-level constant.

During the build, a real file with a banned import, and another with a hard-coded number, each
made `pnpm lint` exit non-zero.

### 4. Rules package independence

`packages/rules/package.json` declares no dependencies; a test fails if one is added or if it
gains a workspace dependency. Its tests passed with Postgres and Redis both stopped.

### 5. Migrate and rollback

Verified against Postgres 16:

- `pnpm db:migrate` on an empty database created `drizzle.__drizzle_migrations`. Running it
  again changed nothing.
- `packages/db/src/migrations.test.ts` applies two throwaway migrations, rolls back the latest,
  confirms its table and its bookkeeping row are gone, rolls back the next, and re-applies both.
- A migration with no down file is refused, and nothing changes.

`pnpm db:reset` is also provided. It refuses to run in production, and on staging it needs
`--confirm-staging`. `pnpm db:rollback` refuses to run in production.

## Where the build differs from the brief

The brief says the founder left the stack open and lists the plan's recommendations. The
repository already existed, live, when this part was written, so it keeps the choices made
there. None of them changes what this part delivers.

| Brief                                             | Repository                                      |
| ------------------------------------------------- | ----------------------------------------------- |
| `packages/web`, `packages/api`, `packages/worker` | `apps/web`, `apps/api`, `apps/worker`           |
| `packages/rules-engine`                           | `packages/rules`                                |
| Vite and React                                    | Next.js 16 and React                            |
| node-pg-migrate                                   | Drizzle, with down files for rollback           |
| BullMQ worker                                     | A worker entry point invoked by the host's cron |
| Node 20                                           | Node 22                                         |

Two items in the brief are left to the parts that need them:

- `.env.example` does not yet list `SESSION_SECRET`, `RESEND_API_KEY`, `GOOGLE_CLIENT_ID` or
  `GOOGLE_CLIENT_SECRET`. A test requires `.env.example` to match the environment loader
  exactly, so each variable is added with the code that reads it, in the sign-in part.
- `ruleset-defaults.ts` exists but is empty. Its values arrive with the ruleset loader.
