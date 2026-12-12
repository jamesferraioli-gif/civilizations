# Runbook: deployment, monitoring and incidents

How Civilizations is hosted, how to tell when something is wrong, and what to do about it.
Written for one person on call.

## Hosting choice

Everything runs on **Render**, defined in `render.yaml`: per environment, an API (web
service), a web app (web service), a worker (cron job) and a managed Postgres. Redis is
**Upstash**. Errors go to **Sentry**. Alerts come from **Better Stack**.

The part card suggested Fly.io and Cloudflare. Render was kept because staging already runs
there and it already provides what the card asks for:

- separate processes: the worker is a cron job, so stopping the API never stops it;
- a pre-deploy step for migrations, which stops a release when it fails;
- HTTPS certificates for custom domains, with HTTP redirected to HTTPS automatically;
- one-click rollback to any earlier deploy.

## Environments

|             | Staging                         | Production (switched off)          |
| ----------- | ------------------------------- | ---------------------------------- |
| Web         | `civ-staging-web`               | `civ-production-web`               |
| Public URL  | https://civilizations.quest     | (takes civilizations.quest, below) |
| API         | `civ-staging-api`               | `civ-production-api`               |
| Worker      | `civ-staging-worker`, every min | `civ-production-worker`, every 5 m |
| Database    | `civ-staging-db`                | `civ-production-db`                |
| Redis       | Upstash `civ-staging`           | Upstash `civ-production`           |
| Deployed by | merging to `main`               | Actions, "Deploy production"       |

## Secrets

No secret is ever committed. CI runs gitleaks over the full history on every pull request,
and `.env` is ignored by git. Secrets live in two places only:

- **Render**, on each service's Environment page. Every `sync: false` variable in
  `render.yaml` is one of these.
- **GitHub**, under Settings, Secrets and variables, Actions: the deploy hooks.

Never paste a secret into a chat, an issue, a pull request or a commit message. If one is
exposed, replace it at its source (rotate it) and update Render; deleting the message is
not enough.

| Secret                 | Where it is set       | Separate per environment?                          |
| ---------------------- | --------------------- | -------------------------------------------------- |
| `DATABASE_URL`         | Render, automatically | Yes: each environment has its own database.        |
| `REDIS_URL`            | API and worker        | Yes: one Upstash database each.                    |
| `RESEND_API_KEY`       | API                   | Yes: create one Resend key per environment.        |
| Session secret         | (none exists)         | Yes, by design: see below.                         |
| `GOOGLE_CLIENT_SECRET` | API                   | May be shared; add both callback addresses.        |
| `OPS_TOKEN`            | API and web           | Yes: Render generates a different one for each.    |
| `SENTRY_DSN`           | API, web and worker   | One per service; shared by the two environments.   |
| `TICK_HEARTBEAT_URL`   | Worker                | Yes: one heartbeat per environment.                |
| Deploy hooks           | GitHub secrets        | Yes: `RENDER_STAGING_…` and `RENDER_PRODUCTION_…`. |

**Sessions** have no signing secret. A session is a random token in an HttpOnly cookie; the
database stores only its hash. Because each environment has its own database, a staging
session can never sign anyone in to production.

**Sentry** tells staging from production by the `environment` tag on every error, so one
project per service is enough. Filter by environment in Sentry.

## Monitoring

### Error tracking (Sentry)

Three projects, one per service: `civilizations-web`, `civilizations-api` and
`civilizations-worker` (platform: Next.js for web, Node.js for the other two). Each error
carries the release (the git commit being served) and the environment.

- **API:** every response that ends in a 5xx is sent, with its method and path.
- **Web:** errors while rendering a page or answering a request are sent from the server,
  and uncaught errors in players' browsers are sent too (tagged `web-browser`).
- **Worker:** every failed year, an unreachable database and a missing ruleset.

Set `SENTRY_DSN` on each service to its project's DSN (Sentry, project Settings, Client
Keys). Without it, errors are only logged.

### Is the daily year resolving? (Better Stack heartbeat)

The worker pings a heartbeat each time a year finishes, and pings its `/fail` address the
moment a year fails. If no ping arrives on time, Better Stack alerts.

In Better Stack Uptime, create a **Heartbeat** per environment:

- **Name:** `Civilizations staging tick` (or production).
- **Expect a heartbeat every:** 1 day. (If staging runs with
  `STAGING_YEAR_INTERVAL_MINUTES`, use that interval instead.)
- **Grace period:** 15 minutes.
- **On-call:** email, plus a Slack or Discord channel (Integrations, then add the chat app).

Copy its URL into `TICK_HEARTBEAT_URL` on the worker. The year closes at 00:00 UTC, so the
ping lands within a minute or so after; with 15 minutes' grace, a stopped worker raises an
alert by 00:16 UTC. A running worker never alerts.

The heartbeat only beats when a year resolves. A world with no active world (between
worlds, before the first one starts) stops the beats, so pause the heartbeat then.

### Is the site up? (Better Stack monitors)

Create two **Monitors** per environment, alerting the same way:

- `https://<public-url>/api/health`: the web app and the API answer, and the database is
  reachable. 503 means the database is down.
- `https://<api-url>/health/tick`: 503 when the current year is more than 15 minutes
  overdue or its last attempt failed. A second, independent signal for a stuck worker.

`/health` also reports `redis.ok`. Nothing uses Redis yet, so a Redis failure shows there
but does not turn the check red.

### Render notifications

In Render, Workspace Settings, Notifications: email on failed deploys and failed cron runs.

## Checking that alerts work

Do this once per environment, and again after changing any monitoring setting.

1. **Errors, API.** From Command Prompt, with the API's `OPS_TOKEN` from Render:

   ```
   set /p OPS=Paste the token, then press Enter:
   curl -X POST -H "x-ops-token: %OPS%" https://civ-staging-api.onrender.com/ops/sentry-test
   ```

   It answers 500, and the error appears in `civilizations-api` within a minute, with the
   release. A wrong or missing token gets 404.

2. **Errors, web.** The same, with the web app's own `OPS_TOKEN`:

   ```
   set /p OPS=Paste the token, then press Enter:
   curl -X POST -H "x-ops-token: %OPS%" https://civilizations.quest/ops/sentry-test
   ```

3. **Errors, worker.** On `civ-staging-worker`, add `SENTRY_TEST` = `1`. After the next run
   (a minute on staging) the test error is in `civilizations-worker`. Remove `SENTRY_TEST`.

4. **Heartbeat.** Suspend `civ-staging-worker` (its Settings page) before midnight UTC. By
   00:16 UTC the alert arrives by email and in the chat channel. Resume the worker; it
   resolves the missed year on its next run, and the heartbeat recovers.

## Deploying

- **Staging:** merge a pull request to `main`. CI runs the checks, calls the staging deploy
  hooks, then the smoke test waits for `/health` to report the new commit with the database
  ok, and for the web app to serve its home page and pass `/api/health` through. Render
  deploys the worker itself once the commit's checks pass.
- **Production:** in GitHub, Actions, "Deploy production", Run workflow on `main`, type
  `production`. The job uses the `production` environment: in Settings, Environments,
  production, add yourself under Required reviewers and every production deploy waits for
  your approval.

### When a migration fails

The API runs migrations as its pre-deploy step. All pending migrations run in one
transaction, so a failing one changes nothing. The step exits non-zero, Render marks the
release failed and keeps serving the previous version. The smoke test then times out and
CI goes red. Fix the migration in a new pull request. Never edit a migration that has
already run anywhere; add a new one.

## Rolling back

1. In Render, open the service, then Events (deploy history).
2. Find the last good deploy and choose **Rollback**.
3. Roll back the API, the web app and the worker to the same commit.

A rollback does not undo migrations. In production migrations are forward-only: if a
migration is the problem, write a new one that fixes it. On staging, `pnpm db:rollback`
undoes the latest migration if it has a `.down.sql` file.

Merging the fix to `main` then deploys staging through the hooks as usual. If Render
switched off automatic deploys on the worker during the rollback, switch them back on
(worker, Settings, Auto-Deploy: "After CI checks pass").

## Rerunning a failed tick

When a year fails, `/health/tick` answers 503 with `"status": "failed"`, Sentry has the
error, and the heartbeat alerts.

1. Find the cause: the error in Sentry, or the worker's log in Render (`worker.year` lines).
2. The worker tries the year again on every run (each minute on staging, every five
   minutes in production), so a passing problem (the database restarted, say) clears by
   itself. Check `/health/tick` after a few minutes.
3. If the code was wrong, merge the fix and let it deploy.
4. To rerun by hand, open `civ-staging-api` (or production), **Shell**, and run:

   ```
   node apps/worker/dist/rerun.js
   ```

   That reruns the active world's current year. `rerun.js 57` reruns year 57;
   `rerun.js <world id> 57` picks another world. A year that already finished is never
   resolved twice: the command reports `already_finished` and changes nothing.

5. `/health/tick` returns to 200 and the heartbeat recovers on the next resolved year.

## Domains and HTTPS

Render issues and renews the certificate for every custom domain, and redirects HTTP to
HTTPS by itself. No setting is needed.

- **Now:** civilizations.quest (and www) point at `civ-staging-web`; staging is the
  playtest.
- **When production is switched on:** move civilizations.quest to `civ-production-web`
  (remove it from staging, add it to production, same DNS records), give staging
  `staging.civilizations.quest`, and change staging's `APP_URL` in `render.yaml` to match.
  civilizations.pro forwards to civilizations.quest with a 301.

## Switching production on

Switching production on creates paid services and roughly doubles the Render bill.

1. Create the production accounts and values: an Upstash database `civ-production`, a
   second Resend API key, a production heartbeat in Better Stack, and production monitors.
2. In `render.yaml`, remove the leading `# ` from every line of the production block.
   Merge, then sync the Blueprint in Render and enter each value it asks for.
3. In GitHub: secret `RENDER_PRODUCTION_DEPLOY_HOOKS` (API hook, then web hook, one per
   line); variables `PRODUCTION_API_URL` and `PRODUCTION_WEB_URL`; required reviewer on the
   `production` environment.
4. Move the domain as described above; add the production callback to Google sign-in.
5. Turn on point-in-time recovery for `civ-production-db`.
6. Run "Deploy production", then go through "Checking that alerts work".
