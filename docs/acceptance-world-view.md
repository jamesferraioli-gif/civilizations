# Acceptance: 3D world view

Eight parts, delivered together: Art asset kit; 3D scene shell and terrain;
Settlements, projects and monuments; Fog and disaster effects; Zoom levels and
figures; Click card, burial ground, filters; Timeline scrubber; 3D performance and
fallback.

These parts were built ahead of several they depend on (shared projects, windfalls,
chronicle, planets, public lineage card and follow, rankings, search, timeline
snapshots, plain 2D mode). Where the data exists the world view shows it. Where it
does not, the code is in place and tested against made-up data, and the line below
says so. `docs/world-view.md` lists what is waiting on what.

**Met** means checked here by a test or in a real browser. **Built, not seen live**
means the code and its tests are done but the game cannot produce that state yet.
**Not met** means it is not done.

Checked in headless Chrome with software rendering at 1360 px and 360 px wide, against
a local database of 300 and of 2,000 living lineages.

## Art asset kit

Kit v2 replaces the first, code-only kit. It is built from four free KayKit packs by
Kay Lousberg (Medieval Hexagon, City Builder Bits, Space Base Bits, Forest Nature; all
CC0) plus pieces made in code to match: Stone Age tents and campfires, factories,
rockets, the radar dish, the monument and the people.

| Done when                                                                          | Result                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| manifest.json lists every asset; each GLB opens without errors or missing textures | Met. 92 assets. `assets.test.ts` checks every file against the manifest and that it needs nothing three.js cannot read; `/world/assets` loaded every model with no failed request                                                                                                              |
| Four terrains tell apart at a glance                                               | Met. Green hexes with a river; a beach and sea; rings of peaks; dry gold steppe. `docs/world-view/kit-terrain.jpg`                                                                                                                                                                             |
| Settlements for all eight stages, tell apart in silhouette                         | Met. `kit-settlements-silhouette.jpg`, and every era in the world in `world-eras-1-to-4.jpg` and `world-eras-5-to-8.jpg`                                                                                                                                                                       |
| Ten projects, each with four stages and a ruin, same footprint and pivot           | Met. `kit-project-granary.jpg`, `kit-project-library.jpg`, `kit-project-ark.jpg`                                                                                                                                                                                                               |
| Kit ≤ 12 MB, no GLB over 1.5 MB, no texture over 1024 px, models ≤ 5,000 triangles | Met, read as follows. 6.5 MB as downloaded (the files are served compressed; 13.2 MB on disk). Largest GLB 1.27 MB. No textures. No single building is over 5,000 triangles (the castle was thinned to 4,559), but a whole large settlement holds many buildings, up to about 77,000 triangles |
| Figure ≤ 300 triangles, instanced at 2,000                                         | Met. 269 triangles at most; 36 people, six per era style. 1,600 drawn instanced in one region                                                                                                                                                                                                  |
| Fog asset and dead-planet ruins shown                                              | Met. Fog is a bank of KayKit clouds. `kit-fog.jpg`, `kit-dead-planet-ruins.jpg`                                                                                                                                                                                                                |

Different from the brief:

- **Made from packs and code, not modelled by hand**, so there are no `.blend` files.
  The KayKit pieces used are kept in `apps/web/art-src/kaykit` with their licences, and
  the kit rebuilds from them with one command.
- **No KTX2.** The kit has no textures, so there is nothing for KTX2 to compress.
  Geometry is compressed with meshopt instead of Draco; three.js decodes it with no
  extra download.
- **Not served through Cloudflare.** No CDN is set up. The web app serves the kit
  compressed with a one-year cache header, which a CDN in front of it would honour.

## 3D scene shell and terrain

| Done when                                                                                        | Result                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Signed-out visitor, living player and queued ancestor can each open /world and fly               | Met for signed-out, in the browser. The page and every endpoint it reads are public and the browser made no `/api/me` request, so being signed in changes nothing. Not separately run as a living and a queued player |
| One homeland shows one tile; a second appears once discovered; up to eight                       | Met. API and layout tests; in the browser, marking a region discovered added its tile                                                                                                                                 |
| Each of the four terrains has its own look                                                       | Met. `world-region.jpg`                                                                                                                                                                                               |
| Clicking a region shows a popover matching GET /api/regions                                      | Met. Homeland showed 240 of 261, as the API returned                                                                                                                                                                  |
| Dashboard and chronicle panels open and close; live feed updates on a year result without reload | Partly. Dashboard panel and live feed: met, and they reload when the server announces a year. There is no chronicle panel: the chronicle is not built                                                                 |
| Header toggle to /world/2d and back; banner on < 4 cores or no WebGL2                            | Met. The choice is remembered on the device                                                                                                                                                                           |
| 30 fps or better on a mid-range laptop with eight regions                                        | **Not verified.** No graphics chip here. See `docs/performance.md` for how to measure it in one minute                                                                                                                |

Not done: Playwright tests committed to the repository. The browser checks were run
by hand-written scripts on the build machine, and are not part of CI.

## Settlements, projects and monuments

| Done when                                                                                           | Result                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Campfire in the Stone Age; the right model at each later era, all eight                             | Met in tests (`worldview.test.ts`) and all 24 models load. Only the campfire seen live: the world cannot leave era 1 yet                                                                                                            |
| 10% of cap small, about 50% medium, 90% or more large                                               | Met. Medium starts at 33% of cap, large at 90%                                                                                                                                                                                      |
| Progress 0, 25, 60, 100% shows four stages; complete shows the finished building                    | Built, not seen live. Tested; there are no projects yet                                                                                                                                                                             |
| Decayed and destroyed projects show ruins, each in its one region                                   | Built, not seen live                                                                                                                                                                                                                |
| Every project type has its own model                                                                | Met for the models. Not seen live                                                                                                                                                                                                   |
| A monument for each event with a toll above 25%, in the right region; clicking opens /monuments/:id | Partly. Monuments appear for any year that killed more than 25% of the living, taken from the year results, in the region the cataclysm struck. Clicking opens a panel, not `/monuments/:id`: that page belongs to a part not built |
| Colony and ship regions use launch-site and colony models, never a village                          | Built, not seen live. Tested                                                                                                                                                                                                        |

## Fog and disaster effects

| Done when                                                                                      | Result                                                                                    |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Undiscovered region under fog, not clickable; fog lifts over at least a second when discovered | Met. Lifts over 1.6 s; seen in the browser after a year-result announcement               |
| A flood fills its valley only                                                                  | Met. Seen on one region with its neighbours unchanged                                     |
| A plague darkens its settlements until effect_years are over                                   | Met. Start and end years covered by tests                                                 |
| A golden age lights the whole map until ends_year                                              | Built, not seen in real play: there are no windfalls yet. Seen through the preview switch |
| Minor and major only in region_ids; extinction-level everywhere                                | Met. Tests                                                                                |
| All eight cataclysms and six windfalls previewable and different                               | Met. `effects-cataclysms.jpg`, `effects-windfalls.jpg`                                    |
| Solar storm is strange lights before it would be understood                                    | Met. Lights only before era 5; sparks among the buildings from era 5                      |

The preview switch works on every site except production. Reduced-motion turns off
the shake, the meteor's flash and all particle movement.

## Zoom levels and figures

| Done when                                                                           | Result                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Scrolling in passes world, region, settlement, person, shown in an overlay          | Met. Seen in the browser; the level is always shown top right                                                                                                                                                                                                                                    |
| No figures at world and region level; a crowd with lights                           | Met. One exception by design: with a ranking filter on, the figures of the region in view are drawn at any distance so the highlighted ones can be found                                                                                                                                         |
| At person level, 40 living lineages show exactly 40 figures, matching the dashboard | Met up to the tier's limit (400 on Low, 2,500 on High). The API test checks the figure list equals the region's population                                                                                                                                                                       |
| Figures response has no action, dilemma_answer or gold                              | **Changed on purpose** (11 December). It now holds `last_action`: what each person did in the last resolved year, so figures can act it out. Today's choice, dilemma answers and gold are still never in it; the contract test checks exactly that. `showLastActions` in the config turns it off |
| Two settled planets show two globes                                                 | **Not met.** Planets do not exist yet; no globe is built                                                                                                                                                                                                                                         |
| A dead planet shows ruins and can still be zoomed and clicked                       | **Not met.** The ruin models are in the kit; nothing draws them yet                                                                                                                                                                                                                              |
| A signed-out spectator can use all zoom levels                                      | Met                                                                                                                                                                                                                                                                                              |

## Click card, burial ground, filters

| Done when                                                                                                                                   | Result                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Clicking a figure opens a card with name, years, region, skill and level, lives, longest life, eras, die-offs, goals, discoveries, projects | Met. Skill shows "None yet" and projects 0 until those parts exist                  |
| Card and response hold no action, vote or gold                                                                                              | Met. Tests on the API and on the card                                               |
| Follow becomes Unfollow; followed events marked in the feed; sign-in prompt when signed out                                                 | **Not met.** There is no follow yet: it belongs to "Public lineage card and follow" |
| In a burial ground, a dead lineage shows past lives and a queued one its queue position                                                     | Met. Stones in the plot and a list in the panel both open the card                  |
| "Oldest living" highlights those lineages and dims others; clearing removes it                                                              | Met. Gold figure with a beacon, others dimmed                                       |
| Searching a lineage, a project and a monument moves the camera and opens its panel                                                          | Partly. Lineages only                                                               |
| Feed shows new entries within 5 seconds of the server event, no reload                                                                      | Built on the same announcement the dashboard already reloads on. Not timed          |

## Timeline scrubber

| Done when                                                                                 | Result                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dragging to year 50 shows year 50, with that year's settlements, cataclysms and monuments | Met. Tests and browser. Projects are empty in every year for now                                                                                                                       |
| Regions undiscovered in year 50 are under fog until their discovery year                  | Partly. The view obeys whatever the year's data says (tested). The database does not yet record when a region was discovered, so a discovered region shows as discovered in every year |
| A monument from year 120 is absent at 100 and present at 121                              | Met. API and screen tests                                                                                                                                                              |
| /worlds/:id replays an ended world from year 1 to its final year                          | Met in API and screen tests. Not opened in a browser: the local database had no ended world                                                                                            |
| In replay the lineage card shows the lineage as of that year, nothing private             | Met                                                                                                                                                                                    |
| Return to live restores current data and the live feed                                    | Met                                                                                                                                                                                    |

Replay is rebuilt from the permanent record on request; there is no stored snapshot
per year. That is exact for population, cataclysms and monuments.

## 3D performance and fallback

| Done when                                                                                        | Result                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| With WebGL disabled, /world shows a notice and a link, and the 2D page loads                     | Met. Seen in a browser started with 3D switched off                                                                                                                                                     |
| Signed-out visitor and queued player can open /world and /world/2d                               | Met for signed-out; both are public pages                                                                                                                                                               |
| 2,000 lineages at high tier average ≥ 30 fps over 60 s on the reference laptop, report committed | **Not met.** 8.0 fps on High with the KayKit art (15.5 with the first art), measured on a two-core machine with no graphics chip. Committed with that stated plainly. It needs one run on a real laptop |
| Below 20 fps for 5 s, a banner offers lower quality and then 2D                                  | Met. Test, and seen                                                                                                                                                                                     |
| Switching to 2D from a selected lineage opens the same lineage                                   | Met. The year is kept too                                                                                                                                                                               |
| Models over 200 KB load lazily with long cache headers from the CDN                              | Every model loads only when first drawn, so a world in era 1 never fetches a skyline. Served compressed with a one-year cache header; no CDN                                                            |
| On low tier a click on a figure, project or monument still opens its panel                       | Met. The browser checks ran on Low                                                                                                                                                                      |

## Choices made without being asked

- Settlements and figures are drawn 1.5 times life size so they can be seen.
- The pack's lime grass is shifted to a fresher green; steppe is dry gold.
- Low detail leaves out the trees, rocks and hills, and draws no shadows.
- Medium settlements start at 33% of cap.
- The effect preview is allowed on staging, so it can be looked at there.
- "World" in the site header now opens `/world`; the old page is "Dashboard".
- A person who chose 2D gets 2D next time they open `/world`.

## Changed later: the 2D view and the camera buttons were removed

In December 2026 the 2D view and the on-screen camera buttons were taken out at the
owner's request. The rows above that mention `/world/2d`, the header toggle, the link to
2D and the switch between the two describe what was built then, not what exists now.
Today `/world/2d` leads to `/world`; a device with no WebGL2 sees a message in place of
the world and can still use the windows, search, timeline and live feed; a slow device
is offered lower detail only. A **Find me** button was added: see `docs/world-view.md`.

## Added later: people act out last year

Not on any card; asked for on 11 December. Figures walk out to do what they did in the
last resolved year (work, build, explore, migrate, rest, learn) and walk home again.
See "What people do" in `docs/world-view.md`. Movement is worked out on the device from
each person's seed and the clock; it adds no server calls. Tests: `motion.test.ts` (10)
and three new API tests.
