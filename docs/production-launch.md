# Production deployment and monitoring

This part cannot be finished by code alone. Switching production on costs money every month
and needs accounts only the owner can create. This file records what is already in place,
what was added, and the steps that remain, in order.

## In place

- **Staging:** web, API and worker on Render, with managed Postgres. Live.
- **Production:** defined in `render.yaml`, commented out. Same three services and its own
  database.
- **Deploys:** CI runs lint, type checks, tests and a secret scan on every push, then
  deploys staging and runs a smoke test.
- **Migrations** run before each API deploy; a failed migration stops the deploy.
- **Sign-in email** through Resend on `civilizations.pro`.

## Added by this part

- **`GET /health/tick`** on the API: 200 while years resolve on time, 503 when the current
  year is more than 15 minutes overdue or its last attempt failed. Point an uptime monitor at
  it and it will alert when the daily resolution stops.
- **`GET /health`** already answers 503 when the database is unreachable.
- A failed year makes the worker exit non-zero, so Render records the run as failed.

## Still to do, in order

1. **Decide to spend.** Production roughly doubles the Render bill (staging is about $24.50
   a month).
2. **Replace the staging Redis password.** It was pasted into a chat and must be treated as
   exposed. In Upstash, reset the password for `civ-staging`, then update `REDIS_URL` on
   `civ-staging-api` and `civ-staging-worker`. Nothing reads Redis yet, so nothing breaks.
3. **Create the production Redis.** A second Upstash database, with its own password.
4. **Switch production on.** In `render.yaml`, remove the leading `# ` from the production
   block, merge, and sync the Blueprint in Render. Enter the secrets when asked:
   `REDIS_URL`, `APP_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, and the Google pair if used.
5. **Deploy hooks.** Add the production API and web deploy hooks to GitHub as a second
   secret, and add a production deploy job to `.github/workflows/ci.yml` that runs only by
   manual approval.
6. **Domain.** In Render, add `civilizations.pro` as a custom domain on the production web
   service and add the DNS records it shows at the registrar. Set `APP_URL` to
   `https://civilizations.pro`.
7. **Google sign-in.** Add `https://civilizations.pro/api/auth/callback` to the authorized
   redirect URIs.
8. **Monitoring.**
   - In Render, turn on notifications for failed deploys and failed cron runs.
   - Create an uptime monitor (UptimeRobot and Better Stack both have free plans) on
     `https://<production-api>/health` and `https://<production-api>/health/tick`, alerting
     by email.
9. **Error tracking.** Not set up. Errors are in the Render logs and in `tick_runs.error`.
   A service such as Sentry needs an account; with a DSN in hand it is a small change to
   the API, web and worker.
10. **Backups.** Turn on point-in-time recovery for the production database in Render and
    rehearse one restore. This belongs to the backups part but must not be skipped.

## Not done

- Production is not running.
- No domain points at the game.
- No error-tracking service.
- No alert has been sent, because no monitor exists yet.
