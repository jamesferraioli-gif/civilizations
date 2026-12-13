# Political structures

Every world has one political structure at a time, and nobody chooses it. It follows from
what players do, and it changes when their behaviour pushes it far enough. The design is
in the design document under "Political structures"; this page describes what is built.

The rules are in `packages/rules/src/politics/`. The structures are data in
`catalogue.ts`; every number that tunes how they move is in the ruleset under `politics`
(see `docs/ruleset.md`).

## The five rules that keep it even-handed

1. Both ends of every scale fail, with equal weight.
2. A break can land in either direction: where depends on the other scales.
3. Every structure has real strengths, real costs and more than one way out.
4. Everything is described plainly: what is the case, with no praise or blame.
5. The numbers are tested for tilt (`packages/rules/src/politics.test.ts`, "balance").

## The three scales

Each runs from -1 to 1. They are stored on `worlds.politics` and shown on the Dashboard.

| Scale   | -1         | 1            |
| ------- | ---------- | ------------ |
| power   | Dispersed  | Concentrated |
| economy | Individual | Collective   |
| rule    | Free       | Ordered      |

Each year, signals are read from totals (the table is in `docs/ruleset.md`). A signal is a
share with a neutral value: above it pushes its scale one way, below it the other. A
signal that cannot be read that year is left out. A scale's target is the weighted average
of its signals and the structure's own position; the scale moves a share of the way there,
and then the structure's own drift is added.

Actions are blind. Action shares move the scales but are never published, even as a
share: only readings of what people hold are (`PUBLIC_SIGNALS`). Actions count only for
those who submitted; a default played for a missed turn steers nothing.

Turnout is the share of the living who submitted. Low turnout makes every drift larger
and every break worse.

## The structures

| Structure               | From era | Until | Power | Economy | Rule  | Drift            |
| ----------------------- | -------- | ----- | ----- | ------- | ----- | ---------------- |
| Tribal council          | 1        | 2     | -0.6  | 0.6     | -0.6  | power +, by size |
| Chiefdom                | 2        | 4     | 0.5   | 0.5     | 0.4   | rule +           |
| Monarchy                | 3        |       | 0.5   | 0       | 0.45  | power +, econ -  |
| Aristocratic oligarchy  | 4        |       | 0.75  | -0.5    | -0.35 | power +          |
| Republic                | 5        |       | -0.65 | 0.1     | -0.45 | rule -           |
| Empire                  | 5        |       | 0.65  | 0.2     | -0.45 | power +, rule -  |
| Feudalism               | 6        |       | -0.5  | 0.2     | 0.65  | econ -, rule -   |
| Free market             | 7        |       | -0.7  | -0.65   | -0.35 | power +          |
| Mixed-economy democracy | 8        |       | -0.6  | 0.2     | 0     | power +          |
| Socialism (planned)     | 8        |       | 0.3   | 0.75    | -0.1  | rule +           |
| Nationalist state       | 8        |       | 0.3   | 0.4     | 0.55  | rule +           |
| Corporatism             | 10       |       | 0.5   | -0.55   | 0.55  | power +          |

The positions of the ten lasting structures were set so that each owns about a tenth of
the space the scales move in (8.6% to 11.3%), so none is favoured by where it sits.

"Until" is the last era in which a society can move into the structure other than by
collapse. A society still in it after that is strained by that alone.

What each changes is in the catalogue as factors on things that already exist: food
output, the store's cap, discovery, gold pay, stability's recovery and losses, the tolls of
hunger and disaster, how evenly a loss falls, what a skill's upgrades add, how exposed the
unskilled are, and the width of safe bands. A world with no politics gets factors that
change nothing.

### Recorded but not yet in effect

These wait for parts that do not exist yet. The numbers are in the catalogue under
`later` and nothing reads them:

- Project speed (every structure): shared projects, parts 48 to 52.
- Empire's higher population cap and upkeep per region: regions, part 53.
- "The common good pays more" in a republic: dilemmas, part 34.
- Boom and bust with the share in Banking: to be designed with the Industrial era.
- A fall back an era after a collapse, and knowledge surviving with a Library: parts 43 to 45.
- Projects destroyed in a civil war or collapse: parts 48 to 52.
- A civil war striking some regions and sparing others: part 53.

Until eras advance (parts 42 to 47), every live world stays in the Stone Age as a tribal
council. Its scales move and are shown; nothing can strain or break (`snapsFromEra`).

## Changing structure

Each year, after the year's other die-offs (`politicalChange`):

1. **Gentle drift.** If another structure the era allows is nearer on the scales than the
   present one, by `switchMargin`, the society moves into it. Stability falls by
   `gentleStabilityCost`. Nobody dies.
2. **Break.** Otherwise, a strained structure breaks with a chance that grows with the
   strain. There is never a date.

Strain comes from a scale sitting far from the structure's own position, in either
direction; from a scale nearing either end; or from the age having left the structure
behind. While it lasts it also slows stability's recovery.

A break rolls one of four outcomes:

| Outcome   | Toll       | Stability | Output afterwards |
| --------- | ---------- | --------- | ----------------- |
| Peaceful  | none       | -15       | unchanged         |
| Unrest    | 5% to 10%  | -25       | x0.9 for 2 years  |
| Civil war | 15% to 30% | -40       | x0.75 for 4 years |
| Collapse  | 40% to 70% | -60       | x0.5 for 8 years  |

Which one depends only on the society: hunger, how long the pressure has built,
stability, the share holding weapon skills, the share holding Law or Administration,
turnout, and whether a cataclysm or a new era is recent. It never depends on which
structure is breaking or which way the society was swinging; the severity functions are
not told either.

The dead are chosen by the same survival scoring as any die-off. The toll is held so that
everything that killed in the year stays under the stacking cap. A break neither starts
nor uses up the lockout after a cataclysm.

A break lands in whichever of the structure's listed landings is nearest on the scales; a
collapse lands in the first of its collapse landings the era allows. The scales then move
most of the way to the new structure's position.

## What is published

`year_results.summary.politics`: the structure, the three scales, turnout, the strain's
level and cause, the public readings, and any change (what replaced what, how it ended,
the deaths, and which factors made it worse or eased it). Never a chance, a roll, a
severity score, a date, or anything one player did.

`GET /api/world/dashboard` returns the same under `politics`, with each structure's
strengths and costs in plain words. The year in review explains a change in sentences
(`packages/db/src/explain.ts`).

## Balance

`packages/rules/src/politics-test-support.ts` plays politics-only worlds: societies whose
leanings wander evenly between the ends of each scale, through the eras. It stands in for
the balance simulator (part 40) until the whole game can be played end to end. Over 120
worlds of 560 years the tests require that:

- every structure is reached;
- once all exist, each holds between 3% and 22% of the years (an even split is 10%);
- every structure is left in at least two directions;
- peaceful handovers are the most common outcome, then unrest, then civil war, and a
  collapse is under 5% of breaks;
- worlds whose societies all lean the opposite way break as often.

Measured with the starting values over 300 worlds: one break about every 60 years, ending
61% peaceful, 27% unrest, 11% civil war, 1% collapse.
