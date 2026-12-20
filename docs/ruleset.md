# Ruleset and seeded randomness

Every tunable number in the game lives in a **ruleset**: a versioned document stored in the
`ruleset_versions` table. Formulas never contain numbers. They are handed the active ruleset
and read from it, so balance can be changed without changing code.

Every random roll comes from a **seeded generator**, so a resolved year can be replayed and
will come out exactly the same.

## Where things live

| Thing                               | Location                                    |
| ----------------------------------- | ------------------------------------------- |
| Shape of a ruleset, with validation | `packages/rules/src/ruleset/schema.ts`      |
| Starting values                     | `packages/rules/src/ruleset-defaults.ts`    |
| Seeded generator                    | `packages/rules/src/rng.ts`                 |
| Loader, publisher and upgrade       | `packages/db/src/ruleset.ts`                |
| Commands                            | `pnpm ruleset:show`, `pnpm ruleset:publish` |

## Units

Units are part of the contract, to rule out factor-of-100 mistakes.

- A **chance** or a **share** is a fraction from 0 to 1. Write 0.8 percent as `0.008`, never
  `0.8`. Validation rejects anything above 1.
- A **toll** is the share of the living population that dies, from 0 to 1.
- A **modifier** or **multiplier** multiplies a risk. 1 means no effect.
- Durations are whole **days** or whole **years**. One day of real time is one game year.
- **Food** and **knowledge** are plain amounts.

## Parameters

"Design" means the value comes from the design document. "Placeholder" means the design gives
no number and one was chosen only so the game can run; these need a decision or a balance pass.

### turn

| Parameter       | Default | Unit   | Source | Meaning                                               |
| --------------- | ------- | ------ | ------ | ----------------------------------------------------- |
| `defaultAction` | `work`  | action | Design | Played when a player submits nothing by the deadline. |

### risk

| Parameter              | Default | Unit       | Source | Meaning                                                         |
| ---------------------- | ------- | ---------- | ------ | --------------------------------------------------------------- |
| `missedTurnMultiplier` | 2       | multiplier | Design | Risk is multiplied by this for each consecutive missed turn.    |
| `sicknessBaseChance`   | 0.01    | chance     | Design | Chance of fatal sickness on the first missed turn.              |
| `probabilityCap`       | 0.9     | chance     | Design | No chance of death rises above this, so death is never certain. |
| `restRiskModifier`     | 0.6     | multiplier | Plan   | Multiplies personal risk for a character who rested.            |
| `exploreRiskModifier`  | 1.15    | multiplier | Plan   | Multiplies personal risk for a character who explored.          |

### cataclysm

| Parameter                                  | Default        | Unit       | Source                      | Meaning                                                                                               |
| ------------------------------------------ | -------------- | ---------- | --------------------------- | ----------------------------------------------------------------------------------------------------- |
| `dailyChance`                              | 0.008          | chance     | Design                      | Chance per day that a cataclysm strikes.                                                              |
| `lockoutDays`                              | 30             | years      | Design                      | After a cataclysm in year Y, none can strike in Y+1 to Y+29. Year Y+30 is open again.                 |
| `indiscriminateShare`                      | 0.5            | share      | Placeholder                 | The weight of luck in who a cataclysm takes. Each one draws how indiscriminate it is, averaging this. |
| `tiers.*.effectYearsMin`, `effectYearsMax` | 1–1, 2–4, 5–8  | years      | Design (8 is a placeholder) | Years after the cataclysm in which food output is reduced, for minor, major and extinction-level.     |
| `tiers.*.outputMultiplier`                 | 0.8, 0.65, 0.5 | multiplier | Placeholder                 | What food output is multiplied by in those years.                                                     |
| `tiers.minor.share`                        | 0.7            | share      | Design                      | Share of cataclysms that are minor.                                                                   |
| `tiers.minor.tollMin`                      | 0.05           | toll       | Design                      |                                                                                                       |
| `tiers.minor.tollMax`                      | 0.1            | toll       | Design                      |                                                                                                       |
| `tiers.major.share`                        | 0.25           | share      | Design                      | Share of cataclysms that are major.                                                                   |
| `tiers.major.tollMin`                      | 0.15           | toll       | Design                      |                                                                                                       |
| `tiers.major.tollMax`                      | 0.3            | toll       | Design                      |                                                                                                       |
| `tiers.extinction.tollMin`                 | 0.4            | toll       | Design                      |                                                                                                       |
| `tiers.extinction.tollMax`                 | 0.7            | toll       | Design                      |                                                                                                       |

Extinction-level events have no share of their own: they take whatever minor and major leave,
which is 0.05 with the defaults. The two shares together cannot exceed 1.

### windfall

| Parameter     | Default | Unit   | Source | Meaning                       |
| ------------- | ------- | ------ | ------ | ----------------------------- |
| `dailyChance` | 0.015   | chance | Design | Chance per day of a windfall. |

The rest of `windfall` (the weights of the six kinds, and each kind's size and length) is
described in `docs/windfalls.md`. The golden age's weight is the lowest by design; the
other weights and sizes are placeholders.

The event catalogue under `cataclysm.events`, with `cataclysm.mitigation`,
`cataclysm.warnedTollReduction` and `cataclysm.strangeLightsChance`, is described in
`docs/cataclysm-events.md`. All of those are placeholders.

### chronicle and hall

| Parameter                        | Value | Meaning                                                               |
| -------------------------------- | ----- | --------------------------------------------------------------------- |
| `chronicle.monumentThreshold`    | 0.25  | An event taking more than this share of the living leaves a monument. |
| `hall.thousandYear.year`         | 1000  | The year a world must reach for the thousand-year record.             |
| `hall.thousandYear.planetsAlive` | 3     | And the planets it must have alive then.                              |

### foresight

What a right guess is worth to someone waiting to be born, as a **share of the line**, so
that it is worth as much in a line of thirty thousand as in a line of thirty. Placeholders.

| Parameter                        | Value | Meaning                                                         |
| -------------------------------- | ----- | --------------------------------------------------------------- |
| `foresight.perYearPrediction`    | 0.01  | Share of the line for a right guess about the year being lived. |
| `foresight.perTenYearPrediction` | 0.03  | Share for a right guess about the years ahead.                  |
| `foresight.capPerLife`           | 0.2   | The most of the line one wait can gain.                         |
| `foresight.eraWindowYears`       | 10    | Years a guess about the years ahead covers, counting its own.   |

A share becomes places against the line as it stands, rounded, but never to nothing: any
foresight at all is worth at least one place, so a right guess always shows in a short line.

### terrain and regions

The land. Described in full in `docs/regions.md`. Every value is a placeholder.

| Parameter                        | Value      | Meaning                                                           |
| -------------------------------- | ---------- | ----------------------------------------------------------------- |
| `terrain.<type>.weight`          | 3, 2, 2, 2 | How likely a region is to be this terrain.                        |
| `terrain.<type>.foodYield`       | 0.75 to 1  | What food from Work is multiplied by there.                       |
| `terrain.<type>.tradeBonus`      | 1 or 1.25  | A trader's extra there.                                           |
| `terrain.<type>.herdingBonus`    | 1 or 1.5   | A herder's extra there.                                           |
| `terrain.<type>.room`            | 0.5 to 1   | How many it holds, as a share of what the homeland holds.         |
| `terrain.<type>.hazards.<event>` | 0 to 3     | How readily a cataclysm strikes it. 0: never. Not named: 1.       |
| `regions.max`                    | 8          | The most regions a world can have, the homeland included.         |
| `regions.maxOpenedPerYear`       | 1          | The most that open in one year.                                   |
| `regions.tradeUnlockShare`       | 0.05       | Share of the living holding Trade before regions share one store. |
| `regions.majorSpread`            | 2          | Neighbours a major cataclysm also strikes, at most.               |
| `regions.disasterMemoryYears`    | 10         | How far back a region's recent disasters are shown.               |

### projectDefinitions

Shared projects: what each takes to build, how they are kept up, and what each gives.
Described in full in `docs/projects.md`. Every value is a placeholder.

| Parameter                       | Value     | Meaning                                                                |
| ------------------------------- | --------- | ---------------------------------------------------------------------- |
| `goldToLabour`                  | 1         | Labour one gold buys when donated.                                     |
| `minBuilderShare`               | 0.03      | Share of the living who must be builders to keep finished projects up. |
| `decayStep`, `recoveryStep`     | 0.1, 0.2  | Strength lost in a year without enough builders, and regained with.    |
| `destroyChance.minor`, `.major` | 0.15, 0.4 | Chance a project in a struck region is destroyed.                      |
| `colonyShipMultiplier`          | 1.5       | Each Colony ship needs this many times the labour of the last.         |
| `labourFloor`                   | 20        | Projects are sized for at least this many people.                      |
| `types.<type>.eraAvailable`     | by type   | The era, by number, in which it opens.                                 |
| `types.<type>.labourPerPerson`  | 0.5 to 3  | Years of labour for each person alive when it opens.                   |
| `types.<type>.minBuilderShare`  | unset     | The type's own builder share, when it differs.                         |
| `benefits.*`                    | by name   | What each finished project changes.                                    |

### situation and dilemma

| Parameter                  | Value   | Unit   | Source      | Meaning                                                                 |
| -------------------------- | ------- | ------ | ----------- | ----------------------------------------------------------------------- |
| `situation.weights.*`      | 1, 1, 1 | weight | Design      | Weights of a quiet year, a condition and a dilemma: about a third each. |
| `situation.noRepeatWindow` | 1       | cards  | Design      | The last this many cards of a kind are not dealt again.                 |
| `dilemma.effectYears`      | 5       | years  | Placeholder | How long a dilemma's change to the land and to plague risk lasts.       |

`attrition.severeFrom` (2) is where a risk level reads "Severe": the trigger's measure at
twice the point where it reads "High". See `docs/situations.md`.

### attrition

| Parameter                       | Default   | Unit       | Source      | Meaning                                                                                   |
| ------------------------------- | --------- | ---------- | ----------- | ----------------------------------------------------------------------------------------- |
| `luckMin`                       | 0.6       | multiplier | Design      | The expected toll is multiplied by a luck roll in this range.                             |
| `luckMax`                       | 1.4       | multiplier | Design      |                                                                                           |
| `stackingCap`                   | 0.75      | toll       | Design      | Most that stacked triggers can remove in one year.                                        |
| `transitionTollMin`             | 0.15      | toll       | Design      | Expected toll of an era transition.                                                       |
| `transitionTollMax`             | 0.4       | toll       | Design      |                                                                                           |
| `otherTollMin`                  | 0.05      | toll       | Design      | Expected toll of any other trigger.                                                       |
| `otherTollMax`                  | 0.2       | toll       | Design      |                                                                                           |
| `spaceTransitionTollMin`        | 0.3       | toll       | Design      | Expected toll of an era transition from the space eras on.                                |
| `spaceTransitionTollMax`        | 0.6       | toll       | Design      |                                                                                           |
| `earlyErasUntil`                | 5         | era        | Placeholder | Eras up to this one use the lower transition range.                                       |
| `spaceErasFrom`                 | 12        | era        | Placeholder | Eras from this one use the space range; between, the range is interpolated.               |
| `severityMidpoint`              | 1         | imbalance  | Placeholder | Imbalance at which a trigger's toll is halfway between its min and max.                   |
| `triggers.<trigger>.baseChance` | see below | chance     | Placeholder | Chance a trigger fires in a year when its imbalance is just above zero.                   |
| `triggers.<trigger>.growth`     | see below | chance     | Placeholder | Added chance per unit of imbalance.                                                       |
| `triggers.<trigger>.maxChance`  | see below | chance     | Placeholder | Most chance the trigger can have in a year.                                               |
| `foodShortageYears`             | 1         | years      | Placeholder | Food in store below this many years of eating is a shortage.                              |
| `foodSurplusYears`              | 4         | years      | Placeholder | Food in store above this many years is a surplus (idle hands, quarrels).                  |
| `stabilityFloor`                | 50        | stability  | Placeholder | Stability below this is unrest.                                                           |
| `starvationShare`               | 0.33      | share      | Placeholder | Hunger kills: this times the share of food missing is the share of the living who starve. |
| `starvationCap`                 | 0.5       | share      | Placeholder | Most of the living starvation can take in a year.                                         |
| `leanStoreWeight`               | 0.25      | imbalance  | Placeholder | Famine risk from an empty store when nobody went hungry. A warning, not a famine.         |
| `famineWeight`                  | 3         | imbalance  | Placeholder | Famine risk per share of food missing: a 30% shortfall is 0.9.                            |
| `densityLimit`                  | 1         | share      | Placeholder | Living above this share of what the land holds is crowding.                               |
| `elevatedFrom`                  | 0.25      | imbalance  | Placeholder | Imbalance at which a warning sign shows as elevated.                                      |
| `highFrom`                      | 1         | imbalance  | Placeholder | Imbalance at which a warning sign shows as high.                                          |

Trigger chances (base, growth, max): `era_transition` 0.1, 0.15, 0.6;
`skill_out_of_band` 0.05, 0.15, 0.5; `food_shortage_or_surplus` 0.05, 0.5, 0.9; `density`
0.05, 0.2, 0.5; `low_stability` 0.05, 0.25, 0.6. Every trigger is rolled every year from its
own seeded stream; a trigger with no imbalance cannot fire. The tolls of fired triggers add
up, capped at `stackingCap`, then a luck roll between `luckMin` and `luckMax` scales the
total. Who dies is chosen by the survival scoring with cause `attrition`. The era and skill
triggers stay at zero until eras (part 43) and skills (parts 22 to 26) exist.

### risk

| Parameter          | Default | Unit   | Source      | Meaning                                                                       |
| ------------------ | ------- | ------ | ----------- | ----------------------------------------------------------------------------- |
| `probabilityFloor` | 0.001   | chance | Placeholder | Least chance of death anyone has when a die-off strikes. Nobody is ever safe. |

### births

| Parameter             | Default       | Unit       | Source      | Meaning                                                                                       |
| --------------------- | ------------- | ---------- | ----------- | --------------------------------------------------------------------------------------------- |
| `yearlyRate`          | 0.05          | share      | Design      | Births per year as a share of the living population, rounded up.                              |
| `childhoodYears`      | 3             | years      | Design      | Years after birth before a character can learn a skill.                                       |
| `minBirths`           | 1             | characters | Design      | Births in a year when too few are living for the rate to give even one (fewer than 20).       |
| `foundingBand`        | 20            | characters | Placeholder | Born at once into a world with nobody living. 0 switches it off, leaving `minBirths`.         |
| `shortfallBirthShare` | 0             | share      | Placeholder | Births in a year the food ran short, as a share of normal. 0: none.                           |
| `unrestBirthShare`    | 0.5           | share      | Placeholder | Births while stability is below 50, as a share of normal, rounded up.                         |
| `openBelow`           | 20            | characters | Design      | While fewer than this are living, nobody waits (see below). 0 switches it off.                |
| `queueShare`          | 0.1           | share      | Design      | Share of the queue born each year on top of the yearly rate. 0 switches it off.               |
| `maxGrowthRate`       | 0.25          | share      | Design      | Most births in a year as a share of the living. The yearly rate is always allowed in full.    |
| `newAgeMultiplier`    | 3             | times      | Design      | Births, and the growth ceiling, in the first years of a new era are multiplied by this.       |
| `newAgeYears`         | 1             | years      | Design      | How long a new age's baby boom lasts. 0 switches it off.                                      |
| `maxBirthsPerYear`    | 100000        | characters | Placeholder | Most births in any one year, however large the world. Set from load tests.                    |
| `populationCapByEra`  | `{"1": 1000}` | characters | Placeholder | Most that may be alive at once, by era number. An era with no entry uses the nearest earlier. |

Births in a year are worked out in this order:

1. **The yearly rate:** `yearlyRate` times the living, rounded up; `minBirths` when that is
   under one; `foundingBand` when nobody is living.
2. **Plus the queue boost:** `queueShare` of the queue, rounded up, so a long line clears
   faster than a short one.
3. **Times the new-age boom:** `newAgeMultiplier` in the first `newAgeYears` years of a new
   era (never era 1). The first year of an era is the year after the first result that
   recorded it.
4. **No more than the growth ceiling:** `maxGrowthRate` of the living, rounded up (also
   multiplied in a new age), and never less than step 1. The world grows by at most a
   quarter a day, so newcomers never swamp it.
5. **No more than `maxBirthsPerYear`**, however large the world and its queue.
6. **At least enough to reach `openBelow`** while fewer than that are living.
7. **Never more than the room under the cap, or the length of the queue.** The cap is read
   from `populationCapByEra` only, so it never falls when people die. A full world only
   replaces its dead.

Some numbers with the defaults and room under the cap:

| Living    | Waiting   | Births  | Why                                             |
| --------- | --------- | ------- | ----------------------------------------------- |
| 200       | 500       | 50      | 10 from the rate, 50 from the queue: ceiling 50 |
| 100       | 5,000     | 25      | 505 wanted, held to a quarter of the living     |
| 200       | 500       | 150     | The same, in the first year of a new age        |
| 1,000,000 | 3,000,000 | 100,000 | 350,000 wanted, ceiling 250,000, most a year    |

**No waiting in a small world (`openBelow`).** While fewer than `openBelow` (20) are
living, nobody waits. Each year's births take enough of the queue to bring the living up to
20, and between years a queued player is born the moment they ask: a new player when they
name their lineage, a player whose character died from the waiting screen, after it has
shown how their last life ended. Such a birth counts as born at the last midnight, so it
has the same age and first turn as that night's births. It takes the resolver's lock, so it
never crosses a resolution and two players can never both take the last place. From 20
living, births follow the yearly rate as designed.

**Only while the world is young.** The open door lasts until the world first reaches 20
living. After that, a fall below 20 is a crisis: births follow the yearly rate (at least
`minBirths`), the queue waits, and recovery is slow. The peak is the most ever alive at the
end of a year, or living now if higher.

`foundingBand` is not in the design. Without it a new world would admit one player a day, and
a few hundred sign-ups would wait months. Twenty is a starting guess: tune it, or set it to 0.

### world

| Parameter          | Default        | Unit       | Source      | Meaning                                    |
| ------------------ | -------------- | ---------- | ----------- | ------------------------------------------ |
| `homelandTerrain`  | `river_valley` | terrain    | Placeholder | Terrain of the region a world starts with. |
| `homelandCapacity` | 150            | characters | Placeholder | How many characters the homeland holds.    |

### gold

| Parameter        | Default | Unit | Source | Meaning                                                                        |
| ---------------- | ------- | ---- | ------ | ------------------------------------------------------------------------------ |
| `survivorPay`    | 1       | gold | Design | Gold paid to each eligible character still alive when a year ends.             |
| `paidFromEra`    | 2       | era  | Design | The first era in which gold is earned. In the Stone Age nobody earns any gold. |
| `discoveryPay`   | 10      | gold | Design | For a discovery made by exploring.                                             |
| `goalPay`        | 5       | gold | Design | For completing a personal goal.                                                |
| `deficitWorkPay` | 1       | gold | Design | Extra for Work in a year that grew less food than it needed.                   |
| `commonGoodPay`  | 1       | gold | Design | Extra for answering a dilemma for the common good, when that side carries.     |

Gold is paid to those alive when the year ends, from `paidFromEra` on. A year spent resting
earns nothing for the year and no bonus; a goal completed in it is still paid. A missed
turn's default Work is paid as Work. Before `paidFromEra` nothing at all is paid: a
discovery or a goal still counts for the lineage's record, without gold. Every movement is
a row in `gold_entries`, and a character's balance is always the sum of their rows.

What a skill costs is in the skill catalogue, not here: see `docs/skills-catalogue.md`.

### skills

| Parameter             | Default | Unit  | Source      | Meaning                                                                     |
| --------------------- | ------- | ----- | ----------- | --------------------------------------------------------------------------- |
| `maxUpgradeLevel`     | 2       | count | Design      | How many times a skill can be upgraded after it is learned.                 |
| `oldEraOutputPenalty` | 0.25    | share | Placeholder | Output a skill loses once the world is in a later era than the skill's own. |

### explore

| Parameter              | Default | Unit       | Source      | Meaning                                                            |
| ---------------------- | ------- | ---------- | ----------- | ------------------------------------------------------------------ |
| `regionShare`          | 0.25    | share      | Placeholder | Share of discoveries that find land, when there is land to find.   |
| `clearSkiesMultiplier` | 2       | multiplier | Design      | What the Clear skies condition multiplies the discovery chance by. |

The discovery chance itself, the food an explorer uses and the knowledge a discovery adds
are under `stoneAge`.

### adoption

| Parameter     | Default | Unit      | Source      | Meaning                                                               |
| ------------- | ------- | --------- | ----------- | --------------------------------------------------------------------- |
| `belowWeight` | 5       | imbalance | Placeholder | Added risk per share of the living a skill is short of its safe band. |
| `aboveWeight` | 5       | imbalance | Placeholder | Added risk per share of the living a skill is over its safe band.     |
| `cap`         | 3       | imbalance | Placeholder | Most that all skills outside their bands can add together.            |

The total is the imbalance of the `skill_out_of_band` attrition trigger. Farming at 68%
against a band that ends at 60% is 0.08 x 5 = 0.4: elevated.

### titles

A list of `{ title, field, threshold }`. A lineage earns a title, once, the first year its
record's `field` reaches `threshold`. Fields: `lives`, `longestLife`, `erasWitnessed`,
`dieOffsSurvived`, `goalsCompleted`, `discoveries`, `projectsContributed`. The starting
list (all placeholders): Returning (5 lives), Many-lived (20), Elder (longest life 25),
Ancient (60), Witness of ages (3 eras), Survivor (3 die-offs), Unbroken (10), Purposeful
(5 goals), Pathfinder (1 discovery), Great discoverer (5), Builder (1 project), Master
builder (5).

### politics

Political structures: nobody chooses one. Three scales move with what everyone does, the
structure is wherever they sit, and a strained structure can break. Every value is a
placeholder. `docs/politics.md` explains the rules and lists the structures themselves,
which are data in `packages/rules/src/politics/catalogue.ts`.

| Parameter              | Default | Unit   | Meaning                                                                              |
| ---------------------- | ------- | ------ | ------------------------------------------------------------------------------------ |
| `snapsFromEra`         | 2       | era    | First era in which strain builds and a structure can break. Before it, nothing does. |
| `minPeople`            | 2       | people | Fewest living for the scales to move at all.                                         |
| `inertia`              | 0.1     | share  | How far a scale moves toward what players did, each year.                            |
| `centreWeight`         | 0.5     | weight | How strongly the structure's own position pulls, against the signals' weights.       |
| `driftPerYear`         | 0.02    | scale  | How far a structure's own rewards push a scale each year.                            |
| `turnoutDriftWeight`   | 1       | factor | Drift is multiplied by 1 + this x the share who did not turn up.                     |
| `sizeDriftMax`         | 2       | factor | The most a population-driven drift is multiplied by.                                 |
| `comfortSize`          | 150     | people | The population a tribal council holds together comfortably.                          |
| `sizeRecoveryFloor`    | 0.5     | share  | The least of its recovery a size-strained structure keeps.                           |
| `topShareOf`           | 0.1     | share  | The share of the living counted as "the few" when measuring who holds the gold.      |
| `hoardGold`            | 15      | gold   | Gold held at or above this counts as hoarded.                                        |
| `switchMargin`         | 0.15    | scale  | How much nearer another structure must be before a society drifts into it.           |
| `tolerance`            | 0.6     | scale  | How far a scale may sit from the structure's position before strain begins.          |
| `strainSpan`           | 0.6     | scale  | How much further takes strain from nothing to full.                                  |
| `extremeFrom`          | 0.85    | scale  | A scale this close to either end strains any structure.                              |
| `outdatedStrain`       | 0.5     | strain | The least strain on a structure the age has left behind.                             |
| `strainRecoveryWeight` | 1       | share  | The share of stability's recovery that full strain removes.                          |
| `elevatedFrom`         | 0.2     | strain | Strain shown as elevated from here.                                                  |
| `highFrom`             | 0.6     | strain | Strain shown as high from here. Also the line for "made worse by" in the review.     |
| `gentleStabilityCost`  | 10      | points | Stability lost when one structure drifts gently into another.                        |

`signals`: one entry per signal, each `{ neutral, weight }`. `neutral` is the share that
pushes neither way; above it the signal pushes its scale one way and below it the other.

| Signal         | Scale   | A high share pushes toward | Neutral | Weight | Read when                        |
| -------------- | ------- | -------------------------- | ------- | ------ | -------------------------------- |
| `goldTopShare` | power   | concentrated               | 0.4     | 1      | any gold exists                  |
| `skillGap`     | power   | concentrated               | 0.06    | 1      | a skill can be learned           |
| `learning`     | power   | dispersed                  | 0.05    | 0.5    | a skill can be learned           |
| `building`     | economy | collective                 | 0.1     | 1      | a shared project is open         |
| `commonGood`   | economy | collective                 | 0.5     | 1      | the year had a dilemma           |
| `resting`      | economy | individual                 | 0.15    | 1      | anyone submitted                 |
| `hoarding`     | economy | individual                 | 0.3     | 1      | gold is being paid               |
| `orderSkills`  | rule    | ordered                    | 0.25    | 1      | an organiser or protector exists |
| `roaming`      | rule    | free                       | 0.2     | 1      | anyone submitted                 |
| `variety`      | rule    | free                       | 0.5     | 0.5    | there is more than one skill     |

`ruler`: `generationYears` 20, `outputMin` 0.85, `outputMax` 1.1. Where a structure has a
ruler, one is rolled each generation and output is multiplied by their ability.

`snap`: a strained structure's yearly chance of breaking is `baseChance` (0.01) +
`growth` (0.2) x strain, at most `maxChance` (0.5). `resetShare` (0.7) is how far the
scales move to the new structure's position after a break.

`severity`: what decides how a break ends. The weights (`hungerWeight` 1, `pressureWeight`
1, `instabilityWeight` 1, `weaponsWeight` 1, `timingWeight` 0.5) are added up against
`fullAt` (2.5); `institutionsCalm` (0.3) and `turnoutCalm` (0.15) are the shares that
strong institutions and full turnout remove. `luckShare` (0.3) is how much of the outcome
is luck. `thinStoreWeight` 0.5, `pressureYearsFull` 20, `weaponsFull` 0.2,
`institutionsFull` 0.15, `recentCataclysmYears` 10, `newEraYears` 10 scale the factors.
The outcome lines are `unrestFrom` 0.45, `civilWarFrom` 0.6, `collapseFrom` 0.8.

`outcomes`: for each of `peaceful`, `unrest`, `civil_war` and `collapse`: `tollMin` and
`tollMax` (0; 0.05 to 0.1; 0.15 to 0.3; 0.4 to 0.7), `stabilityCost` (15, 25, 40, 60),
`outputMultiplier` (1, 0.9, 0.75, 0.5) and `effectYears` (1, 2, 4, 8).

### The size of a world opened after a wipe-out

Not a parameter, but it changes what three of them mean. When a world is wiped out and the
next one opens, it is sized for the human lineages then in the game (`worlds.sized_for`),
so that all of them can get back in:

- The population cap in every era is the larger of `births.populationCapByEra` and that number.
- `world.homelandCapacity` and `politics.comfortSize` are multiplied by that number divided
  by the first era's cap, when that is more than 1, so a large world is no more crowded or
  strained than an ordinary one at the same stage.

The pace of births is unchanged: the founding band on the first night, then at most
`births.maxGrowthRate` more each year, and never more than `births.maxBirthsPerYear`.
Computer-run lineages are not counted. The first world, and any world sized for fewer
people than the first era's cap, is the ordinary size.

### bots

Computer-run lineages that fill out a world while few people are playing. They make no
decisions: each year each one plays a living human's turn. See `docs/bots.md`.

| Parameter      | Default | Unit     | Meaning                                                                              |
| -------------- | ------- | -------- | ------------------------------------------------------------------------------------ |
| `enabled`      | true    | yes/no   | False: none are created, and any that exist are removed when the next year resolves. |
| `perHuman`     | 20      | lineages | How many are added for each human lineage.                                           |
| `minTotal`     | 100     | lineages | The smallest a world with at least one human is filled out to, humans included.      |
| `maxTotal`     | 10000   | lineages | Humans and computer-run lineages together never exceed this.                         |
| `yearlyGrowth` | 0.1     | share    | The most added in one year, as a share of every lineage already in the game.         |
| `minPerYear`   | 2       | lineages | Added in a year regardless, while more are wanted.                                   |

### eras

How eras are entered, how their transitions end and how they are lost. The numbers that
belong to one era each (knowledge target, gateway share, minimum years, floor, die-off
size) are not here: they are the era table, in `docs/era-tuning.md`.

| Parameter                     | Default | Unit       | Meaning                                                                                 |
| ----------------------------- | ------- | ---------- | --------------------------------------------------------------------------------------- |
| `transition.firstYear`        | 2       | year       | The first year of a transition in which its die-off can come. The era begins in year 1. |
| `transition.baseChance`       | 0.14    | chance     | The chance in that first year.                                                          |
| `transition.growthPerYear`    | 0.06    | chance     | Added to the chance each year after.                                                    |
| `transition.certainFromYear`  | 10      | year       | From this year it comes without fail. Must be after `firstYear`.                        |
| `transition.outputMultiplier` | 1.25    | multiplier | What everyone's output is multiplied by while a transition lasts.                       |
| `transition.syncWindowYears`  | 2       | years      | Holders who took up the gateway skill within this many years count as "together".       |
| `transition.syncWeight`       | 1       | weight     | The weight of synchrony in how large the die-off is.                                    |
| `transition.ruleWeight`       | 1       | weight     | The weight of the era's own rule.                                                       |
| `regression.yearsBelowFloor`  | 5       | years      | Years in a row below the era's floor that bring a fall of one era.                      |
| `regression.knowledgeLoss`    | 0.5     | share      | Knowledge lost in a fall without a Library.                                             |
| `regression.reclimbMinYears`  | 5       | years      | The minimum years before an era held before can be regained.                            |
| `risk.elevatedFrom`           | 0.25    | severity   | From here the transition's risk reads "elevated".                                       |
| `risk.highFrom`               | 0.5     | severity   | "high".                                                                                 |
| `risk.severeFrom`             | 0.75    | severity   | "severe".                                                                               |

While a transition lasts, births also run at the new-age rate (`births.newAgeMultiplier`).
The transition's die-off takes its chance and size from here and the era table, not from
`attrition.triggers.era_transition` or `attrition.transitionTollMin` and `Max`, which are
no longer read for it.

### collapse

When too few are left to keep a civilization going, it ends: nobody survives, the world
closes and everyone begins again in a new world's Stone Age. The line is a share of the
most alive at the end of any recent year, so it measures sudden loss, not slow decline.

| Parameter     | Default | Unit   | Meaning                                                                  |
| ------------- | ------- | ------ | ------------------------------------------------------------------------ |
| `fromEra`     | 2       | era    | The first era with a collapse line. The Stone Age has none.              |
| `baseShare`   | 0.45    | share  | The line in that era, as a share of the recent peak.                     |
| `sharePerEra` | 0.005   | share  | Added for each era after. Interstellar's line is 51.5%.                  |
| `windowYears` | 10      | years  | How many recent years the peak is taken over.                            |
| `minPeak`     | 20      | people | A civilization whose recent peak is below this cannot collapse this way. |

`baseShare` is the main dial for how hard the whole game is. With the default bots, 0.45
lets about half of worlds reach the Present and about 1 in 250 reach Interstellar; 0.5 lets
about a third reach the Present and almost none reach Interstellar. Because every era's
transition die-off is larger than the last, the same line is harder to stay above each era.
Tune it with `simulate sweep --param collapse.baseShare` (see `docs/balance-simulator.md`).

### transitionRules

The thresholds inside each era's own imbalance rule. What each rule measures is in
`docs/transition-rules.md`.

| Parameter                              | Default | Meaning                                                                   |
| -------------------------------------- | ------- | ------------------------------------------------------------------------- |
| `stoneAge.smallBand`                   | 30      | Below this many people a band is small. Scaled with the world.            |
| `stoneAge.bufferYears`                 | 1       | Years of food in store that count as a buffer.                            |
| `stoneAge.threshold`                   | 0.5     | The factor a small band with no buffer in a lean year must exceed.        |
| `agricultural.hunterFloor`             | 0.2     | Herding and hunting together below this share is too few.                 |
| `agricultural.failedHarvestMultiplier` | 3       | What the toll is multiplied by when the harvest fails on top.             |
| `bronzeAge.producerFloor`              | 0.4     | Producers below this share is too few.                                    |
| `ironAge.warfareFull`                  | 0.4     | The share of Warfare at which the rule reads its worst.                   |
| `classical.adminBase`                  | 0.05    | Administration and Law needed in an empty land.                           |
| `classical.adminPerFullness`           | 0.1     | Added as the land fills, up to its cap.                                   |
| `medieval.medicineFloor`               | 0.05    | Medicine below this share is too thin.                                    |
| `medieval.densityHigh`                 | 0.8     | People per place the land can hold at which crowding counts in full.      |
| `renaissance.navigatorsLimit`          | 0.3     | Navigation above this share brings new diseases home.                     |
| `renaissance.bubbleWeight`             | 0.5     | The weight of a banking bubble in the rule.                               |
| `renaissance.diseaseWeight`            | 0.5     | The weight of new diseases.                                               |
| `industrial.industryLimit`             | 0.5     | Manufacturing and Mining together above this share pollute.               |
| `industrial.publicHealthFloor`         | 0.05    | Public health below this share leaves slums.                              |
| `industrial.densityHigh`               | 0.8     | As for the Medieval rule.                                                 |
| `modern.warfareFull`                   | 0.2     | The share of Warfare at which total war is at its worst.                  |
| `modern.nuclearFull`                   | 0.1     | The share of Nuclear physics, likewise.                                   |
| `modern.tollMultiplier`                | 2       | What the toll is multiplied by at its worst. The largest of any era.      |
| `information.allRegions`               | true    | Whether a crash is flagged as reaching every region.                      |
| `present.industryFromEra`              | 8       | The era from which industrial output starts adding up.                    |
| `present.climateFull`                  | 30      | The accumulated industry at which climate stress is at its worst.         |
| `present.renewableOffset`              | 1       | How much one holder of a clean skill takes back, against one of industry. |
| `nearFuture.producerFloor`             | 0.3     | Producers below this share is too few.                                    |
| `nearFuture.foodSkillLossFrom`         | 0.5     | The factor from which the loss of food-growing knowledge is flagged.      |
| `interplanetary.offWorldFull`          | 0.5     | The share living off-world at which supply lines are fully exposed.       |
| `interplanetary.ecosystemsFloor`       | 0.1     | Closed ecosystems below this share cannot keep them alive.                |
| `solar.settlementsSafe`                | 4       | Settled worlds at which nothing rests on one of them.                     |
| `interstellar.governanceFloor`         | 0.05    | Planetary governance below this share cannot hold the ships together.     |
| `interstellar.shipsFull`               | 10      | Ships away at which fragmentation is at its worst.                        |

### survival

| Parameter             | Default | Unit  | Source      | Meaning                                                  |
| --------------------- | ------- | ----- | ----------- | -------------------------------------------------------- |
| `resilienceWeight`    | 0.2     | share | Placeholder | Protection from a character's resilience at its highest. |
| `levelWeight`         | 0.15    | share | Placeholder | Protection from a skill at its highest level.            |
| `relevanceBonus`      | 0.15    | share | Placeholder | Protection from a skill that is relevant to the cause.   |
| `attritionLuckWeight` | 0       | share | Placeholder | The weight of luck in who attrition takes.               |

Together these make a fully prepared character (a level 3 skill that is relevant to the
cause, no missed turn) half as likely to die as an unprepared worker, the design's "about
half". The formula and a worked example are in `packages/rules/README-survival.md`. The
rest and explore factors, the missed-turn base and the 0.90 cap are under `risk`.

### stability

| Parameter             | Default | Unit   | Source      | Meaning                                                                                                        |
| --------------------- | ------- | ------ | ----------- | -------------------------------------------------------------------------------------------------------------- |
| `max`                 | 100     | points | Placeholder | The highest stability can be, and where a new world starts.                                                    |
| `recoveryPerYear`     | 5       | points | Placeholder | Regained in a year without hunger.                                                                             |
| `shortfallPenalty`    | 40      | points | Placeholder | Lost in a year with none of the food needed. A part shortfall loses a part.                                    |
| `missedTurnPenalty`   | 40      | points | Placeholder | Lost in a year when every player missed their turn; the share above the tolerance counts.                      |
| `missedTurnTolerance` | 0.1     | share  | Placeholder | Share of players who may miss a turn without stability suffering.                                              |
| `crowdingPenalty`     | 20      | points | Placeholder | Lost per unit of crowding (1 is twice what the land holds). A lone homeland is measured against the era's cap. |
| `surplusPenalty`      | 10      | points | Placeholder | Lost per unit of surplus (1 is twice `foodSurplusYears` in store).                                             |

Stability recovers `recoveryPerYear` in every year without hunger, and the other pressures
are taken from that. A small pressure (a store a little over the line, a few missed turns)
is absorbed; a large one still pulls stability down. Before this, any pressure at all stopped
the recovery, so a full granary drained stability to nothing and it never came back.

### lineage

| Parameter      | Default                                  | Unit | Source      | Meaning                                                                               |
| -------------- | ---------------------------------------- | ---- | ----------- | ------------------------------------------------------------------------------------- |
| `blockedNames` | 15 names such as `admin` and `moderator` | list | Placeholder | Names no lineage may take. Matches the whole name or any one word of it, in any case. |

The starting list only covers names that would pass for the game or its staff. Add offensive
words before real players arrive, by publishing a new version.

### stoneAge

| Parameter                | Default | Unit      | Source            | Meaning                                                                                                   |
| ------------------------ | ------- | --------- | ----------------- | --------------------------------------------------------------------------------------------------------- |
| `workFood`               | 2       | food      | Placeholder       | Food from one character's year of Work.                                                                   |
| `restFood`               | 0.25    | food      | Placeholder       | Food from one character's year of Rest.                                                                   |
| `exploreFoodCost`        | 0.5     | food      | Placeholder       | Extra food one year of Explore uses up.                                                                   |
| `learnFoodCost`          | 0.5     | food      | Placeholder       | Extra food one year of Learn uses up.                                                                     |
| `buildFoodCost`          | 0.5     | food      | Placeholder       | Extra food one year of Build uses up.                                                                     |
| `exploreDiscoveryChance` | 0.035   | chance    | Balance simulator | Chance that one year of Explore makes a discovery.                                                        |
| `foodPerPerson`          | 1       | food      | Placeholder       | Food one character eats in a year.                                                                        |
| `knowledgePerDiscovery`  | 1       | knowledge | Placeholder       | Knowledge gained from one discovery.                                                                      |
| `reserveCapYears`        | 5       | years     | Placeholder       | Most food a region can keep, in years of what its people eat. More than this spoils.                      |
| `spoilFromYears`         | 2       | years     | Balance simulator | Food in store beyond this many years of eating starts to rot.                                             |
| `spoilShare`             | 0.3     | share     | Balance simulator | The share of that excess lost each year. With everyone working, a store settles a little over four years. |

## Tune these first

By the founder's order:

1. **Daily cataclysm chance**: `cataclysm.dailyChance`.
2. **Die-off sizes**: the `attrition.*Toll*` ranges, `attrition.stackingCap`, and the cataclysm
   tier tolls.
3. **Skill costs**: not in the ruleset yet. They arrive with the Gold and Skills parts.
4. **Missed-turn multiplier**: `risk.missedTurnMultiplier`.

The placeholders come next, because nothing in the design fixes them.

## Changing the numbers

A ruleset is never edited. A change is published as a new version, and the old version stays
in the table, so any past year can be replayed under the rules it was resolved with.

```sh
pnpm ruleset:show --out=ruleset.json      # save the active ruleset to a file
# edit ruleset.json
pnpm ruleset:publish ruleset.json --dry-run
pnpm ruleset:publish ruleset.json --notes="Halve the cataclysm chance for the playtest"
```

`ruleset:publish` validates the file first. If any field is missing, negative where it may not
be, out of range, or misspelled, it names every such field, exits with an error and writes
nothing. Otherwise it prints each changed field with its old and new value, inserts the next
version number, and makes it the only active version, all in one transaction. Publishing a
file identical to the active ruleset writes nothing.

**When a release changes a starting value.** A deploy adds any new parameter to the active
ruleset at its default, and never touches a value that is already there. So when a release
changes the starting value of an existing parameter, it lists the change in
`RULESET_RETUNES` (`packages/db/src/ruleset.ts`). On the next deploy the stored value is
moved, once, and only if it is still exactly the old starting value: a number tuned by hand
is left alone.

Both commands act on the database in `DATABASE_URL`. `pnpm ruleset:show --defaults` prints the
starting values built into the code, without a database.

## How a ruleset reaches the code

- **The year resolver** calls `loadActiveRuleset(db)` once, at the start of a tick, and passes
  the result to every step. One year is never resolved under two rulesets, even if a new
  version is published while the tick is running.
- **Request handling** calls `getActiveRuleset(db)`, which caches the ruleset for the life of
  the process. Each call makes one small query for the active version's id and re-validates
  only when it has changed, so a new version takes effect without a restart.

`GET /health` reports the active version as `ruleset.version`.

## The year result contract

Every `year_results.summary` records which rules produced it, under two fixed keys:

```json
{
  "ruleset": { "id": 7, "version": 3 },
  "rulesVersion": "0.1.0"
}
```

- `ruleset.id` and `ruleset.version` identify the `ruleset_versions` row used for that year.
- `rulesVersion` is `RULES_VERSION` from the rules engine: the version of the formulas.

The resolver adds them with `stampYearSummary(summary, activeRuleset)`. To replay a year, load
that ruleset version, use the world's seed and the year, and run the same rules version.

## Adding a parameter

When a part needs a new number:

1. Add it to the schema in `ruleset/schema.ts`, with its unit in a comment.
2. Add its starting value to `ruleset-defaults.ts`.
3. Document it in this file.

Nothing else is needed for existing databases. On the next deploy, the seed step sees that the
active ruleset lacks the new parameter and publishes a new version that keeps every stored
value and adds only what is missing, at its default. The version's notes list what was added.
It never overwrites a tuned value, and it refuses to guess: a stored ruleset that is invalid
for any other reason fails the deploy with the field named.

## Seeded randomness

```ts
import { rngFor } from "@civ/rules";

const rng = rngFor(world.seed, year, "cataclysm");
rng.next(); // a number from 0 up to, not including, 1
rng.int(1, 6); // a whole number from 1 to 6
rng.chance(0.008); // true 0.8 percent of the time
```

The generator is derived from three things: the world's seed, the year, and the name of the
step that is rolling.

- **Same inputs, same numbers.** Resolving a year again gives the same rolls.
- **One stream per step.** Each step name has its own stream. A roll added to the cataclysm
  step cannot change the outcome of births, and the order in which steps run does not matter.
- **One stream per character where it matters.** A step that rolls once per character should
  derive a generator per character, for example `rngFor(seed, year, "selection:" + id)`. Then a
  new player joining never changes anyone else's fate.

Rules:

- Never use `Math.random` or `Date.now` in the rules engine. Lint rejects both.
- Never seed from the clock or from a database id.
- Do not change the generator or the hash. A test pins their output; if it changes, old years
  can no longer be replayed.

The generator is sfc32, seeded from a 128-bit hash of `seed|year|stepName`.
