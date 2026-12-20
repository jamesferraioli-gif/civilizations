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

/** The share of the line a right guess is worth. */
export function foresightFor(kind: PredictionKind, ruleset: Ruleset): number {
  return kind === "die_off_this_year"
    ? ruleset.foresight.perYearPrediction
    : ruleset.foresight.perTenYearPrediction;
}

/** Foresight after a gain, held to the most of the line one wait can earn. */
export function addForesight(held: number, gain: number, ruleset: Ruleset): number {
  return Math.min(held + gain, ruleset.foresight.capPerLife);
}

/**
 * Places up the line a share is worth against a line of this length. Rounded,
 * but never to nothing: any foresight at all moves its holder at least one place,
 * so a right guess is always worth something even in a short line.
 */
export function placesFor(share: number, lineLength: number): number {
  if (share <= 0 || lineLength <= 0) return 0;
  return Math.max(1, Math.round(share * lineLength));
}

/**
 * The order of the line. Everyone stands where they joined, and foresight moves
 * its holder up by its share of the line, so the same share is worth thirty
 * places in a line of three thousand and one in a line of thirty. With no
 * foresight anywhere the order is exactly first in, first out.
 *
 * `entries` must already be in joining order.
 */
export function queueOrder<T extends { foresight: number }>(entries: readonly T[]): T[] {
  const held = (entry: T) => (entry.foresight > 0 ? 0 : 1);
  return entries
    .map((entry, index) => ({
      entry,
      index,
      place: index - placesFor(entry.foresight, entries.length),
    }))
    .sort((a, b) => a.place - b.place || held(a.entry) - held(b.entry) || a.index - b.index)
    .map((item) => item.entry);
}
