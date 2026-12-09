import { type Rng, rngFor } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import { type YearState, livingCharacters, withSummary } from "./state";

/**
 * The fixed order in which a year resolves. This array is the only place the
 * order is written.
 *
 *   tally                 count actions; compute food, knowledge and stability
 *   births                bring waiting lineages into the world, up to the cap
 *   eraCheck              advance the era if the conditions are met
 *   attrition             check attrition triggers and apply the die-off
 *   cataclysmAndWindfall  roll for a cataclysm, then a windfall; apply what fires
 *   goldAndPublish        pay the survivors and close the year
 *
 * A cataclysm comes after attrition, so it falls on whoever attrition left.
 */
export const YEAR_STEP_ORDER = [
  "tally",
  "births",
  "eraCheck",
  "attrition",
  "cataclysmAndWindfall",
  "goldAndPublish",
] as const;
export type YearStepName = (typeof YEAR_STEP_ORDER)[number];

export interface StepContext {
  ruleset: Ruleset;
  /**
   * Random numbers for this handler alone, keyed by the world's seed, the year
   * and the handler's name. Rolling here never changes another handler's rolls,
   * and a year that is run again rolls exactly the same numbers.
   */
  rng: Rng;
}

/** One piece of a step's work, supplied by the part that owns its rules. */
export interface YearStepHandler {
  /** Unique across the whole registry. Also the key for this handler's random numbers. */
  name: string;
  run: (state: YearState, context: StepContext) => YearState;
}

/** The handlers for each step. A step with none does nothing. */
export type YearStepRegistry = Record<YearStepName, YearStepHandler[]>;

/** Pays every character still alive at the end of the year. */
export const payGold: YearStepHandler = {
  name: "payGold",
  run(state, { ruleset }) {
    const pay = ruleset.gold.survivorPay;
    const paid = livingCharacters(state).length;
    return withSummary(
      {
        ...state,
        characters: state.characters.map((character) =>
          character.alive ? { ...character, gold: character.gold + pay } : character,
        ),
      },
      "gold",
      { paidCharacters: paid, perCharacter: pay, total: paid * pay },
    );
  },
};

/**
 * A new registry holding only what the resolver itself owns: the gold payment.
 * Every other step is empty until its part registers a handler.
 */
export function createStepRegistry(): YearStepRegistry {
  return {
    tally: [],
    births: [],
    eraCheck: [],
    attrition: [],
    cataclysmAndWindfall: [],
    goldAndPublish: [payGold],
  };
}

/**
 * Adds a handler to a step. Handlers in one step run in the order they were
 * registered. This is how a later part joins the year without touching the order.
 */
export function registerStep(
  registry: YearStepRegistry,
  step: YearStepName,
  handler: YearStepHandler,
): void {
  for (const name of YEAR_STEP_ORDER) {
    if (registry[name].some((existing) => existing.name === handler.name)) {
      throw new Error(`A step handler named "${handler.name}" is already registered`);
    }
  }
  registry[step].push(handler);
}

/** Runs one step: each of its handlers in turn, each with its own random numbers. */
export function runYearStep(
  state: YearState,
  step: YearStepName,
  registry: YearStepRegistry,
  ruleset: Ruleset,
): YearState {
  let current = state;
  for (const handler of registry[step]) {
    current = handler.run(current, {
      ruleset,
      rng: rngFor(state.world.seed, state.world.year, handler.name),
    });
  }
  return current;
}

/** Runs the whole year, in order. The worker runs the steps one at a time so it can time them. */
export function runYearSteps(
  state: YearState,
  registry: YearStepRegistry,
  ruleset: Ruleset,
): YearState {
  let current = state;
  for (const step of YEAR_STEP_ORDER) {
    current = runYearStep(current, step, registry, ruleset);
  }
  return current;
}
