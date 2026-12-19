# Balance simulator

`packages/simulator` plays thousands of complete worlds through the rules engine with
scripted players, and writes a report saying how the game is tuned: how far worlds get,
how they end, how large die-offs are, how often cataclysms strike, and whether each of the
founder's targets is met.

It plays the real rules. The step handlers come from `deployedRegistry()` in
`packages/rules`, the same list the deployed worker runs, so a simulated year is resolved
exactly as a real one is. The simulator holds no rule of its own, opens no database and no
network connection (a lint rule enforces that), and never changes the game's active
ruleset. To use a number it finds, copy it into the ruleset by hand.

## Running it

From the repository root:

    pnpm --filter @civ/simulator simulate --worlds 2000 --seed 42
    pnpm --filter @civ/simulator simulate sweep --preset feel

| Flag                   | Default              | Meaning                                                                 |
| ---------------------- | -------------------- | ----------------------------------------------------------------------- |
| `--worlds <n>`         | 2000 (200 in sweeps) | How many worlds to play.                                                |
| `--years <n>`          | 1000                 | The last year of each world. A world that dies out ends sooner.         |
| `--seed <n>`           | 42                   | World i uses this seed plus i.                                          |
| `--ruleset <path>`     | the built-in ruleset | A ruleset JSON file, the shape of the `ruleset_versions.config` column. |
| `--bots <path>`        | `bots/average.json`  | Who plays: see below.                                                   |
| `--targets <path>`     | `targets.json`       | The founder's targets.                                                  |
| `--out <dir>`          | `report`             | Where the report is written.                                            |
| `--threads <n>`        | every core           | Threads to use. The report is the same whatever this is.                |
| `--control-worlds <n>` | 20                   | Worlds in the control run. 0 leaves it out.                             |

A ruleset file is checked with the same schema the game uses. One the game would refuse
is refused here, with the field named.

The same command always writes the same `report.json`, byte for byte: the file holds no
time, machine or thread count. Its `run` block has the seed, a hash of the ruleset and a
hash of the era table and skill catalogue, so any report can be played again.

## The players

Each bot chooses one action a year from what the Dashboard shows everyone: last year's
totals, never anyone's choice for this year.

| Bot        | What it does                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prepared   | Reads the Dashboard. Takes up the next era's gateway skill in the last 20 years before the era can end, while the civilization is short of it. Otherwise holds a skill with room under its safe band, protector and producer skills first, and leaves one that is over. Works when food is short, eases off when the store is far too full, explores more when knowledge is short, and rests when a warning sign reads high. |
| Follower   | Copies the crowd: takes up whatever most people hold, and the new era's skill most of all, as soon as it appears. Notices hunger and a glut less often.                                                                                                                                                                                                                                                                      |
| Unprepared | Always Work. Never learns.                                                                                                                                                                                                                                                                                                                                                                                                   |
| Lazy       | An unprepared bot that also misses half its turns.                                                                                                                                                                                                                                                                                                                                                                           |

A bots file sets how many play and the share of each kind:

    {
      "population": 400,
      "missedTurns": 0.08,
      "lazyMissedTurns": 0.5,
      "shares": { "prepared": 0.4, "follower": 0.4, "unprepared": 0.15, "lazy": 0.05 }
    }

`missedTurns` is the chance any bot misses any turn. Shares are scaled to add up to 1.
Three mixes are provided in `packages/simulator/bots/`: `average.json` (above),
`careful.json` and `careless.json`.

The bots are a model of players, and the results are only as good as the model. Two
things the results are known to depend on:

- **How many play.** Knowledge comes from exploring, so a world of 200 gathers it half as
  fast as a world of 400 and reaches the late eras much later. The targets below are for 400.
- **How soon prepared players move to the next gateway skill.** If they abandon an era's
  own skills as soon as it begins, the civilization falls back below its floor.

## What the report measures

`report.md` is for reading; `report.json` has the same numbers.

| Section                 | What it is                                                                                                                                                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Targets                 | One line for each target: PASS, FAIL, or NO DATA when there was nothing to measure.                                                                                                                                                                                       |
| How far worlds get      | The share of worlds that ever reached each era, the share of those reaching the era before that got through to it, and the middle year it was first reached.                                                                                                              |
| World lifespans         | Shortest, middle, the year nine in ten were over by, how many ended with nobody alive, and what took the most in the final year. A world that ends below its collapse line is listed under whatever pushed it there, or as "wipe out" when the line itself took the most. |
| Die-off tolls           | For each trigger (an era's transition, a skill out of its band, food, crowding, low stability): how many die-offs, and the mean, median, 10th and 90th percentile and largest share of the living taken.                                                                  |
| Cataclysms              | How many struck per 365 simulated years, and the same distribution of tolls for each tier.                                                                                                                                                                                |
| Who dies                | For each kind of bot, the share that died in a year with a die-off or cataclysm. Only bots alive when such a year began are counted, in the same years of the same worlds, so every kind faced the same events.                                                           |
| Era timing, control run | When each era is first reached if nothing goes wrong: no die-offs, cataclysms, collapses or political breaks, and every bot prepared.                                                                                                                                     |

## The targets

In `packages/simulator/targets.json`. Change a target there, not in code.

| Target                                 | Wanted                                  | Where it comes from                                  |
| -------------------------------------- | --------------------------------------- | ---------------------------------------------------- |
| Cataclysms per 365 years               | 2 to 3                                  | Two or three a real year.                            |
| Extinction-level cataclysms            | One every 2,920 years, within 25%       | About one every eight real years.                    |
| Prepared-to-unprepared death ratio     | 0.4 to 0.6                              | A prepared character is about half as likely to die. |
| Present reached, in the control        | Year 270 to 330, in every control world | About 300 days to the Present.                       |
| Worlds reaching Interstellar           | 0.2% to 2%                              | About 1 in 100, and very hard.                       |
| Each era harder to reach than the last | From the Iron Age on                    | Difficulty rises all the way.                        |

Extinction-level cataclysms are rare, so the report gives a 95% interval beside the
figure. With a few hundred worlds the interval is wide: do not tune to it. The "each era
harder" check allows for chance, and skips eras that fewer than 30 worlds reached.

## Sweeps

    simulate sweep --param cataclysm.dailyChance --values 0.004,0.008,0.012

plays the same seeds once for each value and writes one comparison table
(`sweep-<param>.md`), a row a value, with the target metrics for each. `--param` is a
dotted path into the ruleset, or one of two made-up parameters for things that are not in
it:

- `sim.dieOffScale` multiplies the size of every die-off: the ruleset's toll ranges and
  each era's transition size.
- `sim.skillCostScale` multiplies what every skill and upgrade costs.

Four presets cover the numbers that most shape how the game feels:

| Preset             | Parameter                   | Values              |
| ------------------ | --------------------------- | ------------------- |
| `cataclysm-chance` | `cataclysm.dailyChance`     | 0.004, 0.008, 0.012 |
| `die-off-size`     | `sim.dieOffScale`           | 0.75, 1, 1.25       |
| `skill-cost`       | `sim.skillCostScale`        | 0.5, 1, 2           |
| `missed-turns`     | `risk.missedTurnMultiplier` | 1.5, 2, 3           |

`--preset feel` runs all four.

## The baseline

`packages/simulator/baselines/2026-12-13/` is the report for the ruleset as tuned on that
day: 1,000 worlds of up to 1,000 years, 400 bots a world, seed 42. In short:

- About 56% of worlds reach the Present, in the middle case in year 298.
- 4 of 1,000 reach Interstellar.
- Nearly every world ends with nobody left alive. The middle world lasts 299 years.
- Two targets fail. The prepared-to-unprepared ratio is 0.74, where 0.4 to 0.6 is wanted:
  a prepared bot is safer, but not half as likely to die. And the Interplanetary era is a
  little easier to reach than the Near Future, because its own risk rule waits on planets
  being built and reads "in balance" until then.

`packages/simulator/baselines/2026-12-18/` is the same run after situations, dilemmas,
the eight cataclysm events and windfalls were added. The bots now live under each year's
card and answer dilemmas: a prepared bot answers for the common good, an unprepared one
the other way, the rest toss a coin, and a bot that missed its turn does not answer.

- About 58% of worlds reach the Present, in the middle case in year 297.
- 19 of 1,000 reach Interstellar: up from 4, and at the top of the 0.2% to 2% band. Late
  eras are a little kinder than before. Making cataclysms softer or harsher, the great
  discovery smaller and the mild decade weaker each left this where it is, so the cause
  is elsewhere, most likely knowledge and room gained from conditions and dilemmas. It
  is still to be tuned down toward 1%.
- 980 of 1,000 worlds end with nobody left alive. The middle world lasts 299 years.
- One target fails: the prepared-to-unprepared ratio is 0.72. No era is now easier to
  reach than the one before it.

`packages/simulator/baselines/2026-12-19/` is the same run with the map in place: land is
found and opens around the homeland, newborns go where there is most room, each region
feeds itself until trade, and cataclysms strike where the terrain invites them. The bots
do not migrate and do not build, so shared projects are not measured at all.

- About 54% of worlds reach the Present, in the middle case in year 297.
- 26 of 1,000 reach Interstellar: above the 2% top of the band, though within what
  chance alone moves it from the 19 of the run before.
- Two targets fail besides: the prepared-to-unprepared ratio is 0.72, and the
  Interplanetary era is again a little easier to reach than the Near Future.

Run it again after any change to the rules or the ruleset, and commit the new report
beside the old one.

## Speed

1,000 worlds of 300 years with 200 bots take about 100 seconds on two cores. Worlds are
dealt across threads and put back in seed order, so the answer does not depend on how
many threads there are.
