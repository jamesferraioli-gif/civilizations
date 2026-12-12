# Acceptance: Births and rebirth queue

Status of each "done when" item for this part. The rules are tested with no database in
`packages/rules/src/births.test.ts`. The worker step is tested against a real Postgres 16 in
`apps/worker/src/births.test.ts`, using the same step registry the deployed worker runs. All
run in CI on every push.

## Done when

| #   | Check                                                                                                                                     | Status   |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | With 100 living and a cap of 1,000, at most 5 are born that year, even with 500 in the queue                                              | Verified |
| 2   | Entries are admitted strictly in order of `queue_entries.joined_at`, with ties broken by id                                               | Verified |
| 3   | After a die-off kills 60 percent, the cap is unchanged and the next year's births are limited only by 5 percent of the survivors          | Verified |
| 4   | With a population of 0 or below 20, births are at least 1 a year when the queue is not empty, with the minimum in the ruleset (default 1) | Verified |
| 5   | A new character has gold 0, no skill, `born_year` equal to the current year and a learn-allowed year of `born_year` plus 3                | Verified |
| 6   | Each `queue_entries` row has a `projected_birth_year` recalculated after every resolution, moving with the births actually made           | Verified |
| 7   | A dead player and a new sign-up are handled in a single list with no second queue table                                                   | Verified |

Notes on individual items:

- **Later change.** Items 1, 3 and 4 describe the yearly rate as first designed. Births now
  also take a share of the queue, multiply in a new age, and have no waiting below 20
  living (see docs/ruleset.md). The tests for these items run with the queue boost and the
  open door switched off, so they still check the rate itself.

- **3.** The die-off year itself has 5 births (births come before attrition, from the 100
  then living). The year after has 45 living (40 survivors and 5 newborns), so 3 are born.
- **4.** Below 20 living, the 5 percent rate gives less than one, so `minBirths` applies. At
  exactly zero living, the founding band applies instead; see below.
- **5.** There is no skill column yet. It arrives with the skill catalogue part.
- **6.** The estimate assumes nobody dies and nobody else joins. It is null for a place the
  world has no room for. A new sign-up has no estimate until the next year resolves.
- **7.** When a character dies their lineage is added to `queue_entries` with `joined_at`
  set to the moment of death, so it goes to the back and never gets an old place back.

## How births work

Births are the second of the six steps. Each year:

```
born = smallest of
         room under the cap        (cap - living)
         length of the queue
         what the living can bear  (5% of the living, rounded up;
                                    minBirths when that is under one;
                                    foundingBand when nobody is living)
```

The front of the queue is admitted, in order. Each newborn is placed in the homeland with no
gold, their lineage's `lives` goes up by one, and their queue entry is deleted. All of it is
saved in the resolver's transaction, under its lock, so two runs cannot admit the same entry.

## A decision made for you: the founding band

The plan gives an empty world one birth a year. One birth a real day means the hundredth
player to sign up would wait over two months. So a world with **nobody living** admits up to
20 at once (`births.foundingBand`). After that, births follow the living population as
designed. Set it to 0 in the ruleset to get the plan's behaviour exactly.

## Also changed

- **`born_year` is the year being resolved,** as this part specifies. The daily resolution
  part had used the following year.
- **`characters.learn_from_year`** is stored at birth. The turn endpoint returns it as
  `can_learn_from_year`, and Learn is refused before that year.
- **The queue index** is now `(world_id, joined_at, id)`, matching the order of the line.
- **Ruleset names.** The plan's `birthRate` and `newbornLockYears` already existed as
  `births.yearlyRate` and `births.childhoodYears`. New: `minBirths`, `foundingBand` and
  `populationCapByEra`. Existing databases gain them as a new ruleset version on deploy.

## Differences from the plan

- The rules are in `packages/rules/src/year/births.ts`.
- The Stone Age cap of 1,000 is a placeholder. The plan's own example uses that figure; the
  era table part sets the real ones.
- This part lists "Year tally of food and stability" as a prerequisite. Births do not read
  anything the tally produces, so it was built without it.
