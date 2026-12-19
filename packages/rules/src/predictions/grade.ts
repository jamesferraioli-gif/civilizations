import type { Ruleset } from "../ruleset";

/** What someone waiting to be born may guess at. */
export const PREDICTION_KINDS = ["die_off_this_year", "era_advance_within_10"] as const;
export type PredictionKind = (typeof PREDICTION_KINDS)[number];

export interface OpenPrediction {
  /** The game year the guess was made in: the first year it is about. */
  year: number;
  kind: PredictionKind;
  /** True for "it will happen". */
  answer: boolean;
}

/** What one resolved year showed, as far as guesses are concerned. */
export interface YearOutcome {
  year: number;
  /** A die-off took people this year. */
  dieOff: boolean;
  /** The civilization entered a later era this year. */
  eraAdvanced: boolean;
}

/** The last year a guess is about. */
export function windowEnd(prediction: OpenPrediction, ruleset: Ruleset): number {
  return prediction.kind === "die_off_this_year"
    ? prediction.year
    : prediction.year + ruleset.foresight.eraWindowYears - 1;
}

/**
 * Grades a guess against one resolved year. Null while it cannot be told yet.
 *
 * A guess about the year is settled by that year. A guess about the years ahead
 * is settled the moment the era advances, or when its last year passes without.
 */
export function gradePrediction(
  prediction: OpenPrediction,
  outcome: YearOutcome,
  ruleset: Ruleset,
): { correct: boolean } | null {
  if (outcome.year < prediction.year) return null;
  if (prediction.kind === "die_off_this_year") {
    return { correct: prediction.answer === outcome.dieOff };
  }
  const end = windowEnd(prediction, ruleset);
  if (outcome.eraAdvanced && outcome.year <= end) return { correct: prediction.answer };
  if (outcome.year >= end) return { correct: !prediction.answer };
  return null;
}

/** Places up the line a right guess is worth. */
export function foresightFor(kind: PredictionKind, ruleset: Ruleset): number {
  return kind === "die_off_this_year"
    ? ruleset.foresight.perYearPrediction
    : ruleset.foresight.perTenYearPrediction;
}

/** Foresight after a gain, held to the most one wait can earn. */
export function addForesight(held: number, gain: number, ruleset: Ruleset): number {
  return Math.min(held + gain, ruleset.foresight.capPerLife);
}

/**
 * The order of the line. Everyone stands where they joined, and each place of
 * foresight moves its holder past one person ahead. With no foresight anywhere
 * the order is exactly first in, first out.
 *
 * `entries` must already be in joining order.
 */
export function queueOrder<T extends { foresight: number }>(entries: readonly T[]): T[] {
  const held = (entry: T) => (entry.foresight > 0 ? 0 : 1);
  return entries
    .map((entry, index) => ({ entry, index, place: index - entry.foresight }))
    .sort((a, b) => a.place - b.place || held(a.entry) - held(b.entry) || a.index - b.index)
    .map((item) => item.entry);
}
