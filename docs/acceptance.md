# Acceptance: Project setup and deployment pipeline

Status of each deliverable and "done when" item for this part, and how to check it.

"Verified" means it was run and observed during the build. "Needs your accounts" means the
code and configuration are in the repository, but the check can only be completed once the
GitHub repository and the Render and Upstash accounts exist (README, "First-time setup").

## Deliverables

| Deliverable                                                               | Status                                         |
| ------------------------------------------------------------------------- | ---------------------------------------------- |
| pnpm monorepo with `apps/web`, `apps/api`, `apps/worker`, `packages/*`    | Done                                           |
| GitHub Actions: lint, typecheck, test on every PR; deploy main to staging | Done. First run needs the GitHub repository.   |
| Two live environments, each with its own Postgres, Redis and secrets      | Defined in `render.yaml`. Needs your accounts. |
| Scheduled job at 00:00 UTC with a staging override interval               | Done in `render.yaml` and `packages/config`.   |
| README: local setup, environment variables, deploy and rollback           | Done                                           |

## Done when

| #   | Check                                                                                                | Status              |
| --- | ---------------------------------------------------------------------------------------------------- | ------------------- |
| 1   | `pnpm install && pnpm dev` on a clean machine starts everything; home page loads at `localhost:3000` | Verified, one gap   |
| 2   | A PR with a TypeScript error or failing test shows a failed check and cannot be merged               | Needs your accounts |
| 3   | Merging to main deploys staging; `GET /health` returns 200 with the commit hash and a database flag  | Needs your accounts |
| 4   | Production cron is `0 0 * * *` UTC, visible in `render.yaml`                                         | Verified            |
| 5   | `STAGING_YEAR_INTERVAL_MINUTES=10` runs the staging worker every 10 minutes; production ignores it   | Verified            |
| 6   | No secret in the repository; `.env.example` lists every variable; a secret scan passes in CI         | Verified, one gap   |

### 1. Local start

Verified: a clean copy installed from the lockfile; web returned 200 at `localhost:3000` and
showed the API and database as ok; `GET localhost:4000/health` returned
`{"status":"ok","commit":"...","database":{"ok":true}}`; the worker logged one line and exited 0.

Gap: the build environment had no Docker daemon, so `docker compose up` itself was not run.
The Compose file was validated with `docker compose config`, and the apps were run against
Postgres 16 and Redis 7 started directly, on the same ports and credentials.

To check: `pnpm install && pnpm dev`, then open http://localhost:3000.

### 2. Failing checks block merging

Verified locally: introducing a type error makes `pnpm typecheck` exit non-zero, and a failing
test makes `pnpm test` exit non-zero. Both commands are steps in the `checks` job.

Needs your accounts: the workflow has to run on GitHub, and "cannot be merged" requires a
branch ruleset on `main` that requires the `checks` and `secret-scan` status checks.

To check: open a pull request containing a type error and confirm the merge button is blocked.

### 3. Staging deploy and health

Verified locally: `/health` returns 200 with the commit and `database.ok: true`, and 503 with
`database.ok: false` when the database is unreachable. `scripts/smoke-test.sh` passes against
a matching commit, times out against a wrong one, and `scripts/deploy.sh` fails on a non-2xx
response from a hook.

Needs your accounts: Render services, deploy hook secrets and the `STAGING_API_URL` variable.

To check: merge a pull request and watch the `deploy-staging` job finish green.

### 4. Production schedule

`render.yaml`, service `civ-production-worker`: `schedule: "0 0 * * *"`. Render cron schedules
are in UTC. A unit test fails if this value and `RESOLVE_CRON_UTC` ever differ.

### 5. Staging interval

Verified with unit tests and with the built worker:

- `APP_ENV=staging`, interval 10: runs at minutes 0, 10, 20, 30, 40 and 50, skips the rest.
- `APP_ENV=production` with the variable set: the loader returns no interval and the worker
  behaves exactly as without it.

To check on Render: set `STAGING_YEAR_INTERVAL_MINUTES=10` on `civ-staging-worker` and read the
run logs. Six runs an hour log `worker.run`; the others log `worker.skipped`.

### 6. Secrets

Verified: only `.env.example` is tracked; a test fails if it lists a variable the loader does
not know, misses one, or contains a value other than the public local defaults. `.env` files
are ignored by git.

Gap: gitleaks could not be downloaded in the build environment, so the CI scan step has not
been executed. A different scanner (detect-secrets) was run instead. It flagged only the local
Docker Compose database password (`civ`), which is a public development default and not a
secret. If gitleaks reports the same lines on its first CI run, allowlist those values.

## Choices made where the brief left one open

- **Host: Render.** The brief allowed Render or Fly.io. A Render Blueprint describes both
  environments, the databases and the cron job in one reviewed file.
- **Next.js 16**, the current stable release, instead of 14.
- **Staging cron fires every minute** and the worker picks the minutes that count, because a
  Render cron schedule is fixed in the Blueprint while the interval must be a setting.
- **Deploys are triggered by CI, not by push.** Staging deploys only after checks pass.
- **`/health` returns 503 when the database is down**, so a broken deploy fails its smoke test.
