# Acceptance: Project setup and deployment pipeline

Status of each deliverable and "done when" item for this part, as of 7 December 2026.

- Repository: https://github.com/jamesferraioli-gif/civilizations
- Staging web app: https://civ-staging-web.onrender.com
- Staging API health: https://civ-staging-api.onrender.com/health

## Summary

Complete for staging. Two things are outstanding:

1. **Production is not live.** It is fully defined in `render.yaml` but switched off, by the
   owner's decision, to avoid paying for a second environment before there are players.
   README.md, "Switching on production", lists the three steps to turn it on.
2. **Three checks have not been exercised on a live system.** They are listed under "Not yet
   exercised" below. Each is covered by automated tests or by configuration.

## Deliverables

| Deliverable                                                               | Status                                      |
| ------------------------------------------------------------------------- | ------------------------------------------- |
| pnpm monorepo with `apps/web`, `apps/api`, `apps/worker`, `packages/*`    | Done                                        |
| GitHub Actions: lint, typecheck, test on every PR; deploy main to staging | Done, running on GitHub                     |
| Two live environments, each with its own Postgres, Redis and secrets      | Staging live. Production defined, not live. |
| Scheduled job at 00:00 UTC with a staging override interval               | Done. Staging job is running on Render.     |
| README: local setup, environment variables, deploy and rollback           | Done                                        |

## Done when

| #   | Check                                                                                                | Status                      |
| --- | ---------------------------------------------------------------------------------------------------- | --------------------------- |
| 1   | `pnpm install && pnpm dev` on a clean machine starts everything; home page loads at `localhost:3000` | Verified, one gap           |
| 2   | A PR with a TypeScript error or failing test shows a failed check and cannot be merged               | Done                        |
| 3   | Merging to main deploys staging; `GET /health` returns 200 with the commit hash and a database flag  | Done                        |
| 4   | Production cron is `0 0 * * *` UTC, visible in `render.yaml`                                         | In the file, not yet active |
| 5   | `STAGING_YEAR_INTERVAL_MINUTES=10` runs the staging worker every 10 minutes; production ignores it   | Done in code and tests      |
| 6   | No secret in the repository; `.env.example` lists every variable; a secret scan passes in CI         | Done                        |

### 1. Local start

Verified during the build: a clean copy installed from the lockfile; the web app returned 200
at `localhost:3000` and showed the API and database as ok; `GET localhost:4000/health`
returned `{"status":"ok","commit":"...","database":{"ok":true}}`; the worker logged one line
and exited 0.

Gap: the build environment had no Docker daemon, so `docker compose up` itself was not run.
The Compose file was validated with `docker compose config`, and the apps were run against
Postgres 16 and Redis 7 started directly, on the same ports and credentials.

### 2. Failing checks block merging

A branch ruleset on `main` requires a pull request and requires the `checks` and `secret-scan`
status checks. Pull requests #1 and #2 were merged through it after both checks passed.

During the build, an injected type error made `pnpm typecheck` exit non-zero and an injected
failing test made `pnpm test` exit non-zero. Both commands are steps in the `checks` job.

### 3. Staging deploy and health

Proven by the CI run for commit `4db1251` (the merge of pull request #2):

- `checks` and `secret-scan` passed.
- `deploy-staging` called two deploy hooks, both accepted with HTTP 200.
- The smoke test passed after 2 minutes 17 seconds, once `/health` reported commit `4db1251`
  with `database.ok: true`.
- Render shows `civ-staging-worker` deployed the same commit by Auto-Deploy after the checks
  passed.

### 4. Production schedule

`render.yaml`, service `civ-production-worker`. Render cron schedules are in UTC. This was
`schedule: "0 0 * * *"` when this part was built. The daily resolution part changed it to
`*/5 * * * *` so a missed midnight is caught up; the worker still resolves a year only once
the 00:00 UTC deadline has passed. A unit test fails if the schedule and `WORKER_CRON_UTC`
ever differ.

The production block is commented out, so the schedule is visible in the repository but no
production job exists on Render yet.

### 5. Staging interval

Verified with unit tests and with the built worker:

- `APP_ENV=staging`, interval 10: runs at minutes 0, 10, 20, 30, 40 and 50, skips the rest.
- `APP_ENV=production` with the variable set: the loader returns no interval and the worker
  behaves exactly as without it.

On Render, `civ-staging-worker` is invoked every minute and its runs succeed. With no interval
set it does work only in the 00:00 UTC minute.

### 6. Secrets

Only `.env.example` is tracked. A test fails if it lists a variable the loader does not know,
misses one, or contains a value other than the public local defaults. `.env` files are ignored
by git. The gitleaks scan has passed on every CI run, over the full history.

Deploy hook URLs are stored as a GitHub Actions repository secret, and the Redis URL is stored
in Render. Neither appears in the repository.

## Not yet exercised

- `pnpm dev` with Docker on a developer machine (item 1).
- A deliberately broken pull request, to watch the merge button stay blocked (item 2).
- `STAGING_YEAR_INTERVAL_MINUTES=10` set on the live staging worker, to watch six runs an hour
  log `worker.run` (item 5).

## Problems found during setup, and how they were resolved

- **Scripts not executable.** The first CI run failed in `deploy-staging` with exit code 126.
  The repository was committed from Windows, which does not record the executable flag. Fixed
  in commit `c9efbbb` with `git update-index --chmod=+x`.
- **Cron jobs have no deploy hook.** The original plan used a deploy hook for all three
  services. Render cron jobs do not offer one, so the worker now uses
  `autoDeployTrigger: checksPass` and deploys itself once the commit's checks pass.
- **Secret added after a run had started.** One run waited on a deploy that was never
  triggered, because the hooks secret was saved after the job began. Re-running the job fixed
  it. If the API URL variable is set and the hooks secret is not, the smoke test waits until
  its 20-minute timeout; a follow-up is to skip the smoke test when nothing was deployed.

## Choices made where the brief left one open

- **Host: Render.** The brief allowed Render or Fly.io. A Render Blueprint describes the
  environments, the database and the cron job in one reviewed file.
- **Next.js 16**, the current stable release, instead of 14.
- **Staging cron fires every minute** and the worker picks the minutes that count, because a
  Render cron schedule is fixed in the Blueprint while the interval must be a setting.
- **Deploys are triggered by CI, not by a bare push.** Staging deploys only after checks pass.
- **`/health` returns 503 when the database is down**, so a broken deploy fails its smoke test.
