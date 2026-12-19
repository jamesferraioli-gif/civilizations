import { WORLD_VIEW } from "@civ/config";
import { describe, expect, it } from "vitest";
import type { SceneRegion, WorldScene } from "../../lib/worldview";
import { EFFECTS, EFFECT_TYPES, activeEffects, previewEffect } from "./effects/registry";
import {
  TILE,
  discoveredBounds,
  layoutRegions,
  nearestRegion,
  ringSpot,
  spiralCell,
} from "./layout";
import {
  figureStyle,
  projectNode,
  settlementAsset,
  settlementSize,
  settlementText,
  settlementType,
  terrainAsset,
} from "./mapping";
import { FRAME_WATCH, FrameWatch, lowerTier, startingTier, verdict } from "./quality";
import { ZOOM, levelAt, zoomLevel } from "./zoom";

const mapping = WORLD_VIEW;
const region = (id: number, extra: Partial<SceneRegion> = {}): SceneRegion => ({
  id,
  discovered: true,
  name: `Region ${id}`,
  terrain: "steppe",
  kind: "land",
  population: 10,
  cap: 100,
  ...extra,
});

describe("what a region's settlement is", () => {
  it("gives each era its own settlement, all eight in order", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((era) => settlementType(era, mapping))).toEqual([
      "campfire",
      "village",
      "walled_town",
      "city",
      "factory_town",
      "skyline",
      "launch_site",
      "colony",
    ]);
  });

  it("uses the last settlement for any era beyond the list", () => {
    expect(settlementType(12, mapping)).toBe("colony");
    expect(settlementType(0, mapping)).toBe("campfire");
  });

  it("never draws a space-era region as a village", () => {
    expect(settlementType(2, mapping, "colony")).toBe("colony");
    expect(settlementType(2, mapping, "ship")).toBe("launch_site");
    expect(settlementAsset(region(1, { kind: "colony" }), 2, mapping)).toBe("settlement_colony_s");
  });

  it("sizes a settlement by how full its region is: 10% small, 50% medium, 90% large", () => {
    expect(settlementSize(10, 100, mapping)).toBe("s");
    expect(settlementSize(50, 100, mapping)).toBe("m");
    expect(settlementSize(90, 100, mapping)).toBe("l");
    expect(settlementSize(100, 100, mapping)).toBe("l");
  });

  it("goes by share of cap, so a full frontier region is large and a big half-empty one is not", () => {
    expect(settlementSize(18, 20, mapping)).toBe("l");
    expect(settlementSize(300, 1000, mapping)).toBe("s");
  });

  it("draws no settlement where nobody lives", () => {
    expect(settlementSize(0, 100, mapping)).toBeNull();
    expect(settlementAsset(region(1, { population: 0 }), 1, mapping)).toBeNull();
    expect(settlementText(null)).toBe("Nobody lives here");
  });

  it("dresses people for their era, and keeps the last style beyond the list", () => {
    expect([1, 2, 3, 5, 6, 7].map((era) => figureStyle(era, mapping))).toEqual([
      "stone",
      "ancient",
      "medieval",
      "industrial",
      "modern",
      "space",
    ]);
    expect(figureStyle(20, mapping)).toBe("space");
  });

  it("names the model and describes it in words", () => {
    expect(settlementAsset(region(1, { population: 95 }), 3, mapping)).toBe(
      "settlement_walled_town_l",
    );
    expect(settlementText("settlement_walled_town_l")).toBe("Large walled town");
  });

  it("gives each of the four terrains its own model, and anything else steppe", () => {
    expect(["river_valley", "coast", "mountain", "steppe"].map(terrainAsset)).toEqual([
      "terrain_river_valley",
      "terrain_coast",
      "terrain_mountain",
      "terrain_steppe",
    ]);
    expect(terrainAsset("hills")).toBe("terrain_steppe");
    expect(terrainAsset(null)).toBe("terrain_steppe");
  });
});

describe("which part of a project is shown", () => {
  const project = (
    progress: number,
    state: "building" | "finished" | "decayed" | "destroyed" = "building",
  ) => ({
    progress,
    labour_required: 100,
    state,
  });

  it("shows four different stages at 0, 25, 60 and just under 100 percent", () => {
    const stages = [0, 25, 60, 99].map((progress) => projectNode(project(progress), mapping));
    expect(stages).toEqual(["stage_1", "stage_2", "stage_3", "stage_4"]);
  });

  it("shows the finished building at 100 percent or when marked finished", () => {
    expect(projectNode(project(100), mapping)).toBe("finished");
    expect(projectNode(project(40, "finished"), mapping)).toBe("finished");
  });

  it("shows ruins for a decayed project and for a destroyed one", () => {
    expect(projectNode(project(100, "decayed"), mapping)).toBe("ruin");
    expect(projectNode(project(100, "destroyed"), mapping)).toBe("ruin");
  });
});

describe("where regions stand", () => {
  it("puts the homeland in the middle and the next eight in a ring around it", () => {
    const cells = Array.from({ length: 9 }, (_, n) => spiralCell(n));
    expect(cells[0]).toEqual([0, 0]);
    expect(new Set(cells.map(String)).size).toBe(9);
    expect(cells.every(([x, z]) => Math.abs(x) <= 1 && Math.abs(z) <= 1)).toBe(true);
  });

  it("never gives two regions the same place", () => {
    const cells = Array.from({ length: 49 }, (_, n) => String(spiralCell(n)));
    expect(new Set(cells).size).toBe(49);
  });

  it("does not move any region when a new one is discovered", () => {
    const before = layoutRegions([region(4), region(9), region(2)]);
    const after = layoutRegions([region(9), region(12), region(2), region(4)]);
    for (const placed of before) {
      const same = after.find((p) => p.region.id === placed.region.id)!;
      expect([same.x, same.z]).toEqual([placed.x, placed.z]);
    }
    expect(after).toHaveLength(4);
  });

  it("does not depend on the order the regions arrive in", () => {
    const a = layoutRegions([region(1), region(2), region(3)]);
    const b = layoutRegions([region(3), region(1), region(2)]);
    expect(b).toEqual(a);
  });

  it("stands colonies and ships away from the land", () => {
    const placed = layoutRegions([region(1), region(2), region(3, { kind: "colony" })]);
    expect(placed[2]!.z).toBeLessThan(-TILE * 3);
    expect(placed[1]).toMatchObject({ x: TILE, z: 0 });
  });

  it("keeps the camera over discovered land and finds the region under it", () => {
    const placed = layoutRegions([region(1), region(2, { discovered: false })]);
    const bounds = discoveredBounds(placed);
    expect(bounds.maxX).toBe(TILE / 2);
    expect(nearestRegion(placed, TILE, 0)?.region.id).toBe(1);
  });

  it("stands a figure in the same place every time for the same seed", () => {
    expect(ringSpot(12345, 4, 30)).toEqual(ringSpot(12345, 4, 30));
    const [x, z] = ringSpot(12345, 4, 30);
    expect(Math.hypot(x, z)).toBeGreaterThanOrEqual(4);
    expect(Math.hypot(x, z)).toBeLessThanOrEqual(30);
  });
});

describe("zoom levels", () => {
  it("passes through world, region, settlement and person from far to near", () => {
    const seen: string[] = [];
    let level = null as ReturnType<typeof zoomLevel> | null;
    for (let distance = ZOOM.farthest; distance >= ZOOM.closest; distance *= 0.97) {
      level = zoomLevel(distance, level);
      if (seen.at(-1) !== level) seen.push(level);
    }
    expect(seen).toEqual(["world", "region", "settlement", "person"]);
  });

  it("does not flicker when hovering at a boundary", () => {
    const boundary = ZOOM.settlementWithin;
    let level = zoomLevel(boundary * 1.5, null);
    expect(level).toBe("region");
    const changes: string[] = [];
    for (let i = 0; i < 40; i += 1) {
      const next = zoomLevel(boundary * (i % 2 ? 0.97 : 1.03), level);
      if (next !== level) changes.push(next);
      level = next;
    }
    expect(changes).toEqual([]);
    expect(levelAt(boundary * 0.97)).toBe("settlement");
  });

  it("changes once the camera is clearly past the boundary, in either direction", () => {
    const boundary = ZOOM.settlementWithin;
    expect(zoomLevel(boundary * 0.8, "region")).toBe("settlement");
    expect(zoomLevel(boundary * 1.05, "settlement")).toBe("settlement");
    expect(zoomLevel(boundary * 1.2, "settlement")).toBe("region");
  });

  it("settles on the right level after a jump across several", () => {
    expect(zoomLevel(ZOOM.closest, "world")).toBe("person");
    expect(zoomLevel(ZOOM.farthest, "person")).toBe("world");
  });
});

describe("effects", () => {
  const scene = (extra: Partial<WorldScene> = {}) =>
    ({
      year: 20,
      world: { era: 1 },
      mapping,
      regions: [region(1), region(2), region(3, { discovered: false })],
      cataclysms: [],
      windfalls: [],
      ...extra,
    }) as unknown as WorldScene;
  const flood = (extra: object = {}) => ({
    id: 1,
    year: 19,
    tier: "major",
    type: "great_flood",
    region_ids: [1],
    effect_years: 2,
    ends_year: 21,
    ...extra,
  });

  it("knows all eight cataclysms and all six windfalls", () => {
    const kinds = EFFECT_TYPES.map((type) => EFFECTS[type]!.kind);
    expect(kinds.filter((kind) => kind === "cataclysm")).toHaveLength(8);
    expect(kinds.filter((kind) => kind === "windfall")).toHaveLength(6);
  });

  it("shows a minor or major cataclysm only in the regions it lists", () => {
    const [effect] = activeEffects(scene({ cataclysms: [flood()] }));
    expect(effect).toMatchObject({ type: "great_flood", regionIds: [1], struckThisYear: false });
  });

  it("shows an extinction-level cataclysm in every discovered region, and no undiscovered one", () => {
    const [effect] = activeEffects(scene({ cataclysms: [flood({ tier: "extinction" })] }));
    expect(effect!.regionIds).toEqual([1, 2]);
  });

  it("shows an effect from the year it strikes to the year it ends, and not after", () => {
    const at = (year: number) => activeEffects(scene({ year, cataclysms: [flood()] })).length;
    expect([18, 19, 21, 22].map(at)).toEqual([0, 1, 1, 0]);
    expect(activeEffects(scene({ year: 19, cataclysms: [flood()] }))[0]!.struckThisYear).toBe(true);
  });

  it("lights the whole map for a golden age and one region for a rich find", () => {
    const windfall = (type: string) => ({ id: 2, year: 20, type, region_ids: [2], ends_year: 24 });
    const golden = activeEffects(scene({ windfalls: [windfall("golden_age")] }))[0]!;
    expect(golden.regionIds).toEqual([1, 2]);
    expect(golden.entry.warmLight).toBe(true);
    expect(activeEffects(scene({ windfalls: [windfall("rich_find")] }))[0]!.regionIds).toEqual([2]);
  });

  it("shows a solar storm as lights in the sky until the era people understand it", () => {
    const storm = flood({ type: "solar_storm" });
    const early = activeEffects(scene({ cataclysms: [storm] }))[0]!;
    const late = activeEffects(
      scene({
        cataclysms: [storm],
        world: { era: mapping.solarStormUnderstoodFromEra } as WorldScene["world"],
      }),
    )[0]!;
    expect(early.entry.sky).toBe(true);
    expect(early.understood).toBe(false);
    expect(late.understood).toBe(true);
  });

  it("can preview every effect, and ignores a name it does not know", () => {
    for (const type of EFFECT_TYPES) {
      const preview = previewEffect(type, scene())!;
      const [effect] = activeEffects(scene(preview));
      expect(effect).toMatchObject({ type, struckThisYear: true });
    }
    expect(previewEffect("tea_party", scene())).toBeNull();
  });
});

describe("quality", () => {
  const device = { webgl2: true, cores: 8, memory: 8, renderer: "Apple M2" };

  it("cannot draw without WebGL2, and counts a device below four cores as weak", () => {
    expect(verdict({ ...device, webgl2: false })).toBe("unsupported");
    expect(verdict({ ...device, cores: 2 })).toBe("weak");
    expect(verdict({ ...device, cores: 4 })).toBe("ok");
    expect(verdict({ ...device, renderer: "Google SwiftShader" })).toBe("weak");
  });

  it("starts weak devices low and strong ones high", () => {
    expect(startingTier({ ...device, cores: 2 })).toBe("low");
    expect(startingTier({ ...device, cores: 4 })).toBe("medium");
    expect(startingTier(device)).toBe("high");
  });

  it("steps down a tier at a time, and has nothing below low", () => {
    expect(lowerTier("high")).toBe("medium");
    expect(lowerTier("low")).toBeNull();
  });

  const run = (watch: FrameWatch, fps: number, seconds: number) => {
    let said = 0;
    for (let i = 0; i < fps * seconds; i += 1) if (watch.add(1000 / fps)) said += 1;
    return said;
  };

  it("speaks up after five seconds below 20 frames a second, and not before", () => {
    const watch = new FrameWatch();
    expect(run(watch, 15, FRAME_WATCH.slowForMs / 1000 - 1.5)).toBe(0);
    expect(run(watch, 15, 2)).toBe(1);
  });

  it("is not set off by one slow frame, a short dip, or a tab left in the background", () => {
    const watch = new FrameWatch();
    expect(run(watch, 60, 2)).toBe(0);
    expect(watch.add(400)).toBe(false);
    expect(run(watch, 15, 3)).toBe(0);
    expect(run(watch, 60, 2)).toBe(0);
    expect(run(watch, 15, 3)).toBe(0);
    expect(watch.add(60_000)).toBe(false);
  });

  it("stays quiet at 30 frames a second", () => {
    expect(run(new FrameWatch(), 30, 20)).toBe(0);
  });
});

describe("the sun's shadow", () => {
  it("stays attached: the nudge is a pixel or two, never a large fixed amount", async () => {
    const { shadowLayout } = await import("./scene/effects-layer");
    for (const distance of [9, 20, 60, 250, 1500]) {
      for (const size of [1024, 2048]) {
        const layout = shadowLayout(distance, size);
        expect(layout.normalBias).toBeLessThanOrEqual(layout.texel * 2);
        // Close up, a small fraction of a person's height (about 1.6 units).
        if (distance <= 30) expect(layout.normalBias).toBeLessThan(0.1);
        // Never the old fixed 0.6 at any zoom where people are drawn.
        if (distance <= 60) expect(layout.normalBias).toBeLessThan(0.25);
      }
    }
  });

  it("covers less ground close in, so it is sharper where you look", async () => {
    const { shadowLayout } = await import("./scene/effects-layer");
    expect(shadowLayout(15, 2048).reach).toBeLessThan(shadowLayout(250, 2048).reach);
    expect(shadowLayout(15, 2048).texel).toBeLessThan(0.03);
  });
});
