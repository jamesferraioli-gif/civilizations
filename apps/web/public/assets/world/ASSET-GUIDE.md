# World art kit: guide

The models, sprites and manifest the world view draws. The current kit is in `v2/`.

Every file in `v2/` is **built by a script**, `apps/web/scripts/build-world-assets.mjs`,
from two things:

- **Pieces from four KayKit packs by Kay Lousberg** (kaylousberg.com), kept in
  `apps/web/art-src/kaykit/`: Medieval Hexagon, City Builder Bits, Space Base Bits and
  Forest Nature. All four are CC0: free for any use, including commercial, with no
  credit required. Each pack's `License.txt` is kept beside its pieces. Only the
  pieces the kit uses are kept.
- **Shapes made in code** for what the packs do not have, drawn to match them:
  Stone Age tents and campfires, factories, rockets, the radar dish, the monument
  and all the people.

Run `pnpm --filter @civ/web assets` to rebuild. The result is the same every time.

## How a model is made

Each KayKit pack colours its models from one small palette image. The script reads
that colour once per vertex and stores it on the vertex, so the kit has **no texture
files** and every model uses one plain material. The lime grass of the Medieval pack
is shifted to a fresher green, and to dry gold on steppe.

Pieces with more detail than can be seen from the world view's distance are thinned
by up to a third. Geometry is then quantised and compressed with meshopt; three.js
decodes both itself, so visitors download nothing extra.

## Rules every model follows

| Rule   | Value                                                                                                          |
| ------ | -------------------------------------------------------------------------------------------------------------- |
| Unit   | 1 unit = 1 metre                                                                                               |
| Up     | +Y                                                                                                             |
| Front  | +Z                                                                                                             |
| Pivot  | Centre of the base, at y = 0                                                                                   |
| Colour | Vertex colours (`COLOR_0`), one shared material, no texture files                                              |
| Format | Binary glTF 2.0 (`.glb`), `EXT_meshopt_compression` and `KHR_mesh_quantization` (people are left uncompressed) |

The scene draws settlements and people 1.5 times life size (`LIFE_SCALE` in
`components/worldview/scene/assets.ts`), so a camp shows on a 200 m tile.

## Names

| Kind              | File                                                  | Nodes inside                                                               |
| ----------------- | ----------------------------------------------------- | -------------------------------------------------------------------------- |
| Terrain           | `terrain_<river_valley\|coast\|mountain\|steppe>.glb` | `ground` (hex tiles), `nature` (trees, rocks, hills; hidden on Low detail) |
| Fog               | `fog_bank.glb`                                        | `fog`                                                                      |
| Settlement        | `settlement_<type>_<s\|m\|l>.glb`                     | `settlement`                                                               |
| Project           | `project_<type>.glb`                                  | `stage_1` to `stage_4`, `finished`, `ruin`                                 |
| Monument          | `monument.glb`                                        | `monument`                                                                 |
| People            | `figure_<style>_<1-6>.glb`                            | `figure`                                                                   |
| Dead-planet ruins | `ruins_dead_planet.glb`                               | six pieces, each its own node                                              |
| Effect sprite     | `effect_<type>.png`                                   | 64 px, transparent                                                         |
| Light             | `glow.png`                                            | 64 px, transparent: crowd lights and sparks                                |

Settlement types, in era order: `campfire`, `village`, `walled_town`, `city`,
`factory_town`, `skyline`, `launch_site`, `colony`.

People's styles, chosen by era (see `FIGURE_STYLE_BY_ERA` in
`packages/config/src/world-view.ts`): `stone`, `ancient`, `medieval`, `industrial`,
`modern`, `space`.

Project types: `granary`, `walls`, `aqueduct`, `library`, `hospital`, `university`,
`sewers`, `seed_vault`, `planetary_defence`, `ark`. The first four use KayKit's own
building-site pieces for their early stages; the space-age ones rise inside steel
scaffolding.

## Sizes that must not change

- **Terrain tile:** 200 m square. 10 columns × 12 rows of hexes, sized so whole hexes
  span the square both ways and neighbouring regions join with no seam. The ground is
  level at **y = 1**, and nothing stands within 70 m of the centre: that is where the
  settlement, projects, monuments and burial ground go.
- **Sea level:** −1.1, level with the water in the coast and river tiles.
- **Settlement radius:** small 12 m, medium 20 m, large 30 m (walls stand just outside).
- **Project footprint:** 16 m square for every project and every one of its nodes, on
  the same pivot, so swapping stage, finished building and ruin never makes it jump.
- **People:** about 1.7 m tall, at most 300 triangles.

## Budgets

Checked by the build script and by `components/worldview/assets.test.ts`; a kit that
breaks one fails the build.

| Budget                                                     | Limit           | Kit v2                                 |
| ---------------------------------------------------------- | --------------- | -------------------------------------- |
| Whole kit, as downloaded (the files are served compressed) | 12 MB           | 6.5 MB (13.2 MB on disk)               |
| Any one `.glb` on disk                                     | 1.5 MB          | 1.27 MB                                |
| Any texture                                                | 1024 px         | 64 px sprites; models have none        |
| Any single building or other piece in a model              | 5,000 triangles | 4,559 (the castle, thinned from 5,659) |
| One person                                                 | 300 triangles   | 269                                    |

A settlement is many buildings in one file: the largest, a large skyline, has about
77,000 triangles in all. The 5,000 limit applies to each building in it.

## Replacing or adding a model

1. Put any new pack's pieces in `art-src/kaykit/<pack>/`, with its licence.
2. Change the layout in `build-world-assets.mjs` and rebuild.
3. Changed files go in a **new** version folder (`v3/`): change `VERSION` in the script
   and `ASSET_BASE` in `scene/assets.ts`. Files in a version folder are cached for a
   year and must never change in place.
4. Open `/world/assets` to check that every asset still loads.

## Checking the kit

Open `/world/assets` on any running copy of the site. It loads every model through the
same loader the game uses, one kind at a time, with a silhouette switch. Pictures from
it are in `docs/world-view/`.
