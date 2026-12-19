# Acceptance: Action submission API

Status of each "done when" item for this part. All are proven by
`apps/api/src/turn/turn.test.ts`, which runs the real API against a real Postgres 16 with a
fixed clock, and by `apps/api/src/turn/availability.test.ts`. They run in CI on every push.
Both endpoints were also called through the built web app and API on a local machine.

## Done when

| #   | Check                                                                                                                                                     | Status   |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | `GET /api/me/turn` returns Work, Explore, Build, Rest, Learn, Migrate, each with `enabled` and a `reason` when disabled, `deadline_at` and the world year | Verified |
| 2   | `PUT /api/me/action` with Work creates one row for the character and year; a second PUT with Rest replaces it, leaving one row                            | Verified |
| 3   | With nothing submitted, the turn reports `default_action` Work and no `actions` row exists                                                                | Verified |
| 4   | A character under three years old gets Learn disabled with "Newborns cannot learn for 3 years" and PUT Learn returns 422; the other five work on day one  | Verified |
| 5   | A `dilemma_answer` of `a` or `b` is stored when the situation is a dilemma, and rejected with 400 when it is not                                          | Verified |
| 6   | A successful PUT sets `characters.missed_turns` to 0 in the same transaction                                                                              | Verified |
| 7   | A PUT after the deadline, or while a `tick_runs` row for the year is running, returns 409 "Year is resolving" and changes nothing                         | Verified |

Notes on individual items:

- **3.** "The tick treats absence as Work" is the resolver's job, in a later part. This part
  guarantees there is no row to find.
- **4.** The three years come from the ruleset (`births.childhoodYears`), not from code.
- **5.** Situations do not exist yet. The endpoint asks a `situation` function for the
  current one; tests supply a dilemma. In the deployed API that function always answers
  "none" until the situations part replaces it, so today every dilemma answer gets 422. (Since the situations part: the card comes from the database, and the refusal is 400.)
- **6.** Proven both ways: the count is cleared with the action, and when storing the action
  fails the count is left alone.
- **7.** Tested at 23:59:59 (accepted) and at 00:00:00, 00:00:01 and nine hours late (all
  refused), and with a running `tick_runs` row before the deadline. A further test holds a
  resolver's lock open and shows the submission waits, then is refused.

## The endpoints

### GET /api/me/turn

```json
{
  "server_now": "2026-12-09T15:00:00.000Z",
  "world": { "year": 10, "era": 1 },
  "deadline_at": "2026-12-10T00:00:00.000Z",
  "resolving": false,
  "character": {
    "id": 1,
    "born_year": 1,
    "age": 9,
    "region": { "id": 1, "name": "Homeland" },
    "gold": 0,
    "missed_turns": 0
  },
  "default_action": "work",
  "default_action_label": "Work",
  "action": null,
  "situation": null,
  "actions": [{ "action_type": "work", "label": "Work", "enabled": true, "reason": null }],
  "migrate_targets": []
}
```

`actions` always has all six entries, in the order above. `action` is the caller's own choice
for this year, or `null`. `resolving` is true from the deadline until the next year begins.

### PUT /api/me/action

Body: `action_type` (one of `work`, `explore`, `build`, `rest`, `learn`, `migrate`; any
capitalisation), and optionally `target_region_id` (required for Migrate, refused otherwise),
`target_project_id` (Build only) and `dilemma_answer` (`a` or `b`).

The body replaces the whole action: a field left out is cleared. Sending the same body twice
gives the same result. Success is `200` with `{ year, action, missed_turns: 0 }`.

| Case                                              | Status | `code`                                                  |
| ------------------------------------------------- | ------ | ------------------------------------------------------- |
| Malformed body                                    | 400    | `INVALID_ACTION`                                        |
| Signed out                                        | 401    | `NOT_SIGNED_IN`                                         |
| No living character (queued, dead, or no lineage) | 404    | `NO_LIVING_CHARACTER`                                   |
| Deadline passed, or the year is being resolved    | 409    | `YEAR_RESOLVING`                                        |
| Action is disabled for this character             | 422    | `ACTION_UNAVAILABLE`                                    |
| Migrate with no target, or a target not allowed   | 422    | `MIGRATE_NEEDS_TARGET`, `INVALID_TARGET_REGION`         |
| A target on an action that does not take one      | 422    | `UNEXPECTED_TARGET_REGION`, `UNEXPECTED_TARGET_PROJECT` |
| Dilemma answer when there is no dilemma           | 400    | `NO_DILEMMA`                                            |

## How the deadline works

A year closes at the first 00:00 UTC after it began. A year begins when the year before it
was resolved (`year_results.resolved_at`), or when the world started. So if resolution runs
late, or fails, the year stays closed until it is resolved, and then the next year is open
until the following midnight. All of it is computed in UTC from one clock.

On staging, if `STAGING_YEAR_INTERVAL_MINUTES` is set on the worker, set the same value on
`civ-staging-api`, so the API's deadline matches when the worker actually runs.

## Privacy

Neither endpoint returns anything about another character's action, and neither returns a
count of who chose what. There is no route that lists actions. A test asserts the exact set
of fields in each response.

## Differences from the plan

- **`tick_runs` did not exist.** This part creates it (migration `0002_action-submission`)
  with the minimum the check needs. The daily resolution part should use it, not add another.
- **`target_region_id` did not exist** on `actions`. The same migration adds it.
- **Dilemma answers** were `common`/`safe` in the database. The plan says `a`/`b`, so the
  migration changes the rule. No rows existed.
- **No `world_situations` table yet**, so the situation comes from a function the situations
  part will replace. See item 5.
- **Availability module** is at `apps/api/src/turn/availability.ts`.
- **No date library.** The deadline is a dozen lines in `packages/config`, already tested.
- **Per-character default.** `default_action` is read from the character's own row, which
  defaults to Work.

## What you will see on staging

Nobody has a character yet, because births are a later part. `GET /api/me/turn` returns 404
`NO_LIVING_CHARACTER` for every signed-in player until then. Also, staging's world has been
on year 1 since it was created and nothing resolves years yet, so year 1 counts as overdue.
Both sort themselves out when the births and daily resolution parts are built.
