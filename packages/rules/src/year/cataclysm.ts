import type { Rng } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import type { YearStepHandler } from "./pipeline";
import { type YearState, livingCharacters, withSummary } from "./state";
import { applyToll } from "./survival";

/**
 * Cataclysms: random disasters no player can cause or prevent.
 *
 * Every year there is a small hidden chance of one. After one strikes, none can
 * strike for a while. When one does, three more rolls set how bad it is, what it
 * is, and how many it is expected to take. It falls on whoever attrition left.
 */

export const CATACLYSM_TIERS = ["minor", "major", "extinction"] as const;
export type CataclysmTier = (typeof CATACLYSM_TIERS)[number];

export interface CataclysmType {
  /** Also recorded as the cause of death. */
  id: string;
  name: string;
  /** True for events that destroy stored food. */
  damagesFood: boolean;
  /** Tiers this event can take. A meteor is never minor. */
  tiers: readonly CataclysmTier[];
}

/** The events possible in the Stone Age. Later eras add to these in their own part. */
export const STONE_AGE_CATACLYSMS: readonly CataclysmType[] = [
  { id: "megadrought", name: "Megadrought", damagesFood: true, tiers: CATACLYSM_TIERS },
  { id: "great_flood", name: "Great flood", damagesFood: true, tiers: CATACLYSM_TIERS },
  { id: "earthquake", name: "Earthquake", damagesFood: false, tiers: CATACLYSM_TIERS },
  { id: "volcanic_winter", name: "Volcanic winter", damagesFood: true, tiers: CATACLYSM_TIERS },
  { id: "ice_age", name: "Ice age", damagesFood: true, tiers: CATACLYSM_TIERS },
  { id: "meteor_impact", name: "Meteor impact", damagesFood: true, tiers: ["major", "extinction"] },
];

/** True when a cataclysm may strike this year: none has struck within the lockout. */
export function cataclysmPossible(
  year: number,
  lastCataclysmYear: number | null,
  ruleset: Ruleset,
): boolean {
  return lastCataclysmYear === null || year - lastCataclysmYear > ruleset.cataclysm.lockoutDays;
}

/** Picks a tier by the ruleset's shares. Extinction-level takes what minor and major leave. */
export function rollTier(rng: Rng, ruleset: Ruleset): CataclysmTier {
  const { minor, major } = ruleset.cataclysm.tiers;
  const roll = rng.next();
  if (roll < minor.share) return "minor";
  if (roll < minor.share + major.share) return "major";
  return "extinction";
}

/** The share of the living a cataclysm of this tier is expected to take. */
export function rollToll(tier: CataclysmTier, rng: Rng, ruleset: Ruleset): number {
  const { tollMin, tollMax } = ruleset.cataclysm.tiers[tier];
  return tollMin + rng.next() * (tollMax - tollMin);
}

export interface CataclysmRoll {
  tier: CataclysmTier;
  type: CataclysmType;
  toll: number;
}

/**
 * The yearly check. Returns the cataclysm that strikes, or null. The same number
 * of random numbers is drawn whether or not one fires, so the stream never
 * depends on the outcome.
 */
export function rollCataclysm(
  input: { year: number; lastCataclysmYear: number | null },
  rng: Rng,
  ruleset: Ruleset,
  types: readonly CataclysmType[] = STONE_AGE_CATACLYSMS,
): CataclysmRoll | null {
  const fires = rng.chance(ruleset.cataclysm.dailyChance);
  const tier = rollTier(rng, ruleset);
  const toll = rollToll(tier, rng, ruleset);
  const possible = types.filter((type) => type.tiers.includes(tier));
  const pick = rng.next();

  if (!fires || possible.length === 0) return null;
  if (!cataclysmPossible(input.year, input.lastCataclysmYear, ruleset)) return null;
  const type = possible[Math.min(Math.floor(pick * possible.length), possible.length - 1)]!;
  return { tier, type, toll };
}

/** Applies a cataclysm to the world: deaths among the living, and stored food if it damages food. */
export function strike(
  state: YearState,
  roll: CataclysmRoll,
  rng: Rng,
  ruleset: Ruleset,
): YearState {
  const { state: after, record } = applyToll(state, {
    toll: roll.toll,
    cause: roll.type.id,
    rng,
    ruleset,
    indiscriminateShare: ruleset.cataclysm.indiscriminateShare,
  });

  const regions = roll.type.damagesFood
    ? after.regions.map((region) => ({
        ...region,
        // Stored food is lost in the same proportion as the toll.
        foodReserve: region.foodReserve * (1 - roll.toll),
      }))
    : after.regions;

  return withSummary(
    {
      ...after,
      regions,
      world: { ...after.world, lastCataclysmYear: state.world.year },
    },
    "cataclysm",
    {
      type: roll.type.id,
      name: roll.type.name,
      tier: roll.tier,
      foodDamaged: roll.type.damagesFood,
      ...record,
    },
  );
}

export const cataclysm: YearStepHandler = {
  name: "cataclysm",
  run(state, { ruleset, rng }) {
    const roll = rollCataclysm(
      { year: state.world.year, lastCataclysmYear: state.world.lastCataclysmYear },
      rng,
      ruleset,
    );
    // Nothing is recorded in a year without one: there is no risk indicator to publish.
    if (!roll || livingCharacters(state).length === 0) return state;
    return strike(state, roll, rng, ruleset);
  },
};
