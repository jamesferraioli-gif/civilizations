# Cataclysm events

When a cataclysm strikes (see `docs/acceptance-cataclysm.md` for when and how big), the
game now picks which of eight events it is. The catalogue is
`packages/rules/src/year/cataclysm-events.ts`; the numbers are under `cataclysm.events`
in the ruleset.

## The eight

| Event           | From         | What it harms                                       | Softened by                               |
| --------------- | ------------ | --------------------------------------------------- | ----------------------------------------- |
| Megadrought     | Stone Age    | Food, for several years                             | Pottery and storage, Herding, Engineering |
| Great flood     | Stone Age    | Food in store, buildings                            | Masonry, Engineering                      |
| Earthquake      | Stone Age    | People, more where crowded; buildings               | Masonry, Engineering                      |
| Volcanic winter | Stone Age    | Food, everywhere                                    | Pottery and storage, Trade                |
| Ice age         | Stone Age    | Food and how many the land can hold, for many years | Navigation, Terraforming                  |
| Meteor impact   | Stone Age    | People, food, food in store, buildings              | Spaceflight                               |
| Plague          | Agricultural | People, more where crowded and where many trade     | Medicine, Public health, Biotechnology    |
| Solar storm     | Modern       | Everything that runs on power, for a while          | Electricity, Networks, Computing          |

- A meteor impact is only ever major or an extinction.
- A solar storm before the Modern era harms nothing. On rare years it is seen as strange
  lights in the sky and recorded as that.
- "Buildings" is recorded on the event now and takes effect when shared projects exist.

Three choices here are mine and are open to change: the card named "Exploration" and
"Climate engineering" for the ice age, which are not skills in the catalogue, so
Navigation and Terraforming stand in; the solar storm's three skills; and which skills
give warning.

## Picking the event

`pickEvent(era, tier, rng, ruleset)` chooses among the events possible in that era and
at that size, by weight (`cataclysm.events.<id>.weight`), on the stream
`"cataclysm.type"`.

## Damage

`applyEventDamage` (also exported as `strike`) starts from the toll for the size of the cataclysm and applies the
event's own factors: `tollFactor` for deaths, `foodFactor` and `yearsFactor` for how hard
and how long food is hit, `reserveLoss` for food in store, `capMultiplier` for the land,
`densityWeight` and `tradeWeight` for events that hit crowded or trading places harder.

## Mitigation

The more of the living who hold one of an event's softening skills, the less it takes.

    mitigation = min(share of the living holding one × perShare, cap)

A holder with upgrades counts for a little more (`perUpgrade` a level). The cap
(`cataclysm.mitigation.cap`) is below 1, so no world can ever make itself immune.

## Warning

Some skills let their holders see an event coming:

| Skill               | Event         | Years of notice |
| ------------------- | ------------- | --------------- |
| Spaceflight         | Meteor impact | 3               |
| Stellar cartography | Meteor impact | 3               |
| Stellar cartography | Solar storm   | 2               |
| Genetic engineering | Plague        | 2               |

Each year the step looks ahead as far as the longest notice, using the same seeded rolls
the strike itself will use, and saves what it sees in `worlds.warned_events`. The event
still lands in the year it was drawn for: a warning changes nothing about when.

Only `GET /api/me/turn` returns warnings, and only to a living character who holds the
skill, as `warnings: [{type, name, in_years}]`. No public route, the dashboard included,
ever carries them. A world that was warned loses fewer people
(`cataclysm.warnedTollReduction`).

## What players see

The year in review names the event, what it harmed, and whether skills softened it or
it was seen coming. The dashboard shows "Years since last cataclysm" as information
only, with no gauge and no forecast.
