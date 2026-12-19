import { homelandOf } from "../regions/engine";
import { projectModifiers } from "../projects/engine";
import type { Rng } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import { currentPopulationCap } from "./births";
import type { YearStepHandler } from "./pipeline";
import { type YearState, killCharacters, livingCharacters, withSummary } from "./state";
import { computeAdoptionShares, withBandWidth } from "../skills/adoption";
import { politicalEffects } from "../politics/structures";
import { activeModifiers, combinedModifiers } from "./modifiers";
import { computeSurvivalScores, restRiskOf, survivalInputs } from "./survival";
import { eraOf } from "../eras/table";
import { transitionOutlook } from "../eras/transition";

/**
 * How wide every safe band is this year: the era narrows them, and a political
 * structure can widen or narrow them further.
 */
export function bandWidthOf(state: YearState, ruleset: Ruleset): number {
  return eraOf(state, state.world.era).bandNarrowing * politicalEffects(state, ruleset).bandWidth;
}

/**
 * Attrition: the die-offs a civilization brings on itself.
 *
 * Five triggers watch for imbalance. None fires on a date: while a trigger's
 * condition holds, each year carries a chance that it fires, and the chance
 * grows the further out of balance the civilization is. A trigger that fires
 * adds to the year's toll, the toll gets a luck roll and a cap, and then each
 * living character gets their own chance and their own roll.
 *
 * It is always the collective state that causes it, and it can always be read
 * in advance: the dashboard shows each risk's level and cause, never a date.
 */

export const ATTRITION_TRIGGERS = [
  "era_transition",
  "skill_out_of_band",
  "food_shortage_or_surplus",
  "density",
  "low_stability",
] as const;
export type AttritionTrigger = (typeof ATTRITION_TRIGGERS)[number];

/** What each trigger's die-off is, for deciding whose skill is relevant to it. */
export const TRIGGER_TAGS: Record<AttritionTrigger, readonly string[]> = {
  era_transition: ["systemic"],
  skill_out_of_band: ["systemic"],
  food_shortage_or_surplus: ["famine", "drought"],
  density: ["plague"],
  low_stability: ["conflict", "war"],
};

/** Windfalls that can push a civilization past what it can keep up. */
export const SURPLUS_WINDFALLS: readonly string[] = ["bumper_harvest", "baby_boom"];

/** The cause written on everyone attrition takes. */
export const ATTRITION_CAUSE = "attrition";

/** In rising order. "elevated" is shown to players as Raised. */
export const RISK_LEVELS = ["low", "elevated", "high", "severe"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

/** Everything the triggers look at. Built from the year's state; see triggerState. */
export interface TriggerState {
  era: number;
  /**
   * The era transition in progress, if one is. Its chance and its toll are
   * worked out from the era's own row and rule (see eras/transition.ts), not
   * from the trigger settings the other four use.
   */
  transition: {
    gatewaySkill: string;
    gatewayAdoption: number;
    /** 0 to 1: how lopsided the transition is. Missing: read from the adoption alone. */
    severity?: number;
    /** This year's chance that the die-off comes. Missing: from the trigger's settings. */
    chance?: number;
    /** The share of the living it is expected to take. Missing: from the trigger's range. */
    expectedToll?: number;
    /** The level shown, where it differs from the level the severity alone gives. */
    level?: RiskLevel;
    /** What the era's rule found, for the public calculation. */
    label?: string;
    /** The era's rule and how together the gateway skill was taken up, as recorded. */
    rule?: TransitionFactor;
  } | null;
  /** Each skill's share of the living and its safe band. There are no skills yet. */
  skills: readonly { name: string; share: number; bandMin: number; bandMax: number }[];
  /** Food in store and what the living eat in a year. */
  food: { reserve: number; yearlyNeed: number; shortfall: number };
  /** People in each discovered region, and what its land can hold. */
  regions: readonly { name: string; people: number; capacity: number }[];
  stability: number;
  stabilityMax: number;
  /**
   * Extra risk of disease, from a lasting effect: strangers welcomed, say. It
   * adds to the crowding trigger, whose die-off is disease. Missing: none.
   */
  plagueRisk?: number;
}

/** What one trigger found this year. */
export interface TriggerResult {
  trigger: AttritionTrigger;
  /** True while the trigger's condition holds. */
  active: boolean;
  /** How far out of balance, from 0 up. 0 when inactive. */
  imbalance: number;
  /** This year's chance that it fires. 0 when inactive. Never shown to players. */
  chance: number;
  fired: boolean;
  level: RiskLevel;
  /** Plain words for the dashboard: the cause and the level, never a date. Null when inactive. */
  reason: string | null;
  /** The toll this trigger brings when it is not read from the trigger's range. */
  expectedToll?: number;
  /** What lay behind it, for the public calculation. */
  label?: string;
  rule?: TransitionFactor;
}

/** What an era's transition rule found, kept with the die-off it sized. */
export interface TransitionFactor {
  era: number;
  /** 0 to 1, from the era's own rule. */
  factor: number;
  label: string;
  /** 0 to 1: how much of the gateway skill was taken up together. */
  syncScore: number;
  tollMultiplier?: number;
  /** For example all_regions or food_skill_loss. */
  flags?: string[];
}

const PERCENT = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 0 });
const percent = (share: number) => PERCENT.format(share);

/* The five triggers. Each is a pure function from the state to an imbalance
   score, 0 while in balance, with a reason for when it is not. */

interface Imbalance {
  imbalance: number;
  /** Builds the reason once the level is known. */
  reason: (level: RiskLevel) => string;
}
const BALANCED: Imbalance = { imbalance: 0, reason: () => "" };

/**
 * An era transition is dangerous in proportion to how synchronised it was: the
 * more of the living who took up the gateway skill together, the harder the
 * shake-out. 90% adoption weighs more than 50%.
 */
export function eraTransitionImbalance(state: TriggerState): Imbalance {
  if (!state.transition) return BALANCED;
  const { gatewaySkill, gatewayAdoption, severity } = state.transition;
  return {
    // A transition is always a risk while it lasts, however well balanced.
    imbalance:
      severity === undefined
        ? gatewayAdoption + gatewayAdoption
        : Math.max(severity, Number.EPSILON),
    reason: (level) =>
      `${gatewaySkill} adoption at ${percent(gatewayAdoption)}, transition risk ${level}`,
  };
}

/**
 * Skills held by too many or too few of the living, measured against their
 * public bands: the distance outside each band times its weight, added up and
 * capped. The reason names the skill furthest out.
 */
export function skillOutOfBandImbalance(state: TriggerState, ruleset: Ruleset): Imbalance {
  const { belowWeight, aboveWeight, cap } = ruleset.adoption;
  let total = 0;
  let worst: { name: string; share: number; risk: number } | null = null;
  for (const skill of state.skills) {
    const risk =
      Math.max(skill.share - skill.bandMax, 0) * aboveWeight +
      Math.max(skill.bandMin - skill.share, 0) * belowWeight;
    total += risk;
    if (risk > 0 && (worst === null || risk > worst.risk)) {
      worst = { name: skill.name, share: skill.share, risk };
    }
  }
  if (worst === null) return BALANCED;
  const furthest = worst;
  return {
    imbalance: Math.min(total, cap),
    reason: (level) =>
      `${furthest.name} adoption at ${percent(furthest.share)}, transition risk ${level}`,
  };
}

/**
 * Food: too little in store to feed the living for a year (worse still when a
 * year actually went hungry), or so much that it drives a boom past what the
 * land can carry.
 */
export function foodImbalance(state: TriggerState, ruleset: Ruleset): Imbalance {
  const { reserve, yearlyNeed, shortfall } = state.food;
  if (yearlyNeed <= 0) return BALANCED;
  const { foodShortageYears, foodSurplusYears } = ruleset.attrition;
  const years = reserve / yearlyNeed;
  if (years < foodShortageYears || shortfall > 0) {
    // Lean stores alone are a warning; going hungry is a famine.
    const short = Math.max(foodShortageYears - years, 0) / foodShortageYears;
    const famine = (shortfall / yearlyNeed) * ruleset.attrition.famineWeight;
    return {
      imbalance: Math.max(short * ruleset.attrition.leanStoreWeight, famine),
      reason: (level) =>
        shortfall > 0
          ? `Not enough food last year and ${percent(Math.min(years, 1))} of a year in store, famine risk ${level}`
          : `Food in store covers ${percent(years)} of a year's eating, famine risk ${level}`,
    };
  }
  if (years > foodSurplusYears) {
    return {
      imbalance: (years - foodSurplusYears) / foodSurplusYears,
      reason: (level) =>
        `Food stores far beyond need, ${Math.round(years)} times a year's eating, boom risk ${level}`,
    };
  }
  return BALANCED;
}

/** The most crowded region, against what its land can hold. */
export function densityImbalance(state: TriggerState, ruleset: Ruleset): Imbalance {
  let worst = BALANCED;
  for (const region of state.regions) {
    if (region.capacity <= 0) continue;
    const load = region.people / region.capacity;
    const imbalance = load / ruleset.attrition.densityLimit - 1;
    if (imbalance > worst.imbalance) {
      worst = {
        imbalance,
        reason: (level) =>
          `${region.name} at ${percent(load)} of what its land can hold, crowding risk ${level}`,
      };
    }
  }
  const extra = Math.max(state.plagueRisk ?? 0, 0);
  if (extra <= 0) return worst;
  // Disease travels with people: newcomers add to whatever crowding already risks.
  const crowded = worst.imbalance > 0;
  return {
    imbalance: Math.max(worst.imbalance, 0) + extra,
    reason: (level) =>
      crowded
        ? `${worst.reason(level)}, and sickness among newcomers`
        : `Sickness is spreading among newcomers, disease risk ${level}`,
  };
}

/** Stability under its floor: unrest. */
export function lowStabilityImbalance(state: TriggerState, ruleset: Ruleset): Imbalance {
  const floor = ruleset.attrition.stabilityFloor;
  if (floor <= 0 || state.stability >= floor) return BALANCED;
  return {
    imbalance: (floor - state.stability) / floor,
    reason: (level) =>
      `Stability at ${Math.round(state.stability)} of ${state.stabilityMax}, unrest risk ${level}`,
  };
}

const IMBALANCES: Record<AttritionTrigger, (state: TriggerState, ruleset: Ruleset) => Imbalance> = {
  era_transition: eraTransitionImbalance,
  skill_out_of_band: skillOutOfBandImbalance,
  food_shortage_or_surplus: foodImbalance,
  density: densityImbalance,
  low_stability: lowStabilityImbalance,
};

/**
 * A trigger's yearly chance of firing: base + growth x imbalance, never above
 * its max, and 0 in balance. It grows smoothly, so a small imbalance is a small
 * danger and not a sudden one.
 */
export function triggerChance(
  trigger: AttritionTrigger,
  imbalance: number,
  ruleset: Ruleset,
): number {
  if (imbalance <= 0) return 0;
  const { baseChance, growth, maxChance } = ruleset.attrition.triggers[trigger];
  return Math.min(maxChance, baseChance + growth * imbalance);
}

/** low, elevated or high, for the dashboard. */
export function riskLevel(imbalance: number, ruleset: Ruleset): RiskLevel {
  const { elevatedFrom, highFrom, severeFrom } = ruleset.attrition;
  if (imbalance >= severeFrom) return "severe";
  if (imbalance >= highFrom) return "high";
  if (imbalance >= elevatedFrom) return "elevated";
  return "low";
}

/**
 * Evaluates all five triggers and rolls each. Every trigger's die is rolled
 * every year, active or not, from its own stream ("attrition:<trigger>"), so a
 * replay rolls exactly the same numbers and no year depends on another.
 */
export function evaluateTriggers(
  state: TriggerState,
  ruleset: Ruleset,
  stream: (key: string) => Rng,
): TriggerResult[] {
  return ATTRITION_TRIGGERS.map((trigger) => {
    const found = IMBALANCES[trigger](state, ruleset);
    const imbalance = Math.max(found.imbalance, 0);
    // The transition's chance rises with the years, not with the imbalance.
    const transition = trigger === "era_transition" ? state.transition : null;
    const chance = transition?.chance ?? triggerChance(trigger, imbalance, ruleset);
    const fired = stream(`attrition:${trigger}`).chance(chance);
    const active = imbalance > 0;
    const level = transition?.level ?? riskLevel(imbalance, ruleset);
    return {
      trigger,
      active,
      imbalance,
      chance,
      fired: active && fired,
      level,
      reason: active ? found.reason(level) : null,
      ...(transition?.expectedToll !== undefined ? { expectedToll: transition.expectedToll } : {}),
      ...(transition?.label ? { label: transition.label } : {}),
      ...(transition?.rule ? { rule: transition.rule } : {}),
    };
  });
}

/** The toll range for a trigger, in this era. */
export function tollRange(
  trigger: AttritionTrigger,
  era: number,
  ruleset: Ruleset,
): { min: number; max: number } {
  const a = ruleset.attrition;
  if (trigger !== "era_transition") return { min: a.otherTollMin, max: a.otherTollMax };
  if (era <= a.earlyErasUntil) return { min: a.transitionTollMin, max: a.transitionTollMax };
  if (era >= a.spaceErasFrom)
    return { min: a.spaceTransitionTollMin, max: a.spaceTransitionTollMax };
  const along = (era - a.earlyErasUntil) / (a.spaceErasFrom - a.earlyErasUntil);
  return {
    min: a.transitionTollMin + (a.spaceTransitionTollMin - a.transitionTollMin) * along,
    max: a.transitionTollMax + (a.spaceTransitionTollMax - a.transitionTollMax) * along,
  };
}

/**
 * A trigger's expected toll: its imbalance mapped onto its range. Half way at
 * the severity midpoint, more imbalance always meaning more toll, and the top
 * of the range approached but never passed.
 */
export function expectedToll(
  trigger: AttritionTrigger,
  imbalance: number,
  era: number,
  ruleset: Ruleset,
): number {
  const { min, max } = tollRange(trigger, era, ruleset);
  const severity = imbalance / (imbalance + ruleset.attrition.severityMidpoint);
  return min + (max - min) * severity;
}

export interface AttritionSize {
  /** Each fired trigger's own expected toll. */
  factors: {
    trigger: AttritionTrigger;
    imbalance: number;
    expectedToll: number;
    label?: string;
    rule?: TransitionFactor;
  }[];
  /** The fired triggers' tolls added together, held to the stacking cap. */
  expectedToll: number;
  /** Between luckMin and luckMax. */
  luck: number;
  /** The expected toll times luck, held to the stacking cap again. */
  finalToll: number;
  /** What a mild decade multiplied the toll by. 1 when there is none. */
  relief: number;
}

/**
 * How big this year's die-off is. Fired triggers add up; luck multiplies the
 * sum; the 75% cap is applied to the sum and again after luck, so no roll of
 * luck can carry the toll past it.
 */
export function sizeAttrition(
  fired: readonly Pick<
    TriggerResult,
    "trigger" | "imbalance" | "expectedToll" | "label" | "rule"
  >[],
  era: number,
  ruleset: Ruleset,
  rng: Rng,
  /** What a lasting effect multiplies the toll by: below 1 in a mild decade. */
  relief = 1,
  /** What standing projects multiply one trigger's toll by: a Granary for famine, Walls for unrest. */
  tollScale: Partial<Record<string, number>> = {},
): AttritionSize {
  const { luckMin, luckMax, stackingCap } = ruleset.attrition;
  const factors = fired.map((entry) => ({
    trigger: entry.trigger,
    imbalance: entry.imbalance,
    // A transition brings its own toll, from its era's row and rule.
    expectedToll:
      (entry.expectedToll ?? expectedToll(entry.trigger, entry.imbalance, era, ruleset)) *
      (tollScale[entry.trigger] ?? 1),
    ...(entry.label ? { label: entry.label } : {}),
    ...(entry.rule ? { rule: entry.rule } : {}),
  }));
  const sum = factors.reduce((total, factor) => total + factor.expectedToll, 0);
  const expected = Math.min(sum, stackingCap);
  // Always drawn, so a replay rolls the same numbers either way.
  const luck = luckMin + (luckMax - luckMin) * rng.next();
  return {
    factors,
    expectedToll: expected,
    luck,
    finalToll: Math.min(expected * luck * relief, stackingCap),
    relief,
  };
}

/** One character's part in a die-off. Private: never published. */
export interface AttritionSelection {
  characterId: number;
  /** Their chance of death: never above the cap, never below the floor. */
  risk: number;
  /** Their own roll. Below the risk means death. */
  roll: number;
  died: boolean;
}

/**
 * Who dies: the shared survival scoring turns the toll into one chance each
 * (rest, explore, missed turns and protection all weigh in, capped at 90%,
 * never below the floor), then everyone rolls their own die.
 */
export function selectDeaths(
  state: YearState,
  finalToll: number,
  ruleset: Ruleset,
  stream: (key: string) => Rng,
  /** What the die-off is, for deciding whose skill is relevant. */
  causeTags: readonly string[] = [],
  /** How much more of the toll falls on each region. Missing: evenly everywhere. */
  regionFactors?: ReadonlyMap<number, number>,
): AttritionSelection[] {
  const scores = computeSurvivalScores(
    survivalInputs(state, ruleset),
    finalToll,
    "attrition",
    ruleset,
    stream("attrition-luck-share"),
    {
      causeTags,
      evenness: politicalEffects(state, ruleset).evenDieOff,
      restRiskMultiplier: restRiskOf(state),
      ...(regionFactors ? { regionFactors } : {}),
    },
  );
  return scores.scores.map((score) => {
    const roll = stream(`attrition-select.${score.id}`).next();
    return { characterId: score.id, risk: score.chance, roll, died: roll < score.chance };
  });
}

/**
 * Where a die-off from crowding falls: on the regions that are over their
 * limit, and nowhere else. A packed homeland beside empty frontier land is a
 * danger to the homeland only. Any other trigger that fired the same year
 * falls on everyone, as before. Undefined when crowding did not fire: the toll
 * is spread evenly.
 */
export function densityFactors(
  state: YearState,
  factors: readonly { trigger: string; expectedToll: number }[],
  ruleset: Ruleset,
): Map<number, number> | undefined {
  const fromDensity = factors
    .filter((factor) => factor.trigger === "density")
    .reduce((sum, factor) => sum + factor.expectedToll, 0);
  const all = factors.reduce((sum, factor) => sum + factor.expectedToll, 0);
  if (fromDensity <= 0 || all <= 0) return undefined;
  const inputs = survivalInputs(state, ruleset);
  const people = new Map<number, number>();
  for (const input of inputs) people.set(input.regionId, (people.get(input.regionId) ?? 0) + 1);
  const crowded = state.regions.filter((region) => {
    const capacity = crowdingCapacity(state, region, ruleset);
    return (
      region.discovered &&
      capacity > 0 &&
      (people.get(region.id) ?? 0) / capacity > ruleset.attrition.densityLimit
    );
  });
  const crowdedPeople = crowded.reduce((sum, region) => sum + (people.get(region.id) ?? 0), 0);
  // Fired on sickness among newcomers alone, with nowhere over its limit: it falls on all.
  if (crowdedPeople === 0) return undefined;
  const elsewhere = (all - fromDensity) / all;
  // The crowded carry the whole of crowding's share between them.
  const here = elsewhere + (fromDensity / all) * (inputs.length / crowdedPeople);
  const crowdedIds = new Set(crowded.map((region) => region.id));
  return new Map(
    state.regions.map((region) => [region.id, crowdedIds.has(region.id) ? here : elsewhere]),
  );
}

/** What a die-off did, saved as its own record. The selections stay private. */
export interface YearAttrition {
  triggers: TriggerResult[];
  expectedToll: number;
  luck: number;
  finalToll: number;
  factors: {
    triggers: AttritionSize["factors"];
    living: number;
    deaths: number;
    selections: AttritionSelection[];
  };
}

/**
 * What a region holds before it counts as crowded. While the homeland is the only
 * land anyone knows, there is nowhere to move to, so it is measured against what
 * the era allows instead: crowding nobody can escape is not a decision.
 */
export function crowdingCapacity(
  state: YearState,
  region: { capacity: number; id?: number },
  ruleset: Ruleset,
): number {
  // The homeland holds what the era allows. Every other region holds its own
  // share of that, by how its land compares with the homeland's, so room grows
  // with the civilization everywhere and spreading out is always a relief.
  const homeland = homelandOf(state.regions);
  const share = homeland && homeland.capacity > 0 ? region.capacity / homeland.capacity : 1;
  const room = Math.max(region.capacity, currentPopulationCap(state, ruleset) * share);
  // An Aqueduct lets its own region hold more before it is crowded.
  const aqueduct =
    region.id === undefined
      ? 1
      : (projectModifiers(state, ruleset).densityLimitMult.get(region.id) ?? 1);
  return room * aqueduct;
}

/** What the triggers look at, read from the year's state after the tally. */
export function triggerState(state: YearState, ruleset: Ruleset): TriggerState {
  const living = livingCharacters(state);
  const tallyFood = (state.summary.tally as { food?: { shortfall?: number } } | undefined)?.food;
  const people = new Map<number, number>();
  for (const character of living) {
    const here =
      character.action === "migrate" && character.targetRegionId !== null
        ? character.targetRegionId
        : character.regionId;
    people.set(here, (people.get(here) ?? 0) + 1);
  }
  const outlook = transitionOutlook(state, ruleset);
  return {
    era: state.world.era,
    transition: outlook
      ? {
          gatewaySkill: outlook.gatewaySkill,
          gatewayAdoption: outlook.gatewayAdoption,
          severity: outlook.severity,
          chance: outlook.chance,
          expectedToll: outlook.expectedToll,
          level: outlook.level,
          label: `${outlook.risk}. ${outlook.rule.label}`,
          rule: {
            era: outlook.era,
            factor: outlook.rule.factor,
            label: outlook.rule.label,
            syncScore: outlook.syncScore,
            ...(outlook.rule.tollMultiplier !== undefined
              ? { tollMultiplier: outlook.rule.tollMultiplier }
              : {}),
            ...(outlook.rule.flags ? { flags: outlook.rule.flags } : {}),
          },
        }
      : null,
    // Only skills whose band is judged in this era can add risk.
    skills: computeAdoptionShares(
      state.characters,
      withBandWidth(state.skills ?? [], bandWidthOf(state, ruleset)),
      state.world.era,
    )
      .filter((entry) => entry.judged)
      .map(({ name, share, bandMin, bandMax }) => ({ name, share, bandMin, bandMax })),
    food: {
      reserve: state.regions.reduce((total, region) => total + region.foodReserve, 0),
      yearlyNeed: living.length * ruleset.stoneAge.foodPerPerson,
      shortfall: tallyFood?.shortfall ?? 0,
    },
    regions: state.regions
      .filter((region) => region.discovered)
      .map((region) => ({
        name: region.name,
        people: people.get(region.id) ?? 0,
        capacity: crowdingCapacity(state, region, ruleset),
      })),
    stability: state.world.stability,
    stabilityMax: ruleset.stability.max,
    // Sickness among newcomers spreads by crowding. Where every region has
    // Sewers, it does not.
    plagueRisk: state.regions
      .filter((region) => region.discovered)
      .every((region) => projectModifiers(state, ruleset).sewersRegions.has(region.id))
      ? 0
      : combinedModifiers(state).plagueRisk,
  };
}

/**
 * The attrition step: evaluate, and if anything fires, size the die-off and
 * apply it. The year's public summary gets each active risk's level and reason
 * and, after a die-off, which triggers fired and how many died: never a chance,
 * a roll, or a name.
 */
export const attrition: YearStepHandler = {
  name: "attrition",
  run(given, { ruleset, stream }): YearState {
    let state = given;
    const triggers = evaluateTriggers(triggerState(state, ruleset), ruleset, stream);
    const fired = triggers.filter((result) => result.fired);
    const lasting = combinedModifiers(state);
    const built = projectModifiers(state, ruleset);
    const size = sizeAttrition(
      fired,
      state.world.era,
      ruleset,
      stream("attrition-luck"),
      lasting.attritionToll,
      {
        food_shortage_or_surplus: built.famineTollMult,
        low_stability: built.conflictTollMult,
      },
    );
    // The transition as the dashboard may show it: a level and what is at risk.
    const outlook = transitionOutlook(state, ruleset);
    const transitionNow = outlook
      ? {
          era: outlook.eraName,
          risk: outlook.risk,
          level: outlook.level,
          year: outlook.year,
          gatewaySkill: outlook.gatewaySkill,
          gatewayAdoption: outlook.gatewayAdoption,
        }
      : null;
    // The transition's die-off ends the transition: it comes once.
    const resolved = fired.some((result) => result.trigger === "era_transition");
    if (resolved) state = { ...state, world: { ...state.world, transition: null } };
    const risks = triggers
      .filter((result) => result.active)
      .map(({ trigger, level, reason }) => ({ trigger, level, reason }));
    // Every trigger's level, quiet ones included, so the dashboard can show all five.
    const levels = Object.fromEntries(
      triggers.map((result) => [result.trigger, result.active ? result.level : "low"]),
    ) as Record<AttritionTrigger, RiskLevel>;
    // A bumper harvest or a baby boom can push a civilization past what it can
    // keep up: say so when the food trigger is up while one is running.
    const fromWindfall = activeModifiers(state).some(
      (modifier) => modifier.source === "windfall" && SURPLUS_WINDFALLS.includes(modifier.type),
    );

    if (fired.length === 0 || livingCharacters(state).length === 0) {
      return withSummary({ ...state, attrition: null }, "attrition", {
        risks,
        levels,
        ...(fromWindfall ? { surplusFromWindfall: true } : {}),
        fired: [],
        toll: 0,
        deaths: 0,
        ...(transitionNow ? { transitionNow } : {}),
      });
    }

    const selections = selectDeaths(
      state,
      size.finalToll,
      ruleset,
      stream,
      fired.flatMap((result) => TRIGGER_TAGS[result.trigger]),
      densityFactors(state, size.factors, ruleset),
    );
    const dead = selections.filter((selection) => selection.died).map((s) => s.characterId);
    const record: YearAttrition = {
      triggers,
      expectedToll: size.expectedToll,
      luck: size.luck,
      finalToll: size.finalToll,
      factors: {
        ...(size.relief !== 1 ? { relief: size.relief } : {}),
        triggers: size.factors,
        living: selections.length,
        deaths: dead.length,
        selections,
      },
    };
    return withSummary(
      { ...killCharacters(state, dead, ATTRITION_CAUSE), attrition: record },
      "attrition",
      {
        risks,
        levels,
        ...(fromWindfall ? { surplusFromWindfall: true } : {}),
        ...(size.relief !== 1 ? { relief: size.relief } : {}),
        fired: fired.map((result) => result.trigger),
        toll: size.finalToll,
        deaths: dead.length,
        ...(transitionNow && !resolved ? { transitionNow } : {}),
        // What lay behind a transition's die-off, in the era's own words.
        ...(resolved
          ? { transition: fired.find((result) => result.trigger === "era_transition")?.label }
          : {}),
      },
    );
  },
};
