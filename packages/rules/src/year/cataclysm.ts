import type { Rng } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import { politicalEffects } from "../politics/structures";
import type { YearStepHandler } from "./pipeline";
import { type YearState, livingCharacters, withSummary } from "./state";
import { applyToll } from "./survival";

/**
 * Cataclysms: random disasters no player can cause or prevent.
 *
 * Every year there is a small hidden chance of one. After one strikes, none can
 * strike for a while. When one does, further rolls set how bad it is, what it
 * is, how many it is expected to take and how long output suffers. It falls on
 * whoever attrition left.
 *
 * Stone Age events only. Skills that soften an event, and events of later eras,
 * belong to the event catalogue.
 */

export const CATACLYSM_TIERS = ["minor", "major", "extinction"] as const;
export type CataclysmTier = (typeof CATACLYSM_TIERS)[number];

export interface CataclysmType {
  /** Also recorded as the cause of death. */
  id: string;
  name: string;
  /** Tiers this event can take. A meteor is never minor. */
  tiers: readonly CataclysmTier[];
  /** What kind of disaster it is: a skill tagged with any of these protects against it. */
  tags?: readonly string[];
}

/** The events possible in the Stone Age. */
export const STONE_AGE_CATACLYSMS: readonly CataclysmType[] = [
  { id: "megadrought", name: "Megadrought", tiers: CATACLYSM_TIERS, tags: ["drought", "famine"] },
  { id: "great_flood", name: "Great flood", tiers: CATACLYSM_TIERS, tags: ["flood"] },
  { id: "earthquake", name: "Earthquake", tiers: CATACLYSM_TIERS, tags: ["earthquake"] },
  {
    id: "volcanic_winter",
    name: "Volcanic winter",
    tiers: CATACLYSM_TIERS,
    tags: ["climate", "famine"],
  },
  { id: "ice_age", name: "Ice age", tiers: CATACLYSM_TIERS, tags: ["climate", "famine"] },
  { id: "meteor_impact", name: "Meteor impact", tiers: ["major", "extinction"], tags: ["climate"] },
];

/**
 * True when a cataclysm may strike this year. After one in year Y, the years up
 * to Y + lockout - 1 are closed and year Y + lockout is open again. Counted in
 * game years, never by the clock, so a late or repeated run changes nothing.
 */
export function cataclysmPossible(
  year: number,
  lastCataclysmYear: number | null,
  ruleset: Ruleset,
): boolean {
  return lastCataclysmYear === null || year - lastCataclysmYear >= ruleset.cataclysm.lockoutDays;
}

/** Picks a tier by the ruleset's shares. Extinction-level takes what minor and major leave. */
export function rollTier(rng: Rng, ruleset: Ruleset): CataclysmTier {
  const { minor, major } = ruleset.cataclysm.tiers;
  const roll = rng.next();
  if (roll < minor.share) return "minor";
  if (roll < minor.share + major.share) return "major";
  return "extinction";
}

export interface CataclysmResult {
  tier: CataclysmTier;
  type: CataclysmType;
  /** The share of the living it is expected to take. */
  toll: number;
  /** How many years after this one output stays reduced. */
  effectYears: number;
  /** What output is multiplied by in those years. */
  outputMultiplier: number;
}

/**
 * The yearly check. Returns the cataclysm that strikes, or null.
 *
 * Whether it fires, how bad it is and what it is are drawn from three separate
 * streams, so a rare tier is no likelier to come with one event than another.
 * Every stream is drawn every year, lockout or not, so a replay never depends
 * on what happened before.
 */
export function rollCataclysm(
  input: { year: number; lastCataclysmYear: number | null },
  ruleset: Ruleset,
  stream: (key: string) => Rng,
  types: readonly CataclysmType[] = STONE_AGE_CATACLYSMS,
): CataclysmResult | null {
  const fires = stream("fire").chance(ruleset.cataclysm.dailyChance);

  const severity = stream("tier");
  const tier = rollTier(severity, ruleset);
  const { tollMin, tollMax, effectYearsMin, effectYearsMax, outputMultiplier } =
    ruleset.cataclysm.tiers[tier];
  const toll = tollMin + severity.next() * (tollMax - tollMin);
  const effectYears = severity.int(effectYearsMin, effectYearsMax);

  const possible = types.filter((type) => type.tiers.includes(tier));
  const pick = stream("type").next();

  if (!fires || possible.length === 0) return null;
  if (!cataclysmPossible(input.year, input.lastCataclysmYear, ruleset)) return null;
  const type = possible[Math.min(Math.floor(pick * possible.length), possible.length - 1)]!;
  return { tier, type, toll, effectYears, outputMultiplier };
}

/**
 * Applies a cataclysm: deaths among the living through the survival selection,
 * and reduced output for the years that follow.
 */
export function strike(
  state: YearState,
  result: CataclysmResult,
  ruleset: Ruleset,
  stream: (key: string | number) => Rng,
): YearState {
  const { state: after, record } = applyToll(state, {
    // The political structure can soften a disaster or make it worse.
    toll: Math.min(result.toll * politicalEffects(state, ruleset).disasterToll, 1),
    cause: "cataclysm",
    causeOfDeath: result.type.id,
    causeTags: result.type.tags,
    ruleset,
    stream,
  });
  const year = state.world.year;

  return withSummary(
    {
      ...after,
      world: {
        ...after.world,
        lastCataclysmYear: year,
        outputMultiplier: result.outputMultiplier,
        outputPenaltyUntilYear: year + result.effectYears,
      },
      cataclysm: {
        tier: result.tier,
        type: result.type.id,
        tollPct: result.toll,
        // Every discovered region: with one homeland there is nowhere else to strike.
        regionIds: state.regions.filter((region) => region.discovered).map((region) => region.id),
        effectYears: result.effectYears,
      },
    },
    "cataclysm",
    {
      type: result.type.id,
      name: result.type.name,
      tier: result.tier,
      effectYears: result.effectYears,
      outputMultiplier: result.outputMultiplier,
      ...record,
    },
  );
}

export const cataclysm: YearStepHandler = {
  name: "cataclysm",
  run(state, { ruleset, stream }) {
    const result = rollCataclysm(
      { year: state.world.year, lastCataclysmYear: state.world.lastCataclysmYear },
      ruleset,
      stream,
    );
    // Nothing is recorded in a year without one: there is no risk indicator to publish.
    if (!result || livingCharacters(state).length === 0) return state;
    return strike(state, result, ruleset, stream);
  },
};
