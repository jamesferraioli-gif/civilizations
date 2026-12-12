# Production deployment and monitoring: status

`docs/runbook.md` is the operating manual. This file only tracks what is done and what is
left for the owner, who has to create the accounts and decide to spend.

## Done in code

- Error tracking in the API, web app (server and browser) and worker, each tagged with the
  release (git commit) and environment. Off until `SENTRY_DSN` is set.
- Deliberate test errors: `POST /ops/sentry-test` on the API and on the web app (needs
  `OPS_TOKEN`), and `SENTRY_TEST=1` on the worker.
- Worker heartbeat: a ping after each resolved year, and an immediate `/fail` ping when a
  year fails. Off until `TICK_HEARTBEAT_URL` is set.
- `GET /api/health` (the same as `/health`), reporting database and Redis reachability.
- The smoke test also checks that the web app serves its home page and passes
  `/api/health` through.
- A failing migration provably changes nothing (test) and stops the release.
- `rerun.js` reruns a failed year from the API service's Shell.
- Production deploys wait for approval through the GitHub `production` environment.
- Production in `render.yaml` carries every new setting, with its own secrets.

## Left for the owner, in order

1. Replace the staging Redis password (it was exposed in a chat). Upstash, `civ-staging`,
   reset password; update `REDIS_URL` on `civ-staging-api` and `civ-staging-worker`.
2. Sentry: create the three projects and set `SENTRY_DSN` on each staging service.
3. Better Stack: the staging heartbeat and the two monitors, alerting by email and chat.
4. GitHub variable `STAGING_WEB_URL` = `https://civilizations.quest`.
5. Run "Checking that alerts work" in the runbook on staging.
6. When ready to spend: "Switching production on" in the runbook.
7. Backups: point-in-time recovery for the production database, and one rehearsed restore.
