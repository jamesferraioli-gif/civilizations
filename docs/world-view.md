# The world view

The world as a place to fly around: `/world` in 3D, `/world/2d` as lists, and
`/worlds/<id>` for any world by id, ended ones included. Open to everyone. It
reads public data only and never asks who is looking.

Pictures of it are in `docs/world-view/`. The art is built from free (CC0) KayKit packs
by Kay Lousberg plus pieces made in code to match; see
`apps/web/public/assets/world/ASSET-GUIDE.md`.

## What draws what

| On screen                                                    | Comes from                                                          |
| ------------------------------------------------------------ | ------------------------------------------------------------------- |
| One tile of terrain per discovered region, made of hexes     | `regions.terrain`                                                   |
| Fog over a region                                            | `regions.discovered` is false                                       |
| The settlement in a region                                   | The world's era chooses the kind; population ÷ cap chooses the size |
| Lights over a settlement, from far away                      | The region's population                                             |
| One figure per living lineage, up close, dressed for the era | Living characters in the region, and the world's era                |
| A monument                                                   | A year in which more than a quarter of the living died              |
| Flood, plague and the other effects                          | Rows of `cataclysms` whose effect covers the year shown             |
| Stones in a burial ground                                    | Lineages whose last life ended in the region                        |

Nothing is decoration. If it is drawn, a row in the database is the reason.

The rules that turn data into a picture are in two places, and nowhere else:

- `packages/config/src/world-view.ts`: which settlement each era has, where small becomes
  medium becomes large, what counts as a die-off. Sent to the browser with the world.
- `apps/web/components/worldview/mapping.ts`: applies them. Covered by tests.

## Moving around

| Do this                       | To                         |
| ----------------------------- | -------------------------- |
| Drag (one finger)             | Move over the land         |
| Scroll, or pinch              | Zoom                       |
| Right-drag, or Shift and drag | Turn and tilt              |
| W A S D or arrows, Q E, + −   | The same from the keyboard |
| Click anything                | Open it                    |

The point the camera looks at cannot leave the discovered land. Zoom passes through
four levels, shown top right: World, Region, Settlement, Person. People are lights at
the first two and figures at the last two.

## Public endpoints

All need no sign-in. None returns an action, a dilemma answer or gold; a test in
`apps/api/src/worldview/worldview.test.ts` checks every response for those words.

| Endpoint                       | Returns                                                                                        |
| ------------------------------ | ---------------------------------------------------------------------------------------------- |
| `GET /api/regions`             | The world now: regions, active cataclysms, monuments, mapping. `?world=<id>` for another world |
| `GET /api/world/year/:n`       | The same shape, as year n ended                                                                |
| `GET /api/worlds`              | Every world there has been                                                                     |
| `GET /api/regions/:id/figures` | Lineage id, name, skill and a fixed position seed for each living lineage. `?year=` looks back |
| `GET /api/regions/:id/burial`  | The region's dead                                                                              |
| `GET /api/lineages/:id`        | A lineage's public card. `?world=&year=` shows it as of a past year                            |
| `GET /api/rankings?kind=`      | Top ten living lineages: `oldest_living`, `longest_life`, `most_lives`, `most_discoveries`     |
| `GET /api/search?q=`           | Lineages by name                                                                               |

A past year is rebuilt from the permanent record: characters are never deleted and
every cataclysm has its own row. No snapshot table is needed yet.

## Replaying the past

The timeline under the world sets which year is shown. Every part of the scene gets
its world from one hook, `useScene`, which answers with the live world or the chosen
year; nothing in the scene knows the difference. While a past year is shown, live
announcements are ignored. Years either side of the one shown are fetched ahead.

The year and the selected lineage are kept in the page's address
(`/world?year=50&lineage=12`), so a link, a reload, and the switch between 3D and 2D all
keep them.

## Previewing an effect

On any site that is not production: `/world?view=3d&debugEffect=<type>`, where type is
one of `megadrought`, `great_flood`, `earthquake`, `volcanic_winter`, `ice_age`,
`meteor_impact`, `plague`, `solar_storm`, `bumper_harvest`, `mild_decade`,
`great_discovery`, `baby_boom`, `rich_find`, `golden_age`.

## Waiting on parts not built yet

The world view is ahead of the parts that feed it. Each of these is wired and will
show the day its data exists; until then its list is empty.

| Waiting                                                      | Needs                                             |
| ------------------------------------------------------------ | ------------------------------------------------- |
| Project buildings, their construction stages and ruins       | Shared projects (`projects` in the world payload) |
| Windfall effects in real play                                | Windfalls (`windfalls` in the world payload)      |
| Any settlement past the campfire                             | Eras advancing                                    |
| A second region, and fog lifting in real play                | Exploration and discovery                         |
| Fog returning when the timeline goes back before a discovery | A discovery year on each region                   |
| Skill on the card and on figures                             | Skills                                            |
| Colonies, ships, planets as globes, dead-planet ruins        | Planets and the space eras                        |
| Follow button, followed items in the feed                    | Public lineage card and follow                    |
| Chronicle panel; search for projects and monuments           | Chronicle, and the search part                    |
| `/monuments/:id` page (a monument opens a panel for now)     | Chronicle writer and monuments                    |

## Where the code is

| Path                                                                                                    | Holds                                                   |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `packages/db/src/world-view.ts`                                                                         | The public read queries                                 |
| `apps/api/src/worldview/`                                                                               | The endpoints and their tests                           |
| `apps/web/components/worldview/mapping.ts`, `layout.ts`, `zoom.ts`, `quality.ts`, `effects/registry.ts` | Pure rules, all tested                                  |
| `apps/web/components/worldview/scene/`                                                                  | The 3D scene                                            |
| `apps/web/components/worldview/ui/`                                                                     | Panels, timeline, search, filters, the 2D view          |
| `apps/web/scripts/build-world-assets.mjs`, `scripts/world-art/`                                         | Builds the art kit                                      |
| `apps/web/art-src/kaykit/`                                                                              | The KayKit pieces it is built from, with their licences |
| `apps/web/public/assets/world/`                                                                         | The art kit and its guide                               |
