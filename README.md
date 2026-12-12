# Civilizations

A persistent, massively multiplayer turn-based game in which every player is one member of a
single shared civilization. One calendar day is one game year, and the year resolves at
00:00 UTC.

This repository is the foundation every other part builds on: the monorepo, CI, hosting
configuration and the scheduled worker trigger. It contains no game logic yet.

- Staging web app: https://civilizations.quest
- Staging API health: https://civ-staging-api.onrender.com/health
- Operations (secrets, monitoring, rollback, rerunning a failed year): `docs/runbook.md`

## Layout

| Path              | What it is                                                                   |
| ----------------- | ---------------------------------------------------------------------------- |
| `apps/web`        | Next.js 16 app (App Router, Tailwind 4). Home page shows system status.      |
| `apps/api`        | Fastify API. `GET /health` reports the commit, database and ruleset version. |
| `apps/worker`     | Entry point the host cron invokes. Decides if a run is due, logs, exits.     |
| `packages/config` | Validated env loader, the deadline constant, the worker run schedule.        |
| `packages/db`     | Tables, typed queries, migrations and the seed. See `docs/schema.md`.        |
| `packages/rules`  | Rules engine. A pure library, kept that way by lint guards.                  |
| `render.yaml`     | Render Blueprint. Staging is live; production is defined, switched off.      |
| `scripts/`        | Deploy trigger and smoke test used by CI.                                    |

Workspace packages are consumed as TypeScript source. The API, worker and migration runner
are bundled with tsup for production; Next compiles what the web app imports.

## Local setup

Requirements: Node 22 (see `.nvmrc`), pnpm 10 (`corepack enable` picks the pinned version),
and Docker.

```sh
pnpm install
pnpm dev
```

`pnpm dev` starts Postgres 16 and Redis 7 with Docker Compose, waits until both are healthy,
then starts the three apps:

- Web: http://localhost:3000
- API: http://localhost:4000/health
- Worker: resolves the current year, logs what it did and exits. Run it again with `pnpm worker:run`.

No `.env` file is needed locally. In development the env loader falls back to the Docker
Compose services. To override a value, copy `.env.example` to `.env`.

If Postgres and Redis already run on your machine, skip Docker with `pnpm dev:apps`.

## Commands

| Command                | What it does                                                      |
| ---------------------- | ----------------------------------------------------------------- |
| `pnpm dev`             | Start local services and all apps.                                |
| `pnpm lint`            | ESLint and a Prettier check.                                      |
| `pnpm format`          | Rewrite files with Prettier.                                      |
| `pnpm typecheck`       | `tsc --noEmit` in every package.                                  |
| `pnpm test`            | Vitest in every package.                                          |
| `pnpm build`           | Production builds of every app and the migration runner.          |
| `pnpm db:migrate`      | Apply database migrations to the database in `DATABASE_URL`.      |
| `pnpm db:seed`         | Create the first world if the database has none. Safe to repeat.  |
| `pnpm db:rollback`     | Undo the latest migration. Local and staging only.                |
| `pnpm db:reset`        | Drop everything and re-apply all migrations. Never in production. |
| `pnpm ruleset:show`    | Print or save the active ruleset. See `docs/ruleset.md`.          |
| `pnpm ruleset:publish` | Validate a ruleset file and publish it as the next version.       |
| `pnpm worker:run`      | Invoke the worker once, regardless of the clock (manual trigger). |

## Environment variables

`.env.example` lists every variable a developer may set, and a test fails if the list drifts
from the loader in `packages/config/src/env.ts`. The loader validates everything at start-up
and reports every problem at once, by variable name, never by value.

| Variable                                   | Used by     | Notes                                                                |
| ------------------------------------------ | ----------- | -------------------------------------------------------------------- |
| `APP_ENV`                                  | all         | `development`, `test`, `staging` or `production`.                    |
| `DATABASE_URL`                             | api, worker | Required in staging and production.                                  |
| `REDIS_URL`                                | api, worker | Required in staging and production (Upstash).                        |
| `APP_URL`                                  | api         | Public address of the web app. Sign-in links are built from it.      |
| `RESEND_API_KEY`, `EMAIL_FROM`             | api         | Optional. Together they switch email sign-in on. See `docs/auth.md`. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | api         | Optional. Together they switch Google sign-in on.                    |
| `API_PORT`                                 | api         | Local port, default 4000. On Render the platform's `PORT` is used.   |
| `API_URL`                                  | web         | Base URL of the API. On Render it is derived from the API service.   |
| `GIT_COMMIT`                               | all         | Reported by `/health`. On Render, `RENDER_GIT_COMMIT` is used.       |
| `STAGING_YEAR_INTERVAL_MINUTES`            | worker      | Staging only. Ignored everywhere else, including production.         |
| `SENTRY_DSN`                               | all         | Optional. Sends errors to Sentry. See `docs/runbook.md`.             |
| `SENTRY_TEST`                              | worker      | `1` sends one test error per run. Remove after checking.             |
| `OPS_TOKEN`                                | api, web    | Unlocks the deliberate test errors. Unset, they do not exist.        |
| `TICK_HEARTBEAT_URL`                       | worker      | Optional. Better Stack heartbeat, pinged after each resolved year.   |

Secrets live in the Render dashboard and in GitHub Actions secrets. None are committed, and
CI scans the full git history with gitleaks on every pull request.

## The deadline and the worker

The deadline is defined once, in `packages/config/src/deadline.ts`, in UTC. No app computes it
from local time. A year closes at the first 00:00 UTC after it began, and the worker resolves
it once that moment has passed. `docs/acceptance-daily-resolution.md` describes the resolver.

- **Production.** Render invokes the worker every five minutes (`*/5 * * * *`; Render cron
  schedules are always UTC). Most invocations find nothing due and exit. The one at 00:00
  resolves the year. If the worker was down at 00:00, the first invocation after it comes back
  resolves the missed year, once. This applies once the production environment is switched on.
- **Staging.** Render invokes the worker every minute, with the same rule. Set
  `STAGING_YEAR_INTERVAL_MINUTES=10` on both `civ-staging-worker` and `civ-staging-api` and a
  year closes on every tenth minute of the UTC clock instead of at midnight.
- **Manual trigger.** Locally, `pnpm worker:run` resolves the current year on the spot. On
  Render, a triggered run follows the same rule as a scheduled one: it resolves a year only if
  its deadline has passed.

## Continuous integration

`.github/workflows/ci.yml` runs on every push to any branch and on every pull request:

- `checks`: install, lint, typecheck, test, build, then apply migrations twice against a real
  Postgres to prove they are repeatable.
- `secret-scan`: gitleaks over the full history.
- `deploy-staging`: on `main` only, after both jobs pass. Triggers the staging API and web
  deploys through their deploy hooks, then waits until `/health` returns 200 with the new
  commit hash and a healthy database. If no deploy was triggered, the wait is skipped.

`main` is protected by a branch ruleset: every change goes through a pull request, and the
`checks` and `secret-scan` status checks must pass before it can be merged.

## How a change reaches staging

1. Open a pull request. `checks` and `secret-scan` run; a failure blocks the merge.
2. Merge. The same two jobs run again on `main`.
3. `deploy-staging` calls the deploy hooks for `civ-staging-api` and `civ-staging-web`. The API
   runs the migrations and then the seed as a pre-deploy step; if either fails, the release
   fails and the previous version keeps running.
4. Render deploys `civ-staging-worker` by itself once the commit's checks have passed. Render
   cron jobs have no deploy hook, so the worker uses `autoDeployTrigger: checksPass`.
5. The smoke test passes when `/health` reports the merged commit.

## Hosting setup

Staging is already set up as described here. Repeat the steps for production when it is
switched on.

1. **Upstash.** One Redis database per environment. Use the `rediss://` connection URL from
   the database's Connect section, TCP tab.
2. **Render.** Create a Blueprint from this repository. Render reads `render.yaml` and creates
   the project, the environment, its Postgres, the API, the web app and the worker. Paste the
   Upstash URL into `REDIS_URL` for the API and for the worker.
3. **Deploy hooks.** Copy the deploy hook URL from the Settings page of the API service and
   of the web service. Add both, one per line with the API first, as a GitHub Actions
   **repository secret**. There is no hook for the worker.
   - Staging: `RENDER_STAGING_DEPLOY_HOOKS`
   - Production: `RENDER_PRODUCTION_DEPLOY_HOOKS`
4. **API and web URLs.** Add the public URL of the API service, and the public address of
   the web app, as GitHub Actions **repository variables**.
   - Staging: `STAGING_API_URL`, `STAGING_WEB_URL`
   - Production: `PRODUCTION_API_URL`, `PRODUCTION_WEB_URL`

If the deploy hooks secret is missing, the deploy job passes with a warning and skips the
smoke test. GitHub reads secrets when a job starts, so a run that began before a secret was
saved must be re-run.

### Switching on production

Production is defined in `render.yaml` but commented out to keep costs down. The full
checklist is in `docs/runbook.md`, "Switching production on".

1. Remove the leading `# ` from every line of the production block in `render.yaml` and merge.
2. Create the `civ-production` Upstash database and enter its URL in Render when the Blueprint
   syncs.
3. Add `RENDER_PRODUCTION_DEPLOY_HOOKS` and `PRODUCTION_API_URL` as described above.

Production is then deployed by hand: in GitHub, open Actions, choose "Deploy production", run
it on `main` and type `production` to confirm.

The Blueprint sets no instance plans, so Render applies its defaults, including a 15 GB
database disk. Before real players arrive, check that the production Postgres plan includes
the backup retention you want.

## Rollback

See `docs/runbook.md` for rollback, failed migrations and rerunning a failed year. In short:
in the Render dashboard, open the affected service, find the last good deploy in its deploy
history and roll back to it. Roll back the API, web app and worker together so they stay on the
same commit. A rollback does not undo database migrations. In production, migrations are
forward-only: fix a bad migration with a new one.

On a local or staging database, `pnpm db:rollback` undoes the latest migration, provided its
author wrote a `<name>.down.sql` file beside it. `pnpm db:reset` drops everything and
re-applies all migrations; on staging it needs `--confirm-staging`, and it refuses to run in
production.

## Rules for the rules engine

`packages/rules` holds every game formula as pure functions. Two rules keep it that way, and
`pnpm lint` enforces both:

- **No side effects.** It may not import a database, network, filesystem or workspace package,
  read the clock, or use `Math.random`. Everything it needs is passed in as arguments. This is
  what lets the balance simulator and the replay tests run it without a server.
- **No hard-coded numbers.** Every tunable number comes from the active ruleset version, which
  is passed in. Only 0, 1 and -1 may be written in a formula. Starting values live in one
  file, `packages/rules/src/ruleset-defaults.ts`. Every number in the game design is a playtest
  starting value, so none may be buried in code where it cannot be retuned.
- **Seeded randomness only.** Every roll comes from `rngFor(worldSeed, year, stepName)`, so a
  resolved year can be replayed exactly.

`docs/ruleset.md` lists every parameter with its unit and explains how to change one.

See CONTRIBUTING.md for package responsibilities and the migration rules.

## Conventions

- All timestamps are UTC. Game years are integers and are never derived from dates.
- Node and pnpm versions are pinned in `.nvmrc` and `package.json`, and CI uses the same ones.
- Staging and production share nothing: separate databases, Redis instances and credentials.
- CI runs shell scripts through `bash`, so they work whether or not the executable flag was
  recorded when they were committed.

## The world view

`/world` shows the world in 3D and `/world/2d` as lists. How it works, what it reads and what
it is still waiting on: [docs/world-view.md](docs/world-view.md). Its art kit is built by
`pnpm --filter @civ/web assets`; see
[apps/web/public/assets/world/ASSET-GUIDE.md](apps/web/public/assets/world/ASSET-GUIDE.md).
Speed and how to measure it: [docs/performance.md](docs/performance.md).
