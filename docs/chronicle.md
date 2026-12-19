# The chronicle, monuments and the hall of worlds

The chronicle is the permanent public history of a world: a record, year by year, of era
changes, die-offs, cataclysms and regressions, every death and discovery by name, every
finished project with its builders, and the notable lives. It is written when a year
resolves and is never changed afterwards.

Nothing in it is an action, a dilemma answer or gold.

## How it is written

`buildEntries` in `packages/rules/src/chronicle/build.ts` is a pure function: it turns
what the year's steps already worked out into entries and monuments. `writeChronicleForYear`
in `packages/db/src/chronicle.ts` gathers that input and saves the result, inside the
transaction that resolves the year, so a year is never published without its history.

Each entry has one place, by world, year, kind and what it is about (`event_ref`). A year
run again writes nothing new.

A lineage's name is copied into the entry's text and data as it stood that year. A later
rename, or a deleted account, does not rewrite history. `lineage_ids` is kept for
linking; a name whose lineage is gone is shown as plain text.

## Kinds of entry and the shape of `data`

Numbers are stored raw and formatted by whoever shows them.

| `kind`           | `event_ref`       | `data`                                                                                                             |
| ---------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| `era_change`     | `era`             | `fromEra`, `fromName`, `toEra`, `toName`                                                                           |
| `regression`     | `era`             | the same                                                                                                           |
| `die_off`        | `attrition`       | `factors[]` (`trigger`, `imbalance`, `expectedToll`), `expectedToll`, `luck`, `finalToll`, `living`, `deaths`      |
| `cataclysm`      | the event's type  | `type`, `name`, `tier`, `regionIds`, `toll`, `living`, `deaths`, `effectYears`                                     |
| `death`          | `c<character id>` | `lineageName`, `cause`, `regionId`, `age`                                                                          |
| `discovery`      | `c<character id>` | `lineageName`, `found` (`knowledge` or `region`)                                                                   |
| `project_credit` | `p<project id>`   | `projectId`, `type`, `name`, `regionId`, `builders[]` (`lineageId`, `name`, `contribution`, `rank`), largest first |
| `notable_life`   | the record's name | `record`, `lineageName`, `years`                                                                                   |

- A die-off's `factors` are the same as the `triggers` list in that year's
  `attrition_events` row. The private part of that row (who was weighed how, and each
  roll) is never copied.
- A builder's `contribution` is one figure: labour and gifts together.
- Notable lives are `oldest_living`, `longest_life_world` and `longest_life_ever`. An
  entry is written only when the record changes hands. Bots hold no records.
  A longest life is a finished one: it is counted when the person dies. The list of
  notable lives on the first page gives the oldest living person's age as it is now.

## Monuments

An event that takes more than `chronicle.monumentThreshold` of everyone alive (a quarter)
leaves a monument: a row in `monuments` listing every lineage lost to it. The toll is
measured against the people alive before the event, not those left after it. Exactly a
quarter leaves none. A die-off's monument stands in the homeland; a cataclysm's stands
where it struck.

`GET /api/monuments/:id` is public: where a monument stands, the chronicle's sentence
for what it remembers, its toll, and the lineages lost that can still be named.
`/monuments/:id` opens it at the top of the Chronicle window.

## Reading it

`GET /api/chronicle` is public. It takes `from` and `to` (years), `kind`, `highlights=1`
(everything but single deaths and discoveries), `order=newest`, `world_id` (the world
being lived by default), `limit` (50, at most 100) and `cursor`. The cursor is the last
year and id seen, so a page never shifts as new years are written. The first page also
carries `notable_lives` as they stand.

Every field sent is on a list in `apps/api/src/chronicle/routes.ts`. Anything not on the
list is left out.

On screen it is the Chronicle window on the world view (`?panel=chronicle`, or
`/chronicle`): entries under their years, newest first, a filter kept in the address as
`kind`, a jump to a year, and die-offs, cataclysms and project credits that open to show
the calculation or the roll.

## The hall of worlds

When a world's last people die, the same transaction that closes it writes one row in
`world_archives`: the furthest era it reached, how many years it lasted, what finished
it, how many planets it settled and how many were alive at the end, and whether it holds
the thousand-year record (`hall.thousandYear`: year 1000 with at least three planets
alive). Planets are counted as none until the Planets part exists. Worlds that ended
before this was built are archived on deploy from the record already written on them.

`GET /api/hall` is public: every ended world, newest first, and the records kept across
them all (longest-lived lineage, from each lineage's own record; longest world; furthest
era). `GET /api/worlds` carries the same under `ended` and `records`. The world being
lived is not in the hall. It is the Hall of worlds window (`?panel=hall`, or `/hall`).
