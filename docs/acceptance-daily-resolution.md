# Acceptance: Daily resolution scheduler

Status of each "done when" item for this part. They are proven by
`apps/worker/src/resolve-year.test.ts` (the resolver against a real Postgres 16, with several
connections so simultaneous runs truly overlap), `apps/worker/src/tick.test.ts` (when a year
is due), `packages/rules/src/year.test.ts` (the step order, with no database) and
`apps/api/src/events/events.test.ts` (the event stream). All run in CI on every push. The
whole chain was also run with the built API, web app and worker on a local machine: an action
was submitted, the worker resolved the year, and the event arrived at a client connected
through the web app.

## Done when

| #   | Check                                                                                                                                                                            | Status   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | At 00:00 UTC the worker creates one `tick_runs` row per active world with status `running`, then `finished` with `finished_at` set                                               | Verified |
| 2   | Steps run in order: tally, births, era check, attrition, cataclysm then windfall, gold payment and publish                                                                       | Verified |
| 3   | Resolving the same world and year twice leaves identical database state and one `year_results` row; the second run exits as already finished                                     | Verified |
| 4   | If a step throws, everything rolls back, `tick_runs` shows `failed` with the error text, no partial deaths or gold are saved, and a rerun succeeds                               | Verified |
| 5   | A cataclysm in the same year is applied only to characters who survived attrition                                                                                                | Verified |
| 6   | If the worker was down at midnight and starts at 06:00 UTC, it resolves the missed year once, then does not skip the following one                                               | Verified |
| 7   | After success `current_year` goes up by 1, the next year's situation is chosen and stored, and `year-resolved` with the year number reaches a connected `GET /api/events` client | Verified |

Notes on individual items:

- **1.** The `running` state is observed from a second connection while the year is being
  resolved. What fires at 00:00 is Render's cron, which cannot be exercised in a test; the
  test drives the same entry point with a clock.
- **2.** The order is written once, in `YEAR_STEP_ORDER` in the rules engine. Tests register
  handlers out of order and check both the order they ran in and the `steps` stored on the
  tick run.
- **3.** A full copy of every table the resolver can change is compared before and after the
  second run.
- **4.** Also checked: the steps up to the failure are recorded, and a year that is run again
  rolls exactly the same random numbers as the first attempt.
- **5.** Enforced by `killCharacters`: a character already dead keeps their first cause, and
  a later step sees only the living.
- **6.** See "Catching up" below for what happens after a longer outage.
- **7.** Situations are a later part. The resolver calls a `revealSituation` hook inside the
  transaction and stores what it returns in the year's result as `nextSituation`; the test
  supplies one. Until the situations part provides the hook, nothing is stored.

## How a year is resolved

1. **Close the year.** In a short transaction, lock the world's row and write the
   `tick_runs` row as `running`. From this moment no action can be submitted.
2. **Resolve it,** in one transaction:
   - take a per-world advisory lock, so a second worker waits and then finds the year done;
   - load every living character with their action, the regions and the queue;
   - run the six steps in memory;
   - save deaths, gold, missed turns, regions and births; write the `year_results` row; move
     the world to the next year; call the situation hook; mark the tick run `finished`;
   - announce the year.
3. **If anything throws,** the transaction rolls back, so nothing of the year is saved. The
   tick run is then marked `failed` with the error. The worker's next invocation tries again.

A character with no action for the year plays their default action (Work) and the year is
added to their missed-turn count before the steps run, so the steps see the count including
this year. A character who submitted is left exactly as they are.

## The steps

| Step                   | What it is for                                       | Handlers today |
| ---------------------- | ---------------------------------------------------- | -------------- |
| `tally`                | Count actions; compute food, knowledge and stability | none           |
| `births`               | Bring waiting lineages into the world, up to the cap | none           |
| `eraCheck`             | Advance the era if the conditions are met            | none           |
| `attrition`            | Check attrition triggers and apply the die-off       | none           |
| `cataclysmAndWindfall` | Roll for a cataclysm, then a windfall                | none           |
| `goldAndPublish`       | Pay the survivors and close the year                 | `payGold`      |

A step with no handler does nothing. A later part adds its rules with one line in
`apps/worker/src/registry.ts`, for example `registerStep(registry, "attrition", famine)`. It
never edits the order. A handler is a pure function: it takes the year's state and returns a
new one. Its random numbers are keyed by the world's seed, the year and the handler's name.

The one rule this part owns is the gold payment: an eligible character alive at the end of
the year receives `gold.survivorPay` (1). Eligible means the era has reached
`gold.paidFromEra` (2, so nobody is paid in the Stone Age) and the character did not rest.
A character born this year is not paid for it.

## Catching up

The worker is invoked often and resolves a year only if its deadline has passed. A year's
deadline is the first 00:00 UTC after the year began. So a year missed at midnight is
resolved on the first invocation after the worker is back, and the year after it is due at
the next midnight as usual.

**One year per outage.** If the worker is down for three days, it resolves one year when it
returns, not three. Resolving three at once would give every player three missed turns, with
the risk doubling each time, for years they had no chance to play. The cost is that the game
calendar slips by the length of the outage. If you would rather keep the calendar and accept
the missed turns, say so; it is a small change.

## The event stream

`GET /api/events` is a server-sent event stream, open to everyone. After a year is resolved
it sends:

```
event: year-resolved
data: {"year":10,"next_year":11}
```

It carries no player data. The announcement is sent inside the resolving transaction with
Postgres `NOTIFY`, which delivers it only when the transaction commits, so a client is never
told about a year that might roll back. A keep-alive comment is sent every 25 seconds.

## Rerunning a year

`rerunYear(deps, worldId, year)` in `apps/worker/src/resolve-year.ts` is for the admin
console. A failed run saved nothing, so rerunning is resolving: same inputs, same random
numbers. A year that finished cannot be rerun, because later years were played on its result.

## Differences from the plan

- **`tick_runs` already existed** from the action submission part. This part's migration
  (`0003_daily-resolution`) brings it in line with the plan: unique on `(world_id, year)`,
  status `finished` in place of `succeeded`, and a `steps` column for timings.
- **No BullMQ.** The host's cron invokes the worker, as set up in the first part. The
  production schedule changes from once a day to every five minutes so a missed midnight is
  caught up. The schedule is in `render.yaml`, where production is still switched off.
- **No Redis for the event.** Postgres `NOTIFY` does the same job, is tied to the commit, and
  needs nothing new. Redis is still configured and still unused.
- **Paths.** `apps/worker/src/resolve-year.ts`, not `packages/worker/src/resolveYear.ts`.
- **Two transactions, not one.** The year's work is one transaction. Marking the run
  `running`, and marking it `failed`, are outside it, or a rollback would erase them.
- **A new ruleset parameter,** `gold.survivorPay`. Existing databases pick it up as a new
  ruleset version on deploy.
- **No Sentry.** Failures are in `tick_runs.error` and the worker's log, and the run exits
  non-zero so Render records it as failed. Error reporting is a launch-hardening item.

## What you will see on staging

Staging's world has been on year 1 since it was created, so year 1 is overdue. Within a
minute of this deploy the worker resolves it, and the world moves to year 2. After that one
year resolves each day at 00:00 UTC. Nobody has a character yet, so each year's result shows
a population of 0 until the births part is built.
