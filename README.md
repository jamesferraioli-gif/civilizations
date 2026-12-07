# Civilizations

A persistent, massively multiplayer turn-based game in which every player is one member of a
single shared civilization. One calendar day is one game year, and the year resolves at
00:00 UTC.

This repository is the foundation every other part builds on: the monorepo, CI, hosting
configuration and the scheduled worker trigger. It contains no game logic yet.

## Layout

| Path              | What it is                                                               |
| ----------------- | ------------------------------------------------------------------------ |
| `apps/web`        | Next.js 16 app (App Router, Tailwind 4). Home page shows system status.  |
| `apps/api`        | Fastify API. `GET /health` reports the commit and database connectivity. |
| `apps/worker`     | Entry point the host cron invokes. Decides if a run is due, logs, exits. |
| `packages/config` | Validated env loader, the deadline constant, the worker run schedule.    |
| `packages/db`     | Drizzle config, connection helper, migration runner.                     |
| `packages/rules`  | Rules engine. Empty typed package for now.                               |
| `render.yaml`     | Render Blueprint for the staging and production environments.            |
| `scripts/`        | Deploy trigger and smoke test used by CI.                                |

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
- Worker: runs once, logs one JSON line and exits. Run it again with `pnpm worker:run`.

No `.env` file is needed locally. In development the env loader falls back to the Docker
Compose services. To override a value, copy `.env.example` to `.env`.

If Postgres and Redis already run on your machine, skip Docker with `pnpm dev:apps`.

## Commands

| Command           | What it does                                                      |
| ----------------- | ----------------------------------------------------------------- |
| `pnpm dev`        | Start local services and all apps.                                |
| `pnpm lint`       | ESLint and a Prettier check.                                      |
| `pnpm format`     | Rewrite files with Prettier.                                      |
| `pnpm typecheck`  | `tsc --noEmit` in every package.                                  |
| `pnpm test`       | Vitest in every package.                                          |
| `pnpm build`      | Production builds of every app and the migration runner.          |
| `pnpm db:migrate` | Apply database migrations to the database in `DATABASE_URL`.      |
| `pnpm worker:run` | Invoke the worker once, regardless of the clock (manual trigger). |

## Environment variables

`.env.example` lists every variable a developer may set, and a test fails if the list drifts
from the loader in `packages/config/src/env.ts`. The loader validates everything at start-up
and reports every problem at once, by variable name, never by value.

| Variable                        | Used by     | Notes                                                              |
| ------------------------------- | ----------- | ------------------------------------------------------------------ |
| `APP_ENV`                       | all         | `development`, `test`, `staging` or `production`.                  |
| `DATABASE_URL`                  | api, worker | Required in staging and production.                                |
| `REDIS_URL`                     | api, worker | Required in staging and production (Upstash).                      |
| `API_PORT`                      | api         | Local port, default 4000. On Render the platform's `PORT` is used. |
| `API_URL`                       | web         | Base URL of the API. On Render it is derived from the API service. |
| `GIT_COMMIT`                    | all         | Reported by `/health`. On Render, `RENDER_GIT_COMMIT` is used.     |
| `STAGING_YEAR_INTERVAL_MINUTES` | worker      | Staging only. Ignored everywhere else, including production.       |

Secrets live in the Render dashboard and in GitHub Actions secrets. None are committed, and
CI scans the full git history with gitleaks on every pull request.

## The deadline and the worker

The deadline is defined once, in `packages/config/src/deadline.ts`, in UTC. No app computes it
from local time. A test checks that the production cron schedule in `render.yaml` matches it.

- **Production.** Render invokes the worker at 00:00 UTC (`0 0 * * *`; Render cron schedules
  are always UTC). Every invocation runs, so a start that is a few seconds late still runs.
- **Staging.** Render invokes the worker every minute and the worker decides which minutes
  count. By default that is only 00:00 UTC. Set `STAGING_YEAR_INTERVAL_MINUTES=10` on the
  `civ-staging-worker` service and it runs on every tenth minute of the UTC clock.
- **Manual trigger.** Locally: `pnpm worker:run`. On Render: open the worker's Runs page and
  choose Trigger Run. Production always runs when triggered. On staging a manual trigger
  outside the interval is skipped; set the interval to `1` to make every trigger count.

The worker runs as its own cron service, never inside the web or API process, so a deploy or
restart of those services cannot interrupt it.

## Continuous integration

`.github/workflows/ci.yml` runs on every pull request and on every push to `main`:

- `checks`: install, lint, typecheck, test, build, then apply migrations twice against a real
  Postgres to prove they are repeatable.
- `secret-scan`: gitleaks over the full history.
- `deploy-staging`: on `main` only, after both jobs pass. Triggers the staging deploys and
  waits until `/health` returns 200 with the new commit hash and a healthy database.

To make a failing check block merging, add a branch ruleset for `main` in the GitHub repository
settings that requires a pull request and requires the status checks `checks` and
`secret-scan`.

## First-time setup

These steps need your own accounts and are done once.

1. **GitHub.** Push this repository and add the branch ruleset described above.
2. **Upstash.** Create two Redis databases, one for staging and one for production. Keep each
   `rediss://` URL for step 3.
3. **Render.** Create a new Blueprint from the repository. Render reads `render.yaml` and
   creates the `civilizations` project with a `staging` and a `production` environment, each
   with its own Postgres, API, web app and worker. When prompted, paste the matching Upstash
   URL for each `REDIS_URL`.
4. **Deploy hooks.** For each of the six services, copy its deploy hook URL from the service's
   Settings page. In GitHub, add two Actions secrets, each holding three URLs, one per line,
   with the API first:
   - `RENDER_STAGING_DEPLOY_HOOKS`
   - `RENDER_PRODUCTION_DEPLOY_HOOKS`
5. **API URLs.** In GitHub, add two Actions variables with the public URL of each API service:
   - `STAGING_API_URL`
   - `PRODUCTION_API_URL`

Until steps 4 and 5 are done, the staging deploy job passes with a warning and deploys nothing.

The Blueprint sets no instance plans, so Render applies its defaults. Before real players
arrive, check that the production Postgres plan includes the backup retention you want.

## Deploy and rollback

**Staging** deploys automatically when a commit on `main` passes CI.

**Production** is deployed by hand: in GitHub, open Actions, choose "Deploy production", run
it on `main` and type `production` to confirm. It triggers the three production deploys and
smoke-tests `/health`.

In both environments the API service runs `node packages/db/dist/migrate.js` as a pre-deploy
step. If a migration fails, the release fails and the previous version keeps running.

**Rollback.** In the Render dashboard, open the affected service, find the last good deploy in
its deploy history and roll back to it. Roll back the API, web app and worker together so they
stay on the same commit. A rollback does not undo database migrations: migrations are
forward-only, so fix a bad migration with a new one.

## Conventions

- All timestamps are UTC. Game years are integers and are never derived from dates.
- Node and pnpm versions are pinned in `.nvmrc` and `package.json`, and CI uses the same ones.
- Staging and production share nothing: separate databases, Redis instances and credentials.
