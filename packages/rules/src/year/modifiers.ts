import type { YearState } from "./state";

/**
 * Effects that last more than one year: what a dilemma's outcome, a windfall
 * or a cataclysm leaves behind.
 *
 * Each is stored with the year it began and the last year it applies to. It
 * never applies in the year it began (that year's food, births and die-offs are
 * already decided when it is made), so "for three years" means the three years
 * that follow. Nothing counts down: whether one is active is read from the two
 * years alone, so running a year again changes nothing.
 */

export const MODIFIER_SOURCES = ["dilemma", "windfall", "cataclysm"] as const;
export type ModifierSource = (typeof MODIFIER_SOURCES)[number];

/** What a lasting effect changes. Multipliers are 1 when left out; added amounts are 0. */
export interface ModifierValues {
  /** Multiplies all food grown. */
  foodOutput?: number;
  /** Multiplies the population cap. */
  populationCap?: number;
  /** Multiplies how many may be born in a year. */
  births?: number;
  /** Multiplies knowledge gained from discoveries. */
  knowledge?: number;
  /** Multiplies the toll of an attrition die-off. */
  attritionToll?: number;
  /** Added to the imbalance behind disease from crowding. */
  plagueRisk?: number;
  /** Gold added to each character's pay in a year they neither rested nor learned. */
  workGold?: number;
}

export interface ActiveModifier {
  source: ModifierSource;
  /** What it is: a windfall's or event's id, or the dilemma's card key. */
  type: string;
  /** The year it began. It applies from the year after. */
  fromYear: number;
  /** The last year it applies to. */
  endsYear: number;
  values: ModifierValues;
}

/** True in the years a modifier applies: after the year it began, up to its last. */
export function isActive(modifier: Pick<ActiveModifier, "fromYear" | "endsYear">, year: number) {
  return modifier.fromYear < year && year <= modifier.endsYear;
}

/** Every modifier that applies to the year being resolved. */
export function activeModifiers(state: Pick<YearState, "modifiers" | "world">): ActiveModifier[] {
  return (state.modifiers ?? []).filter((modifier) => isActive(modifier, state.world.year));
}

/** All active modifiers as one: multipliers multiplied together, added amounts added. */
export function combinedModifiers(
  state: Pick<YearState, "modifiers" | "world">,
): Required<ModifierValues> {
  const total: Required<ModifierValues> = {
    foodOutput: 1,
    populationCap: 1,
    births: 1,
    knowledge: 1,
    attritionToll: 1,
    plagueRisk: 0,
    workGold: 0,
  };
  for (const { values } of activeModifiers(state)) {
    total.foodOutput *= values.foodOutput ?? 1;
    total.populationCap *= values.populationCap ?? 1;
    total.births *= values.births ?? 1;
    total.knowledge *= values.knowledge ?? 1;
    total.attritionToll *= values.attritionToll ?? 1;
    total.plagueRisk += values.plagueRisk ?? 0;
    total.workGold += values.workGold ?? 0;
  }
  return total;
}

/**
 * Adds a modifier that begins this year. One of the same source and type that
 * is still running is left as it is: a second golden age does not start inside
 * the first.
 */
export function withModifier(state: YearState, modifier: ActiveModifier): YearState {
  const running = (state.modifiers ?? []).some(
    (existing) =>
      existing.source === modifier.source &&
      existing.type === modifier.type &&
      existing.endsYear >= state.world.year,
  );
  if (running) return state;
  return { ...state, modifiers: [...(state.modifiers ?? []), modifier] };
}
