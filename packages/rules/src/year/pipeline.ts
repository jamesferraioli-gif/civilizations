import { type Rng, rngFor } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import { type YearState, withSummary } from "./state";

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
  /**
   * A separate stream of random numbers for one purpose within this handler,
   * such as one character's own die. Because each is keyed by its own name,
   * adding or removing a character never changes anybody else's roll.
   */
  stream: (key: string | number) => Rng;
}

/** The context a handler runs with, for one world and year. */
export function stepContext(
  world: { seed: number; year: number },
  handlerName: string,
  ruleset: Ruleset,
): StepContext {
  return {
    ruleset,
    rng: rngFor(world.seed, world.year, handlerName),
    stream: (key) => rngFor(world.seed, world.year, `${handlerName}.${key}`),
  };
}

/** One piece of a step's work, supplied by the part that owns its rules. */
export interface YearStepHandler {
  /** Unique across the whole registry. Also the key for this handler's random numbers. */
  name: string;
  run: (state: YearState, context: StepContext) => YearState;
}

/** The handlers for each step. A step with none does nothing. */
export type YearStepRegistry = Record<YearStepName, YearStepHandler[]>;

/**
 * Pays the survivors. A character is paid when they are alive at the end of the
 * year, the civilization has reached the era in which gold begins, and they did
 * not spend the year resting.
 */
export const payGold: YearStepHandler = {
  name: "payGold",
  run(state, { ruleset }) {
    const { survivorPay, paidFromEra } = ruleset.gold;
    const earning = state.world.era >= paidFromEra;
    const eligible = (character: YearState["characters"][number]) =>
      earning && character.alive && character.action !== "rest";
    const paid = state.characters.filter(eligible).length;
    return withSummary(
      {
        ...state,
        characters: state.characters.map((character) =>
          eligible(character) ? { ...character, gold: character.gold + survivorPay } : character,
        ),
      },
      "gold",
      { paidCharacters: paid, perCharacter: earning ? survivorPay : 0, total: paid * survivorPay },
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
    current = handler.run(current, stepContext(state.world, handler.name, ruleset));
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
