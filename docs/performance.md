# World view: speed

## Detail tiers

The world view picks a tier for the device when it opens. The viewer can change it
under **Detail**.

|                                      | Low      | Medium       | High         |
| ------------------------------------ | -------- | ------------ | ------------ |
| Device pixels per CSS pixel, at most | 1        | 1.5          | 2            |
| Shadows                              | None     | 1,024 px map | 2,048 px map |
| Trees, rocks and hills on the land   | Left out | Drawn        | Drawn        |
| Figures drawn in one region, at most | 400      | 1,200        | 2,500        |
| Crowd lights per region, at most     | 60       | 160          | 320          |
| Particles per effect per region      | 14       | 40           | 90           |
| Smoothed edges                       | No       | Yes          | Yes          |

Everything can be clicked on every tier.

| The device                                               | Starts on | And sees                                                     |
| -------------------------------------------------------- | --------- | ------------------------------------------------------------ |
| Has no WebGL2                                            | (no 3D)   | A message; the windows, search, timeline and feed still work |
| Has fewer than 4 cores, or draws without a graphics chip | Low       | A note that it is drawn with less detail                     |
| Has fewer than 8 cores or under 8 GB of memory           | Medium    |                                                              |
| Anything else                                            | High      |                                                              |

If the view averages under 20 frames a second for 5 seconds in a row, a banner offers
to lower the detail, and once on Low says it is already at its lowest. One slow frame, a short dip,
or a tab left in the background does not count. The numbers are in
`apps/web/components/worldview/quality.ts`.

## How it stays fast

- Figures are six instanced meshes however many people there are. Their positions are
  written when the list of people changes, never per frame.
- Picking happens on a click only. Moving the mouse raycasts nothing.
- Moving the camera re-renders no React component: it lives in refs.
- Figures are fetched for one region at a time, and only when zoomed in.
- The art kit downloads as 6.5 MB, has no textures, and is cached for a year. Each
  model loads only when it is first drawn.
- The sun's shadow covers only what is on screen, so it stays sharp close in.
- The page keeps one connection to the event stream, shared by every panel.

## Measuring

Open the world with `?measure=60` on any device:

    https://<site>/world?view=3d&measure=60

Zoom in to a settlement and wait. After 60 seconds a report appears under the world
that can be pasted below. To fill a local database with 2,000 living lineages:

    psql "$DATABASE_URL" -v people=2000 -f apps/web/scripts/perf/seed-demo-world.sql

That script empties the game tables first. Never run it on staging or production.

## Results

### 11 December 2026: build machine, no graphics chip, KayKit art (kit v2)

With 2,000 living lineages, zoomed in to the homeland at Settlement level, 60 seconds each:

| Tier   | Average fps |
| ------ | ----------- |
| High   | 8.0         |
| Medium | 8.6         |
| Low    | 18.1        |

    renderer: ANGLE (Mesa, Vulkan 1.4.335 (llvmpipe (LLVM 20.1.2 256 bits)), llvmpipe)
    cores: 2

The same machine managed 15.5 on High with the first, plainer art (kit v1). Everything
here is drawn by the processor, so it says how heavy the scene is, not how it runs on a
real laptop: any graphics chip of the last several years draws this scene many times
faster. The target of 30 frames a second on a mid-range laptop still has to be measured
on one: open the address above and add the report here.

### Reference laptop

Not measured yet.
