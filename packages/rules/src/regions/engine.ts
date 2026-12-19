import type { Rng } from "../rng";
import { rngFor } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import type { YearCharacter, YearRegion, YearState } from "../year/state";
import { livingCharacters } from "../year/state";
import { TERRAIN_NAMES, TERRAIN_TYPES, type TerrainType } from "./terrain-types";

/**
 * The map: what each region's land yields, how new regions open, who borders
 * whom, and where newborns and migrants go. Pure.
 *
 * A world begins with one region, the homeland, in the middle of the map. Each
 * region found takes the next place in a ring around it.
 */

const isTerrain = (value: string): value is TerrainType =>
  (TERRAIN_TYPES as readonly string[]).includes(value);

/** A region's terrain settings. An unknown terrain behaves as a river valley does. */
export function terrainOf(terrain: string, ruleset: Ruleset) {
  return ruleset.terrain[isTerrain(terrain) ? terrain : TERRAIN_TYPES[0]];
}

/** Picks a terrain by the ruleset's weights. */
export function rollTerrain(rng: Rng, ruleset: Ruleset): TerrainType {
  const total = TERRAIN_TYPES.reduce((sum, type) => sum + ruleset.terrain[type].weight, 0);
  let roll = rng.next() * total;
  for (const type of TERRAIN_TYPES) {
    roll -= ruleset.terrain[type].weight;
    if (roll < 0) return type;
  }
  return TERRAIN_TYPES[0];
}

/** The homeland a world begins with: its terrain comes from the world's seed alone. */
export function seedHomeland(
  seed: number,
  ruleset: Ruleset,
): { name: string; terrain: TerrainType; mapX: number; mapY: number } {
  return {
    name: "Homeland",
    terrain: rollTerrain(rngFor(seed, 1, "homeland.terrain"), ruleset),
    mapX: 0,
    mapY: 0,
  };
}

/**
 * What a character's food from Work is multiplied by where they live: the
 * land's own yield, and more for a herder on the steppe or a trader on the coast.
 */
export function terrainYield(
  terrain: string,
  skillId: string | null | undefined,
  ruleset: Ruleset,
) {
  const land = terrainOf(terrain, ruleset);
  const bonus =
    skillId === "herding" ? land.herdingBonus : skillId === "trade" ? land.tradeBonus : 1;
  return land.foodYield * bonus;
}

/**
 * The places around the homeland, in the order they are filled: east first,
 * then round the ring. The same order the world view lays regions out in.
 */
const RING: readonly (readonly [number, number, string])[] = [
  [1, 0, "Eastern"],
  [1, 1, "South-eastern"],
  [0, 1, "Southern"],
  [-1, 1, "South-western"],
  [-1, 0, "Western"],
  [-1, -1, "North-western"],
  [0, -1, "Northern"],
  [1, -1, "North-eastern"],
];

/** The region at the middle of the map: the one with the lowest id. */
export function homelandOf<T extends { id: number; discovered: boolean }>(
  regions: readonly T[],
): T | undefined {
  return [...regions].filter((region) => region.discovered).sort((a, b) => a.id - b.id)[0];
}

/** A region to be created when the year is saved. */
export interface NewRegion {
  name: string;
  terrain: TerrainType;
  capacity: number;
  mapX: number;
  mapY: number;
  /** The regions it borders: every discovered region beside its place on the map. */
  linkedRegionIds: number[];
}

/**
 * The next region to open, or null when the map is full. Its place is the next
 * in the ring, its terrain is rolled, and it borders every region already
 * found that sits beside it: always the homeland.
 */
export function openRegion(
  regions: readonly (YearRegion & { mapX?: number; mapY?: number })[],
  alreadyOpening: number,
  rng: Rng,
  ruleset: Ruleset,
): NewRegion | null {
  const known = regions.filter((region) => region.discovered);
  const homeland = homelandOf(regions);
  const place = RING[known.length - 1 + alreadyOpening];
  if (!homeland || known.length + alreadyOpening >= ruleset.regions.max || !place) return null;
  const [mapX, mapY, direction] = place;
  const terrain = rollTerrain(rng, ruleset);
  return {
    name: `${direction} ${TERRAIN_NAMES[terrain].toLowerCase()}`,
    terrain,
    capacity: Math.max(Math.round(homeland.capacity * ruleset.terrain[terrain].room), 1),
    mapX,
    mapY,
    linkedRegionIds: known
      .filter(
        (region) =>
          Math.abs((region.mapX ?? 0) - mapX) <= 1 && Math.abs((region.mapY ?? 0) - mapY) <= 1,
      )
      .map((region) => region.id),
  };
}

/** True when two regions border each other. */
export function linked(
  links: readonly (readonly [number, number])[] | undefined,
  a: number,
  b: number,
): boolean {
  return (links ?? []).some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

/** The regions bordering one region. */
export function neighboursOf(
  links: readonly (readonly [number, number])[] | undefined,
  regionId: number,
): number[] {
  return (links ?? [])
    .filter(([a, b]) => a === regionId || b === regionId)
    .map(([a, b]) => (a === regionId ? b : a))
    .sort((a, b) => a - b);
}

/**
 * Moves everyone who chose Migrate to the region they chose, when it is a
 * discovered region bordering their own. Anyone whose choice is not (it should
 * have been refused when submitted) stays where they are. They produced
 * nothing this year: the tally has already counted them as migrants.
 */
export function applyMigration(state: YearState): YearCharacter[] {
  const discovered = new Set(
    state.regions.filter((region) => region.discovered).map((region) => region.id),
  );
  return state.characters.map((character) => {
    const target = character.targetRegionId;
    if (!character.alive || character.action !== "migrate" || target === null) return character;
    if (!discovered.has(target) || !linked(state.regionLinks, character.regionId, target)) {
      return character;
    }
    return { ...character, regionId: target };
  });
}

/**
 * Where the next newborn goes: the discovered region with the most free room,
 * the lowest id on a tie. `people` is how many live in each region now,
 * counting those already placed this year.
 */
export function pickBirthRegion(
  rooms: readonly { regionId: number; room: number }[],
  people: ReadonlyMap<number, number>,
): number | null {
  let best: { regionId: number; free: number } | null = null;
  for (const entry of [...rooms].sort((a, b) => a.regionId - b.regionId)) {
    const free = entry.room - (people.get(entry.regionId) ?? 0);
    if (!best || free > best.free) best = { regionId: entry.regionId, free };
  }
  return best?.regionId ?? null;
}

/** How many of the living are in each region. */
export function peopleByRegion(state: YearState): Map<number, number> {
  const people = new Map<number, number>();
  for (const character of livingCharacters(state)) {
    people.set(character.regionId, (people.get(character.regionId) ?? 0) + 1);
  }
  return people;
}

/** True once enough of the living hold Trade for the regions to share one food store. */
export function foodIsShared(state: YearState, ruleset: Ruleset): boolean {
  const living = livingCharacters(state);
  if (living.length === 0) return false;
  const traders = living.filter((character) => character.skillId === "trade").length;
  return traders / living.length >= ruleset.regions.tradeUnlockShare && traders > 0;
}
