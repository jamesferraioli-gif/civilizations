import type { Ruleset } from "../ruleset/schema";
import type { YearState } from "../year/state";
import { worldScale } from "../year/births";
import { livingCharacters } from "../year/state";
import { FIRST_STRUCTURE, STRUCTURES } from "./catalogue";
import {
  type PoliticsState,
  SCALE_IDS,
  type ScaleId,
  type Scales,
  type StructureDef,
  type StructureEffects,
} from "./schema";

/**
 * Which structure a society is in, how strained it is, and what the structure
 * changes while it lasts.
 */

/** Effects that change nothing. What every world has until it has politics. */
export const NEUTRAL_EFFECTS: StructureEffects = {
  foodOutput: 1,
  reserveCap: 1,
  discovery: 1,
  goldPay: 1,
  goldPerLevel: 0,
  stabilityRecovery: 1,
  stabilityLoss: 1,
  starvationToll: 1,
  disasterToll: 1,
  evenHunger: 0,
  evenDieOff: 0,
  levelOutput: 1,
  skillProtection: 1,
  unskilledExposure: 1,
  bandWidth: 1,
  strainsWithSize: false,
  needsTurnout: false,
  ruler: false,
  later: { projectSpeed: 1, populationCap: 1, regionUpkeep: 0 },
};

const BY_ID: ReadonlyMap<string, StructureDef> = new Map(
  STRUCTURES.map((structure) => [structure.id, structure]),
);

export function findStructure(id: string): StructureDef | undefined {
  return BY_ID.get(id);
}

/** The structure a world is in. An id no longer in the catalogue reads as the first structure. */
export function structureOf(politics: Pick<PoliticsState, "structureId">): StructureDef {
  return BY_ID.get(politics.structureId) ?? BY_ID.get(FIRST_STRUCTURE)!;
}

/** True when the structure can exist in the era at all. */
export function structureAllowed(structure: StructureDef, era: number): boolean {
  return structure.fromEra <= era;
}

/** True when the era has left the structure behind. */
export function outOfItsTime(structure: StructureDef, era: number): boolean {
  return structure.untilEra !== undefined && era > structure.untilEra;
}

/** True when a society can move into the structure in this era, other than by collapse. */
export function structureOpen(structure: StructureDef, era: number): boolean {
  return structureAllowed(structure, era) && !outOfItsTime(structure, era);
}

/** Everything a structure changes, with what it leaves alone filled in. */
export function structureEffects(structure: StructureDef): StructureEffects {
  const { later, ...effects } = structure.effects;
  return { ...NEUTRAL_EFFECTS, ...effects, later: { ...NEUTRAL_EFFECTS.later, ...later } };
}

/** How far apart two positions on the three scales are. */
export function distance(a: Scales, b: Scales): number {
  return Math.hypot(...SCALE_IDS.map((scale) => a[scale] - b[scale]));
}

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** Holds a reading to the scale: -1 to 1. */
export function onScale(value: number): number {
  return clamp(value, -1, 1);
}

/** The politics of a world that has none recorded: the nearest structure its era allows. */
export function initialPolitics(era: number, year: number): PoliticsState {
  const first = BY_ID.get(FIRST_STRUCTURE)!;
  // A world already past the Stone Age starts from the middle of the scales.
  const origin: Scales = { power: 0, economy: 0, rule: 0 };
  const allowed = STRUCTURES.filter((structure) => structureAllowed(structure, era));
  const structure =
    era <= first.fromEra
      ? first
      : allowed.reduce((best, candidate) =>
          distance(candidate.centre, origin) < distance(best.centre, origin) ? candidate : best,
        );
  return {
    structureId: structure.id,
    scales: { ...structure.centre },
    sinceYear: year,
    strain: 0,
    strainYears: 0,
    turnout: 1,
    ruler: null,
  };
}

/** Which end of which scale is straining a structure. */
export interface StrainCause {
  scale: ScaleId;
  /** 1 for the concentrated, collective or ordered end; -1 for the other. */
  side: 1 | -1;
}

export interface Strain {
  /** 0 when the structure fits the society, 1 when it could hardly fit less. */
  level: number;
  /** The scale furthest out. Null with no strain. */
  cause: StrainCause | null;
}

/**
 * How strained a structure is. A scale strains it in two ways: by sitting far
 * from the structure's own position, in either direction, and by nearing either
 * end of the scale, which strains any structure at all. Both ends count the same.
 */
export function strainOf(
  structure: StructureDef,
  scales: Scales,
  ruleset: Ruleset,
  /** The era, for a structure the age has left behind. Missing: not considered. */
  era?: number,
): Strain {
  const { tolerance, strainSpan, extremeFrom, outdatedStrain } = ruleset.politics;
  // Out of its time: strained whatever the scales say, with no scale to blame.
  let level = era !== undefined && outOfItsTime(structure, era) ? outdatedStrain : 0;
  let cause: StrainCause | null = null;
  for (const scale of SCALE_IDS) {
    const gap = scales[scale] - structure.centre[scale];
    const fromCentre = Math.max(Math.abs(gap) - tolerance, 0) / strainSpan;
    const fromEnd = Math.max(Math.abs(scales[scale]) - extremeFrom, 0) / (1 - extremeFrom);
    const worst = Math.min(Math.max(fromCentre, fromEnd), 1);
    if (worst > level) {
      level = worst;
      // The end being neared when that is what strains; otherwise the way it has moved.
      const toward = fromEnd >= fromCentre ? scales[scale] : gap;
      cause = { scale, side: toward >= 0 ? 1 : -1 };
    }
  }
  return { level, cause };
}

export type StrainLevel = "none" | "elevated" | "high";

export function strainLevel(strain: number, ruleset: Ruleset): StrainLevel {
  const { elevatedFrom, highFrom } = ruleset.politics;
  return strain >= highFrom ? "high" : strain >= elevatedFrom ? "elevated" : "none";
}

/**
 * The structure a society drifts into without a break, if any: whichever
 * structure the era allows that the scales now sit nearest to, when that is
 * nearer than the present one by a clear margin. The margin is why entering a
 * structure takes more than staying in it, so a society on a boundary does not
 * flicker between two.
 */
export function gentleDrift(
  structure: StructureDef,
  scales: Scales,
  era: number,
  ruleset: Ruleset,
): StructureDef | null {
  const here = distance(scales, structure.centre);
  let best: StructureDef | null = null;
  let bestDistance = here - ruleset.politics.switchMargin;
  for (const neighbour of STRUCTURES) {
    if (neighbour.id === structure.id || !structureOpen(neighbour, era)) continue;
    const there = distance(scales, neighbour.centre);
    if (there < bestDistance) {
      best = neighbour;
      bestDistance = there;
    }
  }
  return best;
}

/**
 * Where a break lands. A collapse lands in the first of the structure's
 * collapse landings the era allows. Any other break lands in whichever of its
 * snap landings sits nearest to where the scales are now, so the same crisis
 * ends in different places in different worlds. With none of those open it
 * lands in the nearest structure of any kind, and with nothing else at all the
 * structure re-forms as itself.
 */
export function snapLanding(
  structure: StructureDef,
  scales: Scales,
  era: number,
  collapse: boolean,
): StructureDef {
  const found = (ids: readonly string[]) =>
    ids.map((id) => BY_ID.get(id)).filter((entry): entry is StructureDef => !!entry);
  if (collapse) {
    // A collapse can fall back to a structure the age had left behind.
    const [landing] = found(structure.collapsesTo).filter((entry) => structureAllowed(entry, era));
    if (landing) return landing;
  }
  // Something else, where the era has anything else to offer.
  const candidates = found(structure.snapsTo).filter(
    (entry) => entry.id !== structure.id && structureOpen(entry, era),
  );
  // With none of its usual landings open, whatever else the era has.
  const open =
    candidates.length > 0
      ? candidates
      : STRUCTURES.filter((entry) => entry.id !== structure.id && structureOpen(entry, era));
  if (open.length === 0) return structure;
  return open.reduce((best, candidate) =>
    distance(scales, candidate.centre) < distance(scales, best.centre) ? candidate : best,
  );
}

/** What politics changes this year, worked out once for every rule that asks. */
export interface PoliticalEffects extends StructureEffects {
  /** Food output including the ruler's ability. */
  foodFactor: number;
  /** Stability's recovery including size, turnout and strain. */
  recoveryFactor: number;
}

const NEUTRAL_POLITICAL: PoliticalEffects = {
  ...NEUTRAL_EFFECTS,
  foodFactor: 1,
  recoveryFactor: 1,
};

/**
 * The effects of the structure the world began the year in. A world with no
 * politics gets effects that change nothing, so every number stays as it was.
 */
export function politicalEffects(
  state: Pick<YearState, "world" | "characters">,
  ruleset: Ruleset,
): PoliticalEffects {
  const politics = state.world.politics;
  if (!politics) return NEUTRAL_POLITICAL;
  const effects = structureEffects(structureOf(politics));
  const { sizeRecoveryFloor, strainRecoveryWeight } = ruleset.politics;
  // The size a tribal council holds together grows with the size of the world.
  const comfortSize = ruleset.politics.comfortSize * worldScale(ruleset, state.world.sizedFor);

  let recovery = effects.stabilityRecovery;
  if (effects.strainsWithSize) {
    // Full recovery up to the comfortable size, falling to the floor at twice it.
    const over = Math.max(livingCharacters(state as YearState).length - comfortSize, 0);
    const kept = Math.max(1 - over / comfortSize, sizeRecoveryFloor);
    recovery *= Math.min(kept, 1);
  }
  if (effects.needsTurnout) recovery *= clamp(politics.turnout, 0, 1);
  recovery *= 1 - strainRecoveryWeight * clamp(politics.strain, 0, 1);

  return {
    ...effects,
    foodFactor: effects.foodOutput * (effects.ruler && politics.ruler ? politics.ruler.quality : 1),
    recoveryFactor: recovery,
  };
}
