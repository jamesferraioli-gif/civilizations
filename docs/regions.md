# Regions and the map

A world begins with one region, the homeland, in the middle of the map. Explorers find
more, up to eight in all on Earth. Every character lives in exactly one region. Regions
are one civilization: they share an era, a pool of knowledge and a chronicle, and there
is no conflict between them.

The rules are in `packages/rules/src/regions/`. The numbers are in the ruleset under
`terrain` and `regions`, and all of them are placeholders.

## Terrain

| `terrain`      | Food from Work | Bonus        | Room (of the homeland's) | Hazards                          |
| -------------- | -------------- | ------------ | ------------------------ | -------------------------------- |
| `river_valley` | 1              | none         | 1                        | Floods often. No earthquakes.    |
| `coast`        | 0.9            | Trade, 1.25  | 0.8                      | Floods.                          |
| `mountain`     | 0.75           | none         | 0.5                      | Earthquakes often. Never floods. |
| `steppe`       | 0.8            | Herding, 1.5 | 0.7                      | First to feel a drought.         |

- **Food.** A character's food from Work is multiplied by the land's yield, and by the
  bonus if they hold that skill (`terrainYield`).
- **Hazards.** `terrain.<type>.hazards.<event>` is how readily a cataclysm strikes that
  land. 0 means never; an event not named strikes as it does anywhere.
- The database accepts exactly these four values of `terrain`.

A world opened after a wipe-out gets its homeland's terrain from its seed
(`seedHomeland`). The very first world is seeded as a river valley, from
`world.homelandTerrain`.

## Discovery

An Explore that makes a discovery finds either knowledge or land (`explore.regionShare`).
Land opens a region when the year resolves:

- It takes the next place in the ring around the homeland: east first, then round.
- Its terrain is rolled by the terrain weights, on the stream `tally.discovery.terrain`.
- It borders every region already found that sits beside its place: always the homeland.
- Only `regions.maxOpenedPerYear` open in one year, and never more than `regions.max` in
  all. Land found beyond that is a discovery all the same: it adds knowledge instead, and
  the finder is paid the same.
- The year's record gets a `regionDiscovered` entry. A year run again opens nothing more.

Nothing about a region exists before it is found. The public map says only how many
places are still unexplored.

## Room and crowding

The homeland holds what the era allows, as before. Every other region holds its share of
that, by how its land compares with the homeland's, so room grows with the civilization
everywhere and spreading out is always a relief. An Aqueduct raises its own region's
room.

Crowding is measured region by region. When the crowding trigger fires, its toll falls
on the regions over their limit and nowhere else: a packed homeland beside empty
frontier land is a danger to the homeland only. Any other trigger that fired in the same
year still falls on everyone.

## Food

Before trade, each region feeds itself. A region that runs short draws nothing from one
with plenty, and hunger falls where the food ran out.

Once `regions.tradeUnlockShare` of the living hold Trade, food moves between regions and
there is one store: a surplus in one covers a deficit in another in the same year. The
one store is kept where the people are, in proportion, and counted once.

## Migrate

Migrate moves a character to a region that borders their own. It is an action like any
other: it is stored for the year, a later choice replaces it, and nobody moves until the
year resolves, so nothing public shows the choice.

- The migrant gathers nothing that year.
- The move happens straight after the tally (step `migration`). From then on every step
  finds them in the new region: its crowding, its hunger and its disasters are theirs,
  and the old region's are not.
- Moving into a full region is allowed. It is then that much more crowded.

`POST /api/me/migrate` with `{ "region_id": n }` does this. It answers 400 for a region
that does not border the character's own, is undiscovered, or is their own; 409 for
someone with no living character; 401 signed out. `GET /api/me/turn` lists where the
character can go as `migrate_targets`.

## Newborns

Each newborn goes to the discovered region with the most free room at the moment they
are placed, the lower id on a tie. The count is kept up as each is placed, so a year's
newborns spread out.

## Where a cataclysm strikes

- **Extinction-level:** every discovered region.
- **Volcanic winter, ice age, solar storm:** everywhere, at any size. They are not local
  things.
- **Minor:** one region. **Major:** one region and up to `regions.majorSpread` of its
  neighbours.

The first region is picked by how readily the event strikes its terrain, and more
readily where more people live (stream `cataclysm.region`). A region the event never
strikes is never picked, as the first or as a neighbour. If there is no ground for it at
all (a flood in a world of mountains), nothing strikes that year.

The dead are drawn from the struck regions first. Someone elsewhere dies only when the
toll is more than the struck regions can give. Food in store is lost only where it
struck, and a Granary there saves part of it. An earthquake takes a share in proportion
to how crowded the struck regions are. A project in a struck region may be destroyed
(see `docs/projects.md`). The regions struck are recorded in `cataclysms.region_ids`.

## On screen

The Regions window on the world view (`?panel=regions`, or `/regions`) lists every
region found: terrain, people against room, density with a Crowded flag, the projects
standing there, any cataclysm of the last `regions.disasterMemoryYears` years, and
"Migrate here" on the regions bordering the player's own. The 3D world is the map; there
is no separate 2D map.

`GET /api/world/regions` is the public data behind it. (`GET /api/regions` is the 3D
world's own snapshot.)
