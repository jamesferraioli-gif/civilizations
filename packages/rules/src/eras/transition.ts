import type { Ruleset } from "../ruleset/schema";
import { indexSkills } from "../skills/effects";
import { type YearState, livingCharacters } from "../year/state";
import { eraOf } from "./table";
import { type TransitionRuleResult, transitionInputs, transitionRule } from "./transition-rules";

/**
 * The transition into a new era.
 *
 * Crossing into an era opens a transition: output jumps, the population booms,
 * and the era's own imbalance builds. It ends in a die-off, and nobody knows
 * when. From its second year each year carries a chance that rises with every
 * year that passes; nothing here holds or returns a date.
 *
 * How large the die-off is depends on how synchronised the gateway skill's
 * adoption was and on the era's own rule, within the era's size range.
 */

export type EraRiskLevel = "low" | "elevated" | "high" | "severe";

/**
 * The die-off's chance in a given year of the transition. The year the era
 * began is year 1. Strictly rising from the first year it can come, and certain
 * by the ruleset's last year.
 */
export function transitionChance(yearOfTransition: number, ruleset: Ruleset): number {
  const { firstYear, baseChance, growthPerYear, certainFromYear } = ruleset.eras.transition;
  if (yearOfTransition < firstYear) return 0;
  if (yearOfTransition >= certainFromYear) return 1;
  return Math.min(baseChance + growthPerYear * (yearOfTransition - firstYear), 1);
}

/**
 * How synchronised a skill's adoption was: the share of its living holders who
 * took it up within the same few years (the ruleset's window). Everyone switching together
 * scores 1; a skill taken up over generations scores near 0.
 */
export function syncScore(state: YearState, skillId: string | null, ruleset: Ruleset): number {
  if (!skillId) return 0;
  const holders = livingCharacters(state).filter((character) => character.skillId === skillId);
  if (holders.length === 0) return 0;
  // How many took it up in each year. Those with no year on record count as spread out.
  const byYear = new Map<number, number>();
  for (const holder of holders) {
    const year = holder.skillSinceYear;
    if (year === null || year === undefined) continue;
    byYear.set(year, (byYear.get(year) ?? 0) + 1);
  }
  // The busiest run of years the window's length: together is together, whenever it was.
  const window = Math.max(ruleset.eras.transition.syncWindowYears, 1);
  let busiest = 0;
  for (const start of byYear.keys()) {
    let within = 0;
    for (let offset = 0; offset < window; offset++) within += byYear.get(start + offset) ?? 0;
    busiest = Math.max(busiest, within);
  }
  return busiest / holders.length;
}

/** Everything about the transition in progress this year. */
export interface TransitionOutlook {
  /** The era being entered, and what its transition puts at risk. */
  era: number;
  eraName: string;
  risk: string;
  /** The gateway skill's name and the share now holding it. */
  gatewaySkill: string;
  gatewayAdoption: number;
  /** Which year of the transition this is. The year the era began is 1. */
  year: number;
  syncScore: number;
  /** What the era's own rule found. */
  rule: TransitionRuleResult;
  /** 0 to 1: synchrony and the era's rule, by the ruleset's weights. */
  severity: number;
  /** The share of the living the die-off is expected to take, before luck and the year's cap. */
  expectedToll: number;
  /** This year's chance that it comes. Never shown to players. */
  chance: number;
  /** For the dashboard: a word, never a number that implies a date. */
  level: EraRiskLevel;
}

const share = (value: number) => Math.min(Math.max(value, 0), 1);

/** low, elevated, high or severe, from the ruleset's lines. */
export function eraRiskLevel(index: number, ruleset: Ruleset): EraRiskLevel {
  const { elevatedFrom, highFrom, severeFrom } = ruleset.eras.risk;
  if (index >= severeFrom) return "severe";
  if (index >= highFrom) return "high";
  if (index >= elevatedFrom) return "elevated";
  return "low";
}

/** The transition in progress, or null when there is none. */
export function transitionOutlook(state: YearState, ruleset: Ruleset): TransitionOutlook | null {
  const transition = state.world.transition;
  if (!transition || transition.era !== state.world.era) return null;
  const era = eraOf(state, transition.era);
  const rules = ruleset.eras.transition;
  const inputs = transitionInputs(state, ruleset);
  const rule = transitionRule(era.number)(inputs, ruleset);
  const weight = rules.syncWeight + rules.ruleWeight;
  const severity =
    weight > 0
      ? share((transition.syncScore * rules.syncWeight + rule.factor * rules.ruleWeight) / weight)
      : 0;
  const size = era.transitionSizeMin + (era.transitionSizeMax - era.transitionSizeMin) * severity;
  const year = state.world.year - transition.startYear + 1;
  const gateway = era.gatewaySkillId ?? "";
  return {
    era: era.number,
    eraName: era.name,
    risk: era.transitionRisk,
    gatewaySkill: indexSkills(state.skills).get(gateway)?.name ?? gateway,
    gatewayAdoption: inputs.share(gateway),
    year,
    syncScore: transition.syncScore,
    rule,
    severity,
    expectedToll: Math.min(size * (rule.tollMultiplier ?? 1), 1),
    chance: transitionChance(year, ruleset),
    // How bad it would be, never how soon: a word that rose with the years
    // waited would be a countdown.
    level: eraRiskLevel(severity, ruleset),
  };
}

/** True while a transition into the current era is in progress. */
export function inTransition(world: YearState["world"]): boolean {
  return !!world.transition && world.transition.era === world.era;
}

/**
 * How risky entering the next era would be if it began today, as a level: the
 * synchrony of its gateway skill's adoption so far and its own rule, with no
 * years waited. For the dashboard outside a transition.
 */
export function prospectLevel(
  state: YearState,
  next: { number: number; gatewaySkillId: string | null },
  ruleset: Ruleset,
): EraRiskLevel {
  const rules = ruleset.eras.transition;
  const rule = transitionRule(next.number)(transitionInputs(state, ruleset), ruleset);
  const weight = rules.syncWeight + rules.ruleWeight;
  const sync = syncScore(state, next.gatewaySkillId, ruleset);
  return eraRiskLevel(
    weight > 0 ? share((sync * rules.syncWeight + rule.factor * rules.ruleWeight) / weight) : 0,
    ruleset,
  );
}
