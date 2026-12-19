# The world view

The world as a place to fly around: `/world` in 3D, and `/worlds/<id>` for any world
by id, ended ones included. There is no 2D view: it was removed in December 2026, and
its old addresses (`/world/2d`, `/worlds/<id>/2d`) now lead to the 3D world. Open to everyone. It
reads public data only and never asks who is looking.

Pictures of it are in `docs/world-view/`. The art is built from free (CC0) KayKit packs
by Kay Lousberg plus pieces made in code to match; see
`apps/web/public/assets/world/ASSET-GUIDE.md`.

## What draws what

| On screen                                                                          | Comes from                                                                                    |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| One tile of terrain per discovered region, made of hexes                           | `regions.terrain`                                                                             |
| Fog over a region                                                                  | `regions.discovered` is false                                                                 |
| The settlement in a region                                                         | The world's era chooses the kind; population ÷ cap chooses the size                           |
| Lights over a settlement, from far away                                            | The region's population                                                                       |
| One figure per living lineage, up close, dressed for the era, acting out last year | Living characters in the region, the world's era, and what each did in the last resolved year |
| A monument                                                                         | A year in which more than a quarter of the living died                                        |
| Flood, plague and the other effects                                                | Rows of `cataclysms` whose effect covers the year shown                                       |
| Stones in a burial ground                                                          | Lineages whose last life ended in the region                                                  |

Nothing is decoration. If it is drawn, a row in the database is the reason.

The rules that turn data into a picture are in two places, and nowhere else:

- `packages/config/src/world-view.ts`: which settlement each era has, where small becomes
  medium becomes large, what counts as a die-off. Sent to the browser with the world.
- `apps/web/components/worldview/mapping.ts`: applies them. Covered by tests.

## What people do

Up close, every figure acts out what that person did in the **last resolved year**:

Their tools are always those of that job, carried all day, there and back:

| Last year                            | Carries                       | What you see                                                                                         |
| ------------------------------------ | ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| Work                                 | Hoe; a basket on the way home | Walks out to the fields with the hoe, swings it up and down into the ground, brings the harvest home |
| Build                                | Hammer; a plank going out     | Shoulders a plank to the building site, then hammers while the other hand holds the work             |
| Explore                              | Staff and pack                | Walks to the edge of the land with the staff, then shades their eyes and looks about                 |
| Migrate                              | Bundle on the back            | Heads down the one road out, hands on the straps, and waves goodbye at the end                       |
| Rest                                 | Bowl                          | Sits by the fire, legs out, eating now and then                                                      |
| Learn                                | Scroll                        | Sits cross-legged facing the teacher's spot, and puts a hand up with a question now and then         |
| Missed turn                          | As the default action         | Does what the default action did (work, unless changed)                                              |
| Born too recently to have had a turn | Nothing                       | Potters about near home and waves now and then                                                       |

Each figure is five parts (body, arms and legs, jointed at the shoulders and hips), so legs
swing as people walk and arms move as they work. Poses and tools are worked out in
`components/worldview/limbs.ts`, with tests; the tools are `tools.glb`, made with the rest of
the kit by `scripts/build-world-assets.mjs`.

Each person walks out, spends most of the day at it, and walks home, then starts
again. Everyone's day starts at a different moment, so a crowd is never in step.
Movement comes only from each person's seed and the clock (`components/worldview/motion.ts`,
covered by tests), so every viewer, a reload and a replay all see the same thing.
People who ask their device for less motion see everyone standing still at home.

**What this makes public.** The action chosen for the year now being lived stays secret
until the year resolves. Once it has resolved, what each person did that year is
public: it is in `GET /api/regions/:id/figures` as `last_action`, and the figures act
it out. Dilemma votes and gold stay private. To make past actions private again, set
`showLastActions` to `false` in `packages/config/src/world-view.ts`: the server then
sends no actions and figures just potter about.

## Moving around

Most players are on a phone or a laptop trackpad, so nothing needs a right mouse button.
The rules are in `apps/web/components/worldview/camera-input.ts`, with tests beside it.

| Device       | Do this                                   | To                         |
| ------------ | ----------------------------------------- | -------------------------- |
| Touch screen | Drag one finger                           | Move over the land         |
|              | Slide two fingers sideways, or twist them | Turn                       |
|              | Slide two fingers up or down              | Tilt                       |
|              | Pinch                                     | Zoom                       |
| Trackpad     | Click and drag                            | Move over the land         |
|              | Two-finger swipe sideways / up or down    | Turn / tilt                |
|              | Pinch                                     | Zoom                       |
| Mouse        | Drag                                      | Move over the land         |
|              | Wheel                                     | Zoom, a clear step a notch |
|              | Right-drag, or Shift- or Ctrl-drag        | Turn and tilt              |
| Keyboard     | W A S D or arrows, Q E, + −               | Move, turn, zoom           |
| Any          | Click or tap anything                     | Open it                    |

Two fingers never move the land, on a phone or a trackpad: one finger does that. A
phone reports each finger separately, so the camera reads a two-finger gesture once a
frame from both fingers together; read finger by finger, a slide of both looks like a
pinch and cancels itself out.

The point the camera looks at cannot leave the discovered land. Zoom passes through
four levels, shown top right on larger screens: World, Region, Settlement, Person.
People are lights at the first two and figures at the last two.

There are no on-screen camera buttons. They were removed in December 2026: they covered
part of the world, and touch, trackpad and mouse already do everything they did.

## Find me

A living player sees a **Find me** button beside the window buttons. It takes the camera
to their own character and marks it:

1. It asks `GET /api/me/whereabouts` for the caller's lineage id and the region its
   living character is in. Both are already public (search gives them for any name).
2. The camera flies to that region, close enough for its people to load. Any open card
   closes, since it would sit over the spot.
3. When the people have loaded, the camera flies on to where that one figure is at that
   moment. A tall light-blue marker and a ring at its feet follow it as it walks, and
   stay until the page is reloaded. The same marker shows over anyone picked by tapping
   or by search.

A region's people come at most 2,500 at a time. The figures request carries
`?include=<lineage id>` for the marked lineage, which puts it first, so a crowded region
cannot leave the player out. On a device that draws only some of a region's people, the
marked and picked figures are always among them.

The button is not shown to spectators, to players waiting to be born, while a past year
is being replayed, in an ended world, or where 3D cannot be drawn. Someone whose
character has died is told they have no living character. The helpers are in
`apps/web/components/worldview/locate.ts`.

## Windows, not tabs

There are no tabs or nav links. Everything opens in a window over the world view, from the
buttons top right (a bar along the bottom on a phone):

| Button    | Who sees it          | Window                                            | Old address, now a redirect |
| --------- | -------------------- | ------------------------------------------------- | --------------------------- |
| Your turn | Players with a life  | Choose this year's action                         | `/home`                     |
| Skills    | Players with a life  | Every skill, its cost; learn or upgrade           | `/skills`                   |
| Waiting   | Players in the queue | Place in line, how the last life ended            | `/queue`                    |
| Last year | Anyone signed in     | Year in review, with earlier years                | `/review?year=N`            |
| Dashboard | Everyone (not ended) | Totals, warning signs, skills against their bands | `/dashboard`                |
| You       | Anyone signed in     | Your lineage: record, titles, current life        | `/me`                       |
| Play      | Spectators           | Goes to sign in                                   |                             |

The address carries `?panel=` (and `&year=` for Last year) while a window is open, so a
window can be linked and survives a reload. × or Escape closes it. On a phone a window
covers the screen above the button bar; elsewhere it sits on the right. An ended world
shows only Last year. The owner also sees an Admin button: see `docs/admin.md`.

The dashboard's **Warning signs** list each attrition trigger that is elevated or high,
with a plain reason ("Food in store covers 40% of a year's eating, famine risk elevated").
They never give a date or a chance.

## Public endpoints

All need no sign-in. None returns the action chosen for the year now open, a dilemma
answer or gold; tests in `apps/api/src/worldview/worldview.test.ts` check every response.

| Endpoint                       | Returns                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `GET /api/regions`             | The world now: regions, active cataclysms, monuments, mapping. `?world=<id>` for another world                     |
| `GET /api/world/year/:n`       | The same shape, as year n ended                                                                                    |
| `GET /api/worlds`              | Every world there has been                                                                                         |
| `GET /api/regions/:id/figures` | Lineage id, name, skill, a fixed seed and last resolved year's action for each living lineage. `?year=` looks back |
| `GET /api/regions/:id/burial`  | The region's dead                                                                                                  |
| `GET /api/lineages/:id`        | A lineage's public card. `?world=&year=` shows it as of a past year                                                |
| `GET /api/rankings?kind=`      | Top ten living lineages: `oldest_living`, `longest_life`, `most_lives`, `most_discoveries`                         |
| `GET /api/search?q=`           | Lineages by name                                                                                                   |

A past year is rebuilt from the permanent record: characters are never deleted and
every cataclysm has its own row. No snapshot table is needed yet.

## Replaying the past

The timeline under the world sets which year is shown. Every part of the scene gets
its world from one hook, `useScene`, which answers with the live world or the chosen
year; nothing in the scene knows the difference. While a past year is shown, live
announcements are ignored. Years either side of the one shown are fetched ahead.

The year and the selected lineage are kept in the page's address
(`/world?year=50&lineage=12`), so a link and a reload both keep them.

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
| `apps/web/components/worldview/ui/`                                                                     | Panels, timeline, search, filters, Find me              |
| `apps/web/scripts/build-world-assets.mjs`, `scripts/world-art/`                                         | Builds the art kit                                      |
| `apps/web/art-src/kaykit/`                                                                              | The KayKit pieces it is built from, with their licences |
| `apps/web/public/assets/world/`                                                                         | The art kit and its guide                               |
