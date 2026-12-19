import { PERCENT, TWICE } from "./limits";
import type { ConditionEffect } from "./schema";

/**
 * What a condition does to one year's numbers.
 *
 * A condition is four multipliers and nothing else: there is no code for
 * "harsh winter" or "clear skies", only the numbers on the card. So a new
 * condition is a new row of data.
 */

/** The four numbers a condition can change. Each is 1 in a year without one. */
export interface ConditionInputs {
  /** What all food grown is multiplied by. */
  foodOutput: number;
  /** What Work's food is multiplied by. */
  workOutput: number;
  /** What the chance of a discovery from exploring is multiplied by. */
  exploreChance: number;
  /** What a rester's danger in a die-off is multiplied by. Below 1 protects. */
  restRisk: number;
}

export const NO_CONDITION: ConditionInputs = {
  foodOutput: 1,
  workOutput: 1,
  exploreChance: 1,
  restRisk: 1,
};

/** The year's inputs with a condition's multipliers applied. No effect: unchanged. */
export function applyConditionEffects(
  effect: ConditionEffect | null | undefined,
  inputs: ConditionInputs = NO_CONDITION,
): ConditionInputs {
  if (!effect) return inputs;
  return {
    foodOutput: inputs.foodOutput * (effect.foodMult ?? 1),
    workOutput: inputs.workOutput * (effect.workMult ?? 1),
    exploreChance: inputs.exploreChance * (effect.exploreChanceMult ?? 1),
    restRisk: inputs.restRisk * (effect.restRiskMult ?? 1),
  };
}

const change = (multiplier: number) => `${Math.round(Math.abs(multiplier - 1) * PERCENT)}%`;

/**
 * A condition in plain words, one line for each thing it changes, for the
 * situation card: "All food grown is down 25%."
 */
export function conditionSummary(effect: ConditionEffect | null | undefined): string[] {
  if (!effect) return [];
  const lines: string[] = [];
  const say = (multiplier: number | undefined, up: string, down: string) => {
    if (multiplier === undefined || multiplier === 1) return;
    lines.push(`${multiplier > 1 ? up : down} ${change(multiplier)}.`);
  };
  say(effect.foodMult, "All food grown is up", "All food grown is down");
  say(effect.workMult, "Work brings in more food: up", "Work brings in less food: down");
  const explore = effect.exploreChanceMult;
  if (explore !== undefined && explore !== 1) {
    lines.push(
      explore === TWICE
        ? "Exploring is twice as likely to find something."
        : `Exploring is ${change(explore)} ${explore > 1 ? "more" : "less"} likely to find something.`,
    );
  }
  say(
    effect.restRiskMult,
    "Resting is riskier than usual in a die-off: risk up",
    "Resting protects more than usual in a die-off: risk down",
  );
  return lines;
}
