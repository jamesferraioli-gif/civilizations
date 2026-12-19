import { givesBenefit } from "../projects/engine";
import { neighboursOf, terrainOf } from "../regions/engine";
import { projectModifiers } from "../projects/engine";
import { type Rng, rngFor } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import { politicalEffects } from "../politics/structures";
import { crowdingCapacity } from "./attrition";
import {
  CATACLYSM_EVENTS,
  type CataclysmTier,
  type CataclysmType,
  LONGEST_WARNING,
} from "./cataclysm-events";
import { withModifier } from "./modifiers";
import type { YearStepHandler } from "./pipeline";
import {
  type YearCharacter,
  type YearRegion,
  type YearState,
  livingCharacters,
  withSummary,
} from "./state";
import { applyToll } from "./survival";
import { roundFood } from "./tally";

export {
  CATACLYSM_EVENTS,
  CATACLYSM_TIERS,
  LONGEST_WARNING,
  cataclysmEvent,
} from "./cataclysm-events";
export type { CataclysmEventId, CataclysmTier, CataclysmType } from "./cataclysm-events";

/**
 * Cataclysms: random disasters no player can cause or prevent.
 *
 * Every year there is a small hidden chance of one. After one strikes, none can
 * strike for a while. When one does, three more rolls set how bad it is, which
 * of the eight it is (from those possible in the era), how many it is expected
 * to take and how long output suffers. It falls on whoever attrition left.
 *
 * Nobody can prevent one, but a civilization can be ready: each event has
 * skills that soften it for everyone, by more the more people hold them, and
 * never completely. A few late-era skills let their holders see one coming.
 */

/** The name of the step, and so of its random streams: "cataclysm.fire", "cataclysm.type"... */
export const CATACLYSM_STEP = "cataclysm";

/** The events possible in the Stone Age, with the built-in numbers. For tests and documents. */
export const STONE_AGE_CATACLYSMS: readonly CataclysmType[] = CATACLYSM_EVENTS.filter(
  (event) => event.id !== "plague" && event.id !== "solar_storm",
);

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

/** The events that can strike in an era at a tier: past their era gate, and with any weight at all. */
export function possibleEvents(
  era: number,
  tier: CataclysmTier,
  ruleset: Ruleset,
  types: readonly CataclysmType[] = CATACLYSM_EVENTS,
): CataclysmType[] {
  return types.filter((type) => {
    const tuning = ruleset.cataclysm.events[type.id];
    return tuning.eraFrom <= era && tuning.weight > 0 && type.tiers.includes(tier);
  });
}

/**
 * The third roll: which event. One number is always drawn. Each possible event
 * is as likely as its weight in the ruleset makes it. Null when the era and
 * tier leave none.
 */
export function pickEvent(
  era: number,
  tier: CataclysmTier,
  rng: Rng,
  ruleset: Ruleset,
  types: readonly CataclysmType[] = CATACLYSM_EVENTS,
): CataclysmType | null {
  const pick = rng.next();
  const possible = possibleEvents(era, tier, ruleset, types);
  if (possible.length === 0) return null;
  const weight = (type: CataclysmType) => ruleset.cataclysm.events[type.id].weight;
  const total = possible.reduce((sum, type) => sum + weight(type), 0);
  let left = pick * total;
  for (const type of possible) {
    left -= weight(type);
    if (left < 0) return type;
  }
  return possible[possible.length - 1]!;
}

export interface CataclysmResult {
  tier: CataclysmTier;
  type: CataclysmType;
  /** The share of the living the tier is expected to take, before the event's own factors. */
  toll: number;
  /** How many years after this one the tier's loss of output lasts, before the event's factor. */
  effectYears: number;
  /** What output is multiplied by in those years, before the event's factor. */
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
  input: { year: number; lastCataclysmYear: number | null; era?: number },
  ruleset: Ruleset,
  stream: (key: string) => Rng,
  types: readonly CataclysmType[] = CATACLYSM_EVENTS,
): CataclysmResult | null {
  const fires = stream("fire").chance(ruleset.cataclysm.dailyChance);

  const severity = stream("tier");
  const tier = rollTier(severity, ruleset);
  const { tollMin, tollMax, effectYearsMin, effectYearsMax, outputMultiplier } =
    ruleset.cataclysm.tiers[tier];
  const toll = tollMin + severity.next() * (tollMax - tollMin);
  const effectYears = severity.int(effectYearsMin, effectYearsMax);

  const type = pickEvent(input.era ?? 1, tier, stream("type"), ruleset, types);

  if (!fires || !type) return null;
  if (!cataclysmPossible(input.year, input.lastCataclysmYear, ruleset)) return null;
  return { tier, type, toll, effectYears, outputMultiplier };
}

/**
 * How much of an event a civilization's skills remove, from 0 to the ruleset's
 * cap. Everyone holding one of the event's protecting skills counts, an
 * upgraded holder for more. It is never 1: nobody is immune.
 */
export function mitigation(
  state: Pick<YearState, "characters">,
  type: Pick<CataclysmType, "mitigatingSkills">,
  ruleset: Ruleset,
): number {
  const living = state.characters.filter((character) => character.alive);
  if (living.length === 0) return 0;
  const { perShare, perUpgrade, cap } = ruleset.cataclysm.mitigation;
  let weight = 0;
  for (const character of living) {
    if (!character.skillId || !type.mitigatingSkills.includes(character.skillId)) continue;
    weight += 1 + perUpgrade * Math.max((character.skillLevel ?? 1) - 1, 0);
  }
  return Math.min(Math.max((weight / living.length) * perShare, 0), cap);
}

/** True when anyone alive holds a skill that warns of this event. */
export function sawItComing(
  state: Pick<YearState, "characters">,
  type: Pick<CataclysmType, "warnings">,
): boolean {
  const skills = (type.warnings ?? []).map((warning) => warning.skillId);
  return state.characters.some(
    (character) => character.alive && !!character.skillId && skills.includes(character.skillId),
  );
}

/** People against what the land they know can hold: 1 is full. 0 when there is no land. */
function crowding(state: YearState, ruleset: Ruleset, only?: readonly number[]) {
  const regions = state.regions.filter(
    (region) => region.discovered && (!only || only.includes(region.id)),
  );
  const ids = new Set(regions.map((region) => region.id));
  const living = livingCharacters(state).filter((character) => ids.has(character.regionId));
  const room = regions.reduce((sum, region) => sum + crowdingCapacity(state, region, ruleset), 0);
  const overall = room > 0 ? living.length / room : 0;
  const byRegion = new Map<number, number>();
  for (const region of regions) {
    const capacity = crowdingCapacity(state, region, ruleset);
    const here = living.filter((character) => character.regionId === region.id).length;
    // Against the average: a region twice as crowded as the rest is hit twice as hard.
    byRegion.set(region.id, overall > 0 && capacity > 0 ? here / capacity / overall : 1);
  }
  return { overall, byRegion };
}

/**
 * How much harder each region is hit than the rest, for an event that feeds on
 * crowding. Sewers take crowding out of disease: a region with them is hit as
 * an ordinary one would be, however full it is.
 */
function regionFactors(state: YearState, result: CataclysmResult, ruleset: Ruleset) {
  const factors = new Map(crowding(state, ruleset).byRegion);
  if (result.type.id !== "plague") return factors;
  for (const regionId of projectModifiers(state, ruleset).sewersRegions) {
    factors.set(regionId, Math.min(factors.get(regionId) ?? 1, 1));
  }
  return factors;
}

/** How readily an event strikes a region's terrain. 0: never. Not named: 1. */
export function hazardWeight(terrain: string, eventId: string, ruleset: Ruleset): number {
  const hazards = terrainOf(terrain, ruleset).hazards as Partial<Record<string, number>>;
  return hazards[eventId] ?? 1;
}

/**
 * The regions a cataclysm strikes. An extinction-level event strikes every
 * discovered region. A minor one strikes one region; a major one strikes one
 * and up to the ruleset's number of its neighbours. The first is picked by how
 * readily the event strikes each terrain, and more readily where more people
 * live; a region whose terrain the event never strikes is never picked, as the
 * first or as a neighbour. Empty when there is nowhere it can strike at all.
 * One number is always drawn.
 */
export function pickAffectedRegions(
  state: YearState,
  result: Pick<CataclysmResult, "tier" | "type">,
  ruleset: Ruleset,
  rng: Rng,
): number[] {
  const pick = rng.next();
  const discovered = state.regions.filter((region) => region.discovered);
  if (result.tier === "extinction" || result.type.everywhere) {
    return discovered.map((region) => region.id);
  }
  const people = new Map<number, number>();
  for (const character of livingCharacters(state)) {
    people.set(character.regionId, (people.get(character.regionId) ?? 0) + 1);
  }
  const hazard = (region: YearRegion) => hazardWeight(region.terrain, result.type.id, ruleset);
  const weight = (region: YearRegion) => hazard(region) * ((people.get(region.id) ?? 0) + 1);
  const total = discovered.reduce((sum, region) => sum + weight(region), 0);
  if (total <= 0) return [];
  let left = pick * total;
  let first = discovered.find((region) => hazard(region) > 0)!;
  for (const region of discovered) {
    left -= weight(region);
    if (left < 0) {
      first = region;
      break;
    }
  }
  if (result.tier === "minor") return [first.id];
  const byId = new Map(discovered.map((region) => [region.id, region]));
  const spread = neighboursOf(state.regionLinks, first.id)
    .map((id) => byId.get(id))
    .filter((region): region is YearRegion => !!region && hazard(region) > 0)
    // The likeliest ground first, then the lower id, so a replay picks the same.
    .sort((a, b) => hazard(b) - hazard(a) || a.id - b.id)
    .slice(0, ruleset.regions.majorSpread);
  return [first.id, ...spread.map((region) => region.id)].sort((a, b) => a - b);
}

/**
 * A toll that falls first on the regions struck. The dead are drawn from the
 * people there; someone elsewhere dies only when the toll is more than the
 * struck regions can give. Who dies within each group is decided by the shared
 * survival selection, exactly as in any die-off.
 */
export function regionalToll(
  state: YearState,
  struck: readonly number[],
  input: Parameters<typeof applyToll>[1],
): ReturnType<typeof applyToll> {
  const living = livingCharacters(state);
  const here = living.filter((character) => struck.includes(character.regionId));
  // Everywhere, or nowhere in particular: the ordinary toll.
  if (here.length === living.length) return applyToll(state, input);
  const need = input.toll * living.length;
  if (need <= 0) return applyToll(state, input);
  const cap = input.ruleset.risk.probabilityCap;
  const only = (characters: readonly YearCharacter[]) => ({ ...state, characters });
  const first =
    here.length > 0
      ? applyToll(only(here), { ...input, toll: Math.min(need / here.length, cap) })
      : null;
  const taken = first ? Math.min(need / here.length, cap) * here.length : 0;
  const elsewhere = living.filter((character) => !struck.includes(character.regionId));
  const spill = need - taken;
  const second =
    spill > Number.EPSILON && elsewhere.length > 0
      ? applyToll(only(elsewhere), {
          ...input,
          toll: Math.min(spill / elsewhere.length, cap),
          stream: (key) => input.stream(`spill.${key}`),
        })
      : null;
  const fate = new Map<number, YearCharacter>();
  for (const result of [first, second]) {
    for (const character of result?.state.characters ?? []) fate.set(character.id, character);
  }
  const record = (first ?? second)!.record;
  const deaths = (first?.record.deaths ?? 0) + (second?.record.deaths ?? 0);
  return {
    state: {
      ...state,
      characters: state.characters.map((character) => fate.get(character.id) ?? character),
    },
    scores: (first ?? second)!.scores,
    record: { ...record, toll: input.toll, living: living.length, expectedDeaths: need, deaths },
  };
}

/** What an event did, beyond who it took. All of it is public. */
export interface CataclysmDamage {
  /** The share of the damage the civilization's skills removed. */
  mitigation: number;
  /** True when holders of a warning skill saw it coming. */
  warned: boolean;
  /** The toll after the event's own factors and mitigation. */
  toll: number;
  /** What output is multiplied by afterwards, and for how many years. */
  outputMultiplier: number;
  effectYears: number;
  /** The share of the food in store that was lost. */
  reserveLost: number;
  /** What the population cap is multiplied by while the effect lasts. 1: unchanged. */
  capMultiplier: number;
  buildingsDamaged: boolean;
}

/**
 * Sizes an event's damage: the tier's toll and loss of output, changed by the
 * event's own factors, by crowding and trade where the event feeds on them, and
 * reduced by mitigation and warning.
 */
export function eventDamage(
  state: YearState,
  result: CataclysmResult,
  ruleset: Ruleset,
  /** The regions it strikes. Missing: every discovered region. */
  struck?: readonly number[],
): CataclysmDamage {
  const tuning = ruleset.cataclysm.events[result.type.id];
  const softened = mitigation(state, result.type, ruleset);
  const kept = 1 - softened;
  const warned = sawItComing(state, result.type);
  const living = livingCharacters(state);
  const traders =
    living.length > 0
      ? living.filter((character) => character.skillId === "trade").length / living.length
      : 0;
  // Crowding where it strikes: twice as crowded, and an earthquake takes twice the share.
  const density = Math.max(
    1 + tuning.densityWeight * (crowding(state, ruleset, struck).overall - 1),
    0,
  );
  const trade = 1 + tuning.tradeWeight * traders;
  const built = projectModifiers(state, ruleset);
  // What the standing projects take off this kind of disaster.
  const shelter =
    result.type.id === "megadrought"
      ? built.droughtTollMult
      : result.type.id === "plague"
        ? built.plagueTollMult
        : result.type.id === "meteor_impact"
          ? built.meteorTollMult
          : 1;
  // A Seed vault halves how long food takes to recover from the worst.
  const recovery = result.tier === "extinction" ? built.seedVaultRecoveryMult : 1;
  const toll =
    result.toll *
    shelter *
    tuning.tollFactor *
    density *
    trade *
    kept *
    (warned ? 1 - ruleset.cataclysm.warnedTollReduction : 1) *
    // The political structure can soften a disaster or make it worse.
    politicalEffects(state, ruleset).disasterToll;
  return {
    mitigation: softened,
    warned,
    toll: Math.min(Math.max(toll, 0), 1),
    outputMultiplier: 1 - (1 - result.outputMultiplier) * tuning.foodFactor * kept,
    effectYears: Math.max(Math.round(result.effectYears * tuning.yearsFactor * recovery), 1),
    reserveLost: tuning.reserveLoss * kept,
    capMultiplier: 1 - (1 - tuning.capMultiplier) * kept,
    buildingsDamaged: result.type.damagesBuildings === true,
  };
}

/**
 * Applies a cataclysm: its damage to food in store, to output and to room in
 * the years that follow, and deaths among the living through the shared
 * survival selection, so rest, missed turns and personal protection all weigh
 * exactly as they do in any die-off.
 */
export function strike(
  state: YearState,
  result: CataclysmResult,
  ruleset: Ruleset,
  stream: (key: string | number) => Rng,
  /** The regions it strikes. Missing: picked here, by terrain and where people are. */
  struckRegions?: readonly number[],
): YearState {
  // Where it strikes. An extinction-level event strikes everywhere.
  const picked = struckRegions ?? pickAffectedRegions(state, result, ruleset, stream("region"));
  // Called with nowhere to strike: it strikes everywhere, as it did before the map.
  const struck =
    picked.length > 0
      ? picked
      : state.regions.filter((region) => region.discovered).map((region) => region.id);
  const damage = eventDamage(state, result, ruleset, struck);
  const tuning = ruleset.cataclysm.events[result.type.id];
  const { state: after, record } = regionalToll(state, struck, {
    toll: damage.toll,
    cause: "cataclysm",
    causeOfDeath: result.type.id,
    causeTags: result.type.tags,
    protectiveSkills: result.type.mitigatingSkills,
    ...(tuning.densityWeight > 0 ? { regionFactors: regionFactors(state, result, ruleset) } : {}),
    ruleset,
    stream,
  });
  const year = state.world.year;
  // A Granary keeps part of its region's store out of a flood. Read before
  // anything is destroyed: a Granary lost to this flood still did its work.
  const granaries = new Set(
    (state.projectList ?? [])
      .filter((project) => project.type === "granary" && givesBenefit(project, year))
      .map((project) => project.regionId),
  );
  const lossIn = (regionId: number) =>
    damage.reserveLost *
    (granaries.has(regionId) ? ruleset.projectDefinitions.benefits.granaryFloodLoss : 1);

  let next: YearState = {
    ...after,
    // Food in store is lost where it struck, and nowhere else.
    regions: after.regions.map((region) =>
      struck.includes(region.id) && damage.reserveLost > 0
        ? { ...region, foodReserve: roundFood(region.foodReserve * (1 - lossIn(region.id))) }
        : region,
    ),
    world: {
      ...after.world,
      lastCataclysmYear: year,
      outputMultiplier: damage.outputMultiplier,
      outputPenaltyUntilYear: year + damage.effectYears,
    },
    cataclysm: {
      tier: result.tier,
      type: result.type.id,
      tollPct: damage.toll,
      regionIds: [...struck],
      effectYears: damage.effectYears,
    },
  };
  if (damage.capMultiplier < 1) {
    next = withModifier(next, {
      source: "cataclysm",
      type: result.type.id,
      fromYear: year,
      endsYear: year + damage.effectYears,
      values: { populationCap: damage.capMultiplier },
    });
  }

  return withSummary(next, "cataclysm", {
    type: result.type.id,
    name: result.type.name,
    tier: result.tier,
    effectYears: damage.effectYears,
    outputMultiplier: damage.outputMultiplier,
    harms: result.type.harms,
    mitigation: damage.mitigation,
    warned: damage.warned,
    reserveLost: damage.reserveLost,
    capMultiplier: damage.capMultiplier,
    buildingsDamaged: damage.buildingsDamaged,
    ...record,
  });
}

/** A cataclysm seen ahead of time. Private: only holders of a warning skill may be told. */
export interface WarnedEvent {
  /** The year it lands. */
  year: number;
  type: string;
  tier: CataclysmTier;
}

/** The name the design gives to applying an event's damage: the same function as strike. */
export const applyEventDamage = strike;

/**
 * The cataclysms due in the next few years, as things stand.
 *
 * A year's rolls depend only on the world's seed, the year and the ruleset, so
 * they can be worked out before the year comes. That is what a warning is: the
 * event still lands in its own year, exactly as drawn. The era is taken as it
 * is now; if the civilization enters a new era first, what comes may differ,
 * and the forecast is made again every year.
 */
export function forecastCataclysms(
  world: { seed: number; year: number; era: number; lastCataclysmYear: number | null },
  ruleset: Ruleset,
  horizon: number = LONGEST_WARNING,
): WarnedEvent[] {
  const warned: WarnedEvent[] = [];
  let last = world.lastCataclysmYear;
  for (let ahead = 1; ahead <= horizon; ahead++) {
    const year = world.year + ahead;
    const result = rollCataclysm(
      { year, lastCataclysmYear: last, era: world.era },
      ruleset,
      (key) => rngFor(world.seed, year, `${CATACLYSM_STEP}.${key}`),
    );
    if (!result) continue;
    warned.push({ year, type: result.type.id, tier: result.tier });
    last = year;
  }
  return warned;
}

/**
 * What one character is told is coming: only the events their own skill warns
 * of, and only once they are within that skill's reach. Nothing, for anyone
 * without such a skill.
 */
export function warningsFor(
  skillId: string | null | undefined,
  currentYear: number,
  warned: readonly Pick<WarnedEvent, "year" | "type">[],
): { type: string; name: string; inYears: number }[] {
  if (!skillId) return [];
  return warned.flatMap((event) => {
    const type = CATACLYSM_EVENTS.find((candidate) => candidate.id === event.type);
    const reach = type?.warnings?.find((warning) => warning.skillId === skillId)?.years ?? 0;
    const inYears = event.year - currentYear;
    return type && inYears >= 0 && inYears <= reach
      ? [{ type: type.id, name: type.name, inYears }]
      : [];
  });
}

export const cataclysm: YearStepHandler = {
  name: CATACLYSM_STEP,
  run(given, { ruleset, stream }) {
    const { year, era, lastCataclysmYear } = given.world;
    const result = rollCataclysm({ year, lastCataclysmYear, era }, ruleset, stream);
    // Before the era a solar storm can do harm, it is only lights in the sky.
    const lights =
      stream("lights").chance(ruleset.cataclysm.strangeLightsChance) &&
      era < ruleset.cataclysm.events.solar_storm.eraFrom;
    let state = lights ? withSummary(given, "strangeLights", true) : given;

    // Nothing is recorded in a year without one: there is no risk indicator to publish.
    if (result && livingCharacters(state).length > 0) {
      const struck = pickAffectedRegions(state, result, ruleset, stream("region"));
      // A flood in a world of mountains: there is nowhere for it to strike.
      if (struck.length > 0) state = strike(state, result, ruleset, stream, struck);
    }
    // What is coming, as things now stand. Kept with the world, never published.
    return {
      ...state,
      world: {
        ...state.world,
        warnedEvents: forecastCataclysms({ ...state.world, year }, ruleset),
      },
    };
  },
};
