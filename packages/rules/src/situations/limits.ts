/**
 * The bounds a situation card's numbers and words must stay inside. They guard
 * against a typing slip in the deck; they are not game numbers, and no formula
 * reads them. docs/situation-style-guide.md gives the ranges to write within.
 */

/** What a condition's multiplier may be. */
export const MULTIPLIER_MIN = 0.25;
export const MULTIPLIER_MAX = 3;

/** The most one side of a dilemma may do when everyone chooses it. */
export const DILEMMA_LIMITS = {
  /** A share of the population cap. */
  popCapDelta: 0.5,
  /** Added to the imbalance behind disease from crowding. */
  plagueRiskDelta: 1,
  /** Years of eating, added to or taken from the stores. */
  foodDelta: 1,
  /** Points of stability. */
  stabilityDelta: 20,
  /** How long a lasting effect may last. */
  years: 20,
} as const;

export const TITLE_MAX = 60;
export const BODY_MAX = 300;
export const ANSWER_MAX = 80;
export const KEY_MAX = 80;

/** A multiplier of exactly this is said as "twice". */
export const TWICE = 2;
export const PERCENT = 100;
