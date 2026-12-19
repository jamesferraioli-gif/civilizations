# Windfalls

A windfall is a stroke of good fortune for the whole world. Each year there is a 1.5%
chance of one (`windfall.dailyChance`), rolled on its own seeded stream so it does not
disturb any other roll: `rngFor(seed, year, "windfall.roll")` and `"windfall.type"`.

The rules are in `packages/rules/src/year/windfall.ts`. The step runs after the
cataclysm step, in the same part of the year.

## The six kinds

| Kind            | What it does                                                                | Lasts    |
| --------------- | --------------------------------------------------------------------------- | -------- |
| Bumper harvest  | Half as much food again                                                     | 1 year   |
| Mild decade     | Die-offs take fewer (toll times `mildDecade.attritionMultiplier`)           | 10 years |
| Great discovery | Knowledge jumps once, by a share of what the next era needs                 | At once  |
| Baby boom       | Twice as many births                                                        | 3 years  |
| Rich find       | Gold, once, to every living character (reason `rich_find`)                  | At once  |
| Golden age      | Knowledge gained is doubled, and every working character earns 1 extra gold | 5 years  |

The golden age is the rarest (`windfall.weights`). Its extra gold goes to anyone whose
action that year was not Rest or Learn, with the reason `golden_age`.

A rich find cannot come before gold exists.

## When the effect starts

A windfall is recorded in the year it comes, and its lasting effect runs from the next
year: a bumper harvest that comes in year 40 feeds year 41. So `ends_year` is the year it
came plus its length. The two that act at once (great discovery, rich find) are applied
in the year they come.

## Overlap

Different kinds can run at the same time. A second windfall of a kind that is still
running is ignored, and no row is written for it.

## Records

- `windfalls`: one row for a world, year and kind, with `ends_year`.
- `world_modifiers`: the lasting effect itself, read back each year.
- The year's summary carries `windfall`, and the year in review and the dashboard say so
  in words. The dashboard lists the windfalls still running.

Running a year again changes nothing: both tables allow one row for a world, year and
kind, and gold is paid once for a character, year and reason.

## A surplus from a windfall

Too much food stored is one of the die-off triggers. Food put by during a bumper harvest
does not count toward that trigger, and the year's record says so
(`surplusFromWindfall`).

## Numbers

All of `windfall` in the ruleset. Apart from the chance, the lengths and the doubling,
which the design fixes, the values are placeholders for the balance simulator to tune.
