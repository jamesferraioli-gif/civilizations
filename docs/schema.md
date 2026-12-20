# Database schema

The core tables, created by the part "Core database schema" in the migration
`packages/db/migrations/0000_core-schema.sql`. The table definitions live in
`packages/db/src/schema.ts`, and the typed query layer is exported from `@civ/db`.

Later parts add their own tables, and add columns to these tables through their own
migrations. No part edits another part's migration. See CONTRIBUTING.md.

## Entity diagram

```mermaid
erDiagram
    users ||--o| lineages : "has one"
    lineages ||--o{ characters : "lives as"
    lineages ||--o{ queue_entries : "waits in"
    worlds ||--|{ regions : "contains"
    worlds ||--o{ characters : "is home to"
    worlds ||--o{ queue_entries : "has queue"
    worlds ||--o{ year_results : "records"
    regions ||--o{ characters : "houses"
    characters ||--o{ actions : "chooses"

    users {
        bigint id PK
        text email "unique, case-insensitive"
        text google_id "unique"
        boolean reminder_opt_in
        timestamptz age_confirmed_at
        timestamptz deleted_at
    }
    lineages {
        bigint id PK
        bigint user_id FK "unique"
        text name "unique, case-insensitive"
        integer lives
        integer longest_life
        integer eras_witnessed
        integer die_offs_survived
        integer goals_completed
        integer discoveries
        text_array titles
    }
    worlds {
        bigint id PK
        integer number "unique"
        text status "active or ended"
        bigint seed
        integer current_year
        integer era
        timestamptz ended_at
        jsonb final_record
    }
    regions {
        bigint id PK
        bigint world_id FK
        text name
        text terrain
        integer capacity
        boolean discovered
        integer food_reserve
    }
    characters {
        bigint id PK
        bigint lineage_id FK
        bigint world_id FK
        bigint region_id FK
        integer born_year
        integer died_year
        text cause_of_death
        text status "derived"
        integer gold
        integer missed_turns
        text default_action
    }
    actions {
        bigint id PK
        bigint character_id FK
        integer year
        text action_type
        text dilemma_answer
        bigint target_project_id "no FK yet"
    }
    queue_entries {
        bigint id PK
        bigint lineage_id FK
        bigint world_id FK
        timestamptz joined_at
        integer foresight
        integer projected_birth_year
    }
    year_results {
        bigint id PK
        bigint world_id FK
        integer year
        jsonb summary
    }
    ruleset_versions {
        bigint id PK
        integer version "unique"
        boolean active "one at a time"
        jsonb config
    }
```

## Conventions

- Every id is a `bigint` identity column. Every timestamp is `timestamptz`.
- Game years are integers. They are never derived from dates.
- Rows are never deleted, and every foreign key is `ON DELETE RESTRICT`. History that the
  chronicle and records depend on cannot be removed by accident.
- Rules the design states outright are enforced by constraints, not left to application code.

## Tables

### users

A person's account. Holds no game state.

| Column             | Type        | Notes                                                                                                                                                                                                                                  |
| ------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`               | bigint      | Primary key.                                                                                                                                                                                                                           |
| `email`            | text        | Unique ignoring case. Null only on a deleted account.                                                                                                                                                                                  |
| `google_id`        | text        | Unique. Null for accounts that sign in by emailed link.                                                                                                                                                                                |
| `reminder_opt_in`  | boolean     | Default true.                                                                                                                                                                                                                          |
| `age_confirmed_at` | timestamptz | When the holder confirmed they are old enough (see `MINIMUM_AGE`) and accepted the terms, on naming their lineage. Null for accounts from before migration `0015_accounts`. Renamed from `adult_confirmed_at` by `0016_age-confirmed`. |
| `created_at`       | timestamptz |                                                                                                                                                                                                                                        |
| `deleted_at`       | timestamptz | Set when the account is deleted and its data stripped.                                                                                                                                                                                 |

Constraints: `email` may be null only when `deleted_at` is set.

Private: every column. Nothing from this table is ever shown publicly.

### lineages

A player's permanent identity across lives and worlds, and their record. The record is only a
record; nothing in it gives any advantage in play.

| Column              | Type        | Notes                                                                                                                                                                                                           |
| ------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                | bigint      | Primary key.                                                                                                                                                                                                    |
| `user_id`           | bigint      | Unique, so one user has one lineage.                                                                                                                                                                            |
| `name`              | text        | Unique ignoring case. Shown in the chronicle.                                                                                                                                                                   |
| `lives`             | integer     | Number of lives so far.                                                                                                                                                                                         |
| `longest_life`      | integer     | In years.                                                                                                                                                                                                       |
| `eras_witnessed`    | integer     |                                                                                                                                                                                                                 |
| `die_offs_survived` | integer     |                                                                                                                                                                                                                 |
| `goals_completed`   | integer     |                                                                                                                                                                                                                 |
| `discoveries`       | integer     |                                                                                                                                                                                                                 |
| `titles`            | text[]      | Earned from the record. Default empty.                                                                                                                                                                          |
| `is_bot`            | boolean     | True for a computer-run lineage. Never sent to a player.                                                                                                                                                        |
| `retired_at`        | timestamptz | Set when a lineage is out of the game for good: a computer-run one that made room for a human, or a player's whose account was deleted (its name is then `Departed #<id>`). See `docs/privacy-and-accounts.md`. |
| `created_at`        | timestamptz |                                                                                                                                                                                                                 |

Constraints: the name cannot be blank, and no record counter can be negative. There is no gold
column here, by design.

The name is set once by the player. Nothing in the database forbids changing it, because two
later parts must: account deletion replaces it, and staff can rename an offensive one. The
"set once" rule is enforced by the naming endpoint, which offers no way to rename.

Public: `name` and the record. Private: `user_id`.

### worlds

One run of the game, from the Stone Age until its population reaches zero.

| Column                      | Type             | Notes                                                                                                                                                                                |
| --------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                        | bigint           | Primary key.                                                                                                                                                                         |
| `number`                    | integer          | Unique. World 1, world 2, and so on.                                                                                                                                                 |
| `status`                    | text             | `active` or `ended`.                                                                                                                                                                 |
| `seed`                      | bigint           | Root of every random roll, so any year can be replayed.                                                                                                                              |
| `current_year`              | integer          | Starts at 1.                                                                                                                                                                         |
| `era`                       | integer          | Starts at 1, the Stone Age.                                                                                                                                                          |
| `knowledge`                 | integer          | Knowledge gathered so far, toward the next era.                                                                                                                                      |
| `stability`                 | double precision | How well the civilization is holding together: 0 to the ruleset's maximum.                                                                                                           |
| `last_cataclysm_year`       | integer          | The year the last cataclysm struck. Null if none has.                                                                                                                                |
| `output_multiplier`         | double precision | What food output is multiplied by while a cataclysm's effect lasts. 1 otherwise.                                                                                                     |
| `output_penalty_until_year` | integer          | The last year that multiplier applies to. Null when no effect is running.                                                                                                            |
| `politics`                  | jsonb            | The political structure and the three scales. Null until a year records it.                                                                                                          |
| `sized_for`                 | integer          | The people the world was sized for when it opened after a wipe-out. Null: ordinary size.                                                                                             |
| `era_started_year`          | integer          | The year the current era began, or was fallen back into. Null reads as year 1.                                                                                                       |
| `transition_start_year`     | integer          | The year the transition in progress began. Null when there is none.                                                                                                                  |
| `transition_era`            | integer          | The era that transition is into.                                                                                                                                                     |
| `transition_sync_score`     | double precision | 0 to 1: how much of the gateway skill was taken up together. Fixed when the era began.                                                                                               |
| `years_below_floor`         | integer          | Years in a row below the era's upkeep floor. 0 in any year above it.                                                                                                                 |
| `floor_status`              | text             | `above` or `below`, as of the last year resolved.                                                                                                                                    |
| `regression_count`          | integer          | How many times this world has fallen back an era.                                                                                                                                    |
| `highest_era_reached`       | integer          | The furthest era this world has held.                                                                                                                                                |
| `accumulated_industry`      | double precision | Industrial output added up since the Industrial era, for the Present's climate rule.                                                                                                 |
| `warned_events`             | jsonb            | Cataclysms due in the next few years, as last forecast: `[{year, type, tier}]`. Private: served only through `/api/me/turn`, and only to holders of a skill that warns of the event. |
| `started_at`                | timestamptz      |                                                                                                                                                                                      |
| `ended_at`                  | timestamptz      | Set exactly when `status` is `ended`.                                                                                                                                                |
| `final_record`              | jsonb            | Written once when the world ends.                                                                                                                                                    |

Constraints: only one world can be `active` at a time, since there is one shared civilization.

Public: everything except `seed`, which stays private while the world is active.

### regions

A place on the map. A world begins with one, the homeland.

| Column         | Type             | Notes                                                  |
| -------------- | ---------------- | ------------------------------------------------------ |
| `id`           | bigint           | Primary key.                                           |
| `world_id`     | bigint           |                                                        |
| `name`         | text             | Unique within its world.                               |
| `terrain`      | text             | For example `river_valley`. Free text for now.         |
| `capacity`     | integer          | How many characters the region can hold.               |
| `discovered`   | boolean          | Default false. The homeland starts discovered.         |
| `food_reserve` | double precision | Food in store after the year's eating. Never negative. |

Public: every column.

### characters

One life of a lineage in one world. A death is recorded on the row and the row is kept.

| Column             | Type        | Notes                                                                                                                                  |
| ------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `id`               | bigint      | Primary key.                                                                                                                           |
| `lineage_id`       | bigint      |                                                                                                                                        |
| `world_id`         | bigint      |                                                                                                                                        |
| `region_id`        | bigint      | Required. Must be a region of the same world.                                                                                          |
| `born_year`        | integer     |                                                                                                                                        |
| `died_year`        | integer     | Null while living. Never before `born_year`.                                                                                           |
| `cause_of_death`   | text        | Set exactly when `died_year` is set.                                                                                                   |
| `status`           | text        | Derived by the database: `living` or `dead`. Cannot be written.                                                                        |
| `gold`             | integer     | Default 0, never negative.                                                                                                             |
| `missed_turns`     | integer     | Consecutive missed turns. Default 0.                                                                                                   |
| `default_action`   | text        | Played when nothing is submitted. Default `work`.                                                                                      |
| `learn_from_year`  | integer     | First year the character may learn: `born_year` plus the childhood length when they were born. Null on older rows, which use that sum. |
| `briefing_seen`    | boolean     | True once the player has dismissed the first-life briefing.                                                                            |
| `last_action_year` | integer     | The last year in which the player themselves submitted an action. Null if never.                                                       |
| `created_at`       | timestamptz |                                                                                                                                        |

Constraints: a lineage has at most one living character at a time. A composite foreign key on
`(region_id, world_id)` guarantees the region belongs to the character's world.

Gold exists in this table and nowhere else. A new character is a new row that starts at 0, so
gold cannot survive a death. A test fails if any other table gains a column with "gold" in its
name.

Public: lineage, region, birth and death years, cause of death, status. Private: `gold`,
`missed_turns` and `default_action`.

Indexes: `(world_id, died_year)` for "who is alive in this world", and `(lineage_id)`.

### actions

A character's choice for one year.

| Column              | Type        | Notes                                                                       |
| ------------------- | ----------- | --------------------------------------------------------------------------- |
| `id`                | bigint      | Primary key.                                                                |
| `character_id`      | bigint      |                                                                             |
| `year`              | integer     | The world year the action is for.                                           |
| `action_type`       | text        | `work`, `explore`, `build`, `rest`, `learn` or `migrate`.                   |
| `dilemma_answer`    | text        | `a` or `b`. Null when the year has no dilemma or it was not answered.       |
| `target_project_id` | bigint      | No foreign key until the Shared Projects part adds one.                     |
| `target_region_id`  | bigint      | Where a Migrate action is headed. Foreign key to `regions`. Null otherwise. |
| `submitted_at`      | timestamptz |                                                                             |
| `updated_at`        | timestamptz |                                                                             |

Constraints: one row per character per year. A player changes their mind by updating the row,
not by adding another.

Private: every row. An individual's action and dilemma answer are never exposed, before or
after the year resolves. Only aggregates are published.

Indexes: `(year)`.

### queue_entries

A lineage waiting to be born: dead players and new sign-ups alike.

| Column                 | Type        | Notes                                          |
| ---------------------- | ----------- | ---------------------------------------------- |
| `id`                   | bigint      | Primary key.                                   |
| `lineage_id`           | bigint      |                                                |
| `world_id`             | bigint      |                                                |
| `joined_at`            | timestamptz | Queue order.                                   |
| `foresight`            | integer     | Default 0. Used by ancestor predictions later. |
| `projected_birth_year` | integer     | Null until the births part computes it.        |

Constraints: a lineage is queued at most once per world.

Public: position and projected birth year. Indexes: `(world_id, joined_at, id)`.

### year_results

The published outcome of one resolved year.

| Column        | Type        | Notes                          |
| ------------- | ----------- | ------------------------------ |
| `id`          | bigint      | Primary key.                   |
| `world_id`    | bigint      |                                |
| `year`        | integer     |                                |
| `summary`     | jsonb       | Aggregates only. Default `{}`. |
| `resolved_at` | timestamptz |                                |

Constraints: one row per world per year. This unique constraint is also the database's guard
against resolving a year twice, and its index serves "latest year first" reads, since Postgres
scans it backwards.

Public: every column.

### ruleset_versions

A versioned set of every tunable number in the game.

| Column         | Type        | Notes                      |
| -------------- | ----------- | -------------------------- |
| `id`           | bigint      | Primary key.               |
| `version`      | integer     | Unique.                    |
| `active`       | boolean     | Default false.             |
| `config`       | jsonb       | The numbers. Default `{}`. |
| `notes`        | text        |                            |
| `created_at`   | timestamptz |                            |
| `activated_at` | timestamptz |                            |

Constraints: only one row can be active, enforced by a partial unique index.

### sessions

One row per signed-in browser. See `docs/auth.md`.

| Column       | Type        | Notes                                             |
| ------------ | ----------- | ------------------------------------------------- |
| `id`         | bigint      | Primary key.                                      |
| `user_id`    | bigint      | The account. Foreign key to `users`.              |
| `token_hash` | text        | SHA-256 of the cookie's token. Unique.            |
| `created_at` | timestamptz |                                                   |
| `expires_at` | timestamptz | 30 days after creation. Expired rows are deleted. |

### magic_link_tokens

One row per sign-in email: a link and a code, either of which signs in once. Also what the hourly request limit counts.

| Column          | Type        | Notes                                                             |
| --------------- | ----------- | ----------------------------------------------------------------- |
| `id`            | bigint      | Primary key.                                                      |
| `email`         | text        | Lowercase address the link was sent to.                           |
| `token_hash`    | text        | SHA-256 of the link's token. Unique.                              |
| `code_hash`     | text        | SHA-256 of the six-digit code sent with the link, with the email. |
| `code_attempts` | integer     | Wrong guesses at the code. At 5 it stops working.                 |
| `requested_ip`  | text        | Address that asked for it. May be null.                           |
| `created_at`    | timestamptz |                                                                   |
| `expires_at`    | timestamptz | 15 minutes after creation.                                        |
| `used_at`       | timestamptz | Set when the link or its code is used. Either works once.         |

### cataclysms

One row per cataclysm that struck. Written when its year resolves, never before, and never
shown ahead of time.

| Column         | Type             | Notes                                                        |
| -------------- | ---------------- | ------------------------------------------------------------ |
| `id`           | bigint           | Primary key.                                                 |
| `world_id`     | bigint           | Foreign key to `worlds`. Indexed with `year`.                |
| `year`         | integer          | The year it struck.                                          |
| `tier`         | text             | `minor`, `major` or `extinction`.                            |
| `type`         | text             | For example `great_flood`. Also the cause of death recorded. |
| `toll_pct`     | double precision | The share of the living it was expected to take, 0 to 1.     |
| `region_ids`   | bigint[]         | The regions it struck.                                       |
| `effect_years` | integer          | Years after it in which food output is reduced.              |

### tick_runs

One row per world and year: the record of resolving that year. While a row is `running`, that
year is closed and no action can be submitted or changed. A run that fails is marked `failed`
with the reason, and running the year again reuses the row.

| Column        | Type        | Notes                                                            |
| ------------- | ----------- | ---------------------------------------------------------------- |
| `id`          | bigint      | Primary key.                                                     |
| `world_id`    | bigint      | Foreign key to `worlds`. Unique together with `year`.            |
| `year`        | integer     | The year being resolved.                                         |
| `status`      | text        | `running`, `finished` or `failed`.                               |
| `started_at`  | timestamptz | When the latest attempt began.                                   |
| `finished_at` | timestamptz | Null exactly while `running`.                                    |
| `error`       | text        | Why a failed run failed.                                         |
| `steps`       | jsonb       | Each step that ran, in order, with its duration in milliseconds. |

The resolver writes the `running` row while holding a `FOR UPDATE` lock on the world's row;
submitting an action holds `FOR SHARE` on the same row, so a submission and the start of a
resolution can never overlap.

## Seed

`pnpm db:seed` creates, only where missing:

- ruleset version 1, active, holding the starting values from `ruleset-defaults.ts`
- world number 1: active, year 1, era 1, with a random seed
- its region `Homeland`: discovered, with the terrain and capacity the active ruleset gives

It is safe to run any number of times and runs on every deploy, after the migrations. It never
creates a world in a database that already has one.

It also keeps the ruleset up to date. If the active ruleset lacks a parameter this release
needs, the seed publishes a new version that adds it at its default and keeps every stored
value. See `docs/ruleset.md`.

## Commands

| Command            | What it does                                                  |
| ------------------ | ------------------------------------------------------------- |
| `pnpm db:migrate`  | Apply pending migrations.                                     |
| `pnpm db:seed`     | Create the first world if there is none.                      |
| `pnpm db:rollback` | Undo the latest migration. Local and staging only.            |
| `pnpm db:reset`    | Drop everything and re-apply migrations. Never in production. |

### skills, goals, gold_entries, character_goals, lineage_titles

Added by the Gold and Skills parts (migration `0009_gold-and-skills`).

| Table             | Holds                                                                                                                                    | Private? |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `skills`          | The skill catalogue, keyed by a text id such as `farming`. Seeded from `packages/rules` on every deploy. See `docs/skills-catalogue.md`. | Public   |
| `goals`           | The goal catalogue: `era` (null for any), `description`, `condition` (`{type, target}`), `retired`. Seeded on every deploy.              | Public   |
| `gold_entries`    | The gold ledger: `character_id`, `year`, `amount`, `reason`. Append-only. `characters.gold` always equals the sum of a character's rows. | Private  |
| `character_goals` | A life's three goals: `progress` and `completed_year`. Unique per character and goal.                                                    | Private  |
| `lineage_titles`  | Titles a lineage has earned: `title`, `earned_year`. Unique per lineage and title, so a title is awarded once.                           | Public   |

New columns: `characters.skill_id` and `skill_level` (0 with no skill, 1 to 3 with one;
both cleared on death), `actions.target_skill_id` and `learn_mode` (what a Learn action is
aimed at; the gold is taken when the year resolves), and `lineages.projects_contributed`.

A year pays a character at most once for each reason: a unique index on
`(character_id, year, reason)` refuses a second row, except for `donation`. Gold is
returned only by routes under `/api/me`. `lineages.titles`, the array from the first
schema, is no longer written; titles live in `lineage_titles`.

### eras

Added by the Eras parts (migration `0013_eras`). The era table: one row for each of the 15
eras, keyed by `number`. Seeded from `packages/rules` on every deploy, after the skills, and
the seed fails with a named error if a row disagrees with the skill catalogue. See
`docs/era-tuning.md` for every value.

| Column                                       | Notes                                                                 |
| -------------------------------------------- | --------------------------------------------------------------------- |
| `number`, `name`                             | 1 to 15, in order.                                                    |
| `gateway_skill_id`                           | The skill that opens the era. Null for the Stone Age.                 |
| `knowledge_target`, `gateway_share`          | What entering the era needs.                                          |
| `min_years`                                  | How long the era lasts at least before the next can begin.            |
| `floor_population`, `floor_share`            | The upkeep floor: fall below either for five years and the era falls. |
| `transition_risk`                            | What the era's transition puts at risk, in words. Never empty.        |
| `transition_size_min`, `transition_size_max` | The share of the living its die-off takes, before luck.               |
| `band_narrowing`                             | What every skill's safe band is multiplied by in this era.            |
| `core_skill_ids`, `new_skill_ids`            | The skills that keep the era going, and the skills it opens.          |

Also added: `characters.skill_since_year`, the year a character took up their present skill
(cleared on death). It is how the game tells a skill everyone took up together from one that
spread over years. Public, like the skill itself.

Nothing in these tables or columns says when a transition's die-off will come: it is rolled
each year and never stored.

### turn_emails

Added with the daily email (migration `0014_turn-emails`). One row for each player for each
year of each world: it is what stops a second copy being sent, and it holds the hash of the
token in that email's links. See `docs/daily-email.md`.

| Column                | Notes                                                                                |
| --------------------- | ------------------------------------------------------------------------------------ |
| `user_id`, `world_id` | Who it was sent to, and in which world. Removed with either.                         |
| `year`                | The year the email asks for a move in. Unique with the two above.                    |
| `token_hash`          | SHA-256 of the token in the email's links. The token itself is never stored.         |
| `status`              | `pending` while being written, then `sent` or `failed`. A failed one is not retried. |
| `sent_at`             | When the mail provider accepted it.                                                  |

Private: nothing in this table is ever returned by the API. `users.reminder_opt_in`, which
has been there since the first migration, is the switch that turns the email off.

### follows, lineage_reports, predictions

`docs/social.md` has the detail.

**follows** (owned by "Public lineage card and follow"): who follows which lineage, one
row a pair. Private to the follower. Removed with either account.

**lineage_reports** (same owner): a player's report of a lineage. `reason`, and `status`
(`open`, `upheld` or `dismissed`). One open report from one player about one lineage.
Read by the admin only.

**predictions** (owned by "Ancestor predictions and foresight"): a guess made from the
line, one a queue entry a game year. `year` is the year it was made in, `kind` what it is
about, `answer` true for "it will happen". `resolved` and `correct` are set when the
year's resolution settles it. Private to its maker. Removed with the queue entry.

`queue_entries.foresight` is the share of the line earned by right guesses, between 0 and

1. Migration `0022_foresight-share` changed it from a count of places to a share and reset
   what was stored: the two cannot be converted, and no world had paid any when it shipped.

Migration `0021_social` also adds a trigram index on lineage names for search. It is
written by hand in the migration and is not described in the schema file.

### chronicle_entries, monuments, world_archives

Public, and never changed once written. `docs/chronicle.md` has the detail.

**chronicle_entries** (owned by "Chronicle writer and monuments"): one event of one year.
`kind`, `event_ref` (what it is about, unique within its year and kind), `text` (a plain
sentence with every lineage named as it was that year), `lineage_ids` (for linking) and
`data` (the figures, by kind). No row holds an action, a dilemma answer or gold.

**monuments** (same owner): a memorial to an event that took more than the ruleset's
share of everyone alive. `event_ref` matches its chronicle entry; `region_id` is where it
stands; `toll_pct` is deaths against the living before the event; `lineage_ids` is every
lineage lost.

**world_archives** (owned by "Hall of worlds"): the final record of an ended world, one
row a world: `furthest_era`, `years_lasted`, `cause`, `planets_settled`, `planets_alive`
and `thousand_year`.

### regions (map columns), region_links

Owned by the part "Terrain, yields and discovery". Public.

**regions** gains `discovered_year` (null for a homeland), and `map_x` and `map_y`: its
place on the map, the homeland at 0, 0. `terrain` now accepts exactly `river_valley`,
`coast`, `mountain` and `steppe`. There is no separate "fog" column: `discovered` is it,
and a region that has not been found has no row at all.

**region_links**: which regions border which. One row a pair, the lower id first. A
character can migrate only along a link.

### projects, project_contributions

Owned by the part "Project definitions and tables". Public, with one exception below.
Rows are never deleted. `docs/projects.md` lists every value of `type` and `state`.

**projects**: one shared project in one region. `planet_id` is for a later part and has no
foreign key yet. `progress` is labour put in so far, from Build and from gold. `strength`
(0 to 1) is how much of its benefit a finished project gives, and belongs to "Project
upkeep and destruction". One standing project of a type in a region: a unique index over
(`world_id`, `type`, `region_id`) that leaves out destroyed projects and colony ships.

**project_contributions**: what one lineage put into one project in one year, `labour` and
`gold`. One row a lineage, project and year. The roll of builders is these rows added up.
A row's `labour` for the year still being lived is private until that year resolves.

### situations, world_situations, windfalls, world_modifiers

Added with the danger and situations parts (migration `0017_situations`). See
`docs/situations.md`, `docs/windfalls.md` and `docs/cataclysm-events.md`.

**situations**: every era's deck. Seeded from `packages/rules/src/situations/catalogue.ts`
on every deploy, matched by `key`.

| Column                 | Notes                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| `key`                  | Unique and stable, for example `e3-strangers-at-the-border`.                                |
| `era`, `kind`          | The era whose deck it is in; `quiet`, `condition` or `dilemma`.                             |
| `title`, `body`        | What players read: at most 60 and 300 characters.                                           |
| `effect`               | jsonb, validated before it is written: a condition's multipliers, or a dilemma's two sides. |
| `answer_a`, `answer_b` | A dilemma's two answers. Null for anything else.                                            |
| `retired`              | True for a card dropped from the deck: never drawn again, kept for years that drew it.      |

**world_situations**: the card each year of each world faces.

| Column             | Notes                                                                                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `world_id`, `year` | Unique together. The row is written when the year before resolves, never sooner.                                                                          |
| `situation_id`     | The card. Null when none could be drawn: a year with nothing to show.                                                                                     |
| `dilemma_split`    | jsonb, null until that year has itself resolved: counts and shares for each answer, which carried, and whether it was the common-good side. Never a name. |

**windfalls**: one row per windfall that came.

| Column             | Notes                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------- |
| `world_id`, `year` | When it came. Unique with `type`, so a year run again records nothing twice.                  |
| `type`             | `bumper_harvest`, `mild_decade`, `great_discovery`, `baby_boom`, `rich_find` or `golden_age`. |
| `ends_year`        | The last year its effect applies to. Equal to `year` for one that happens at once.            |

**world_modifiers**: effects that last more than a year, whatever left them.

| Column             | Notes                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `world_id`, `year` | The year it began. It applies from the year after.                                                                                   |
| `source`, `type`   | `dilemma`, `windfall` or `cataclysm`, and which. Unique with the two above.                                                          |
| `ends_year`        | The last year it applies to. Nothing counts down: active is `year < now <= ends_year`.                                               |
| `values`           | jsonb: any of `foodOutput`, `populationCap`, `births`, `knowledge`, `attritionToll` (multipliers), `plagueRisk`, `workGold` (added). |

`gold_entries.reason` gained `rich_find` and `golden_age`.

## What later parts are expected to add

Each of these is added by the owning part's own migration.

| Part                              | Adds                                                            |
| --------------------------------- | --------------------------------------------------------------- |
| Account sign-in and sessions      | `sessions` and `magic_link_tokens` tables                       |
| Daily resolution scheduler        | `tick_runs` table                                               |
| Missed turns and neglect sickness | A flag on `actions` marking a defaulted action, if it needs one |
| Shared Projects                   | `projects` tables, and the foreign key for `target_project_id`  |
| Regions and Map                   | A migrate target on `actions`                                   |
| Planets and Year 1000             | A `planets` table and `planet_id` on `regions`                  |
