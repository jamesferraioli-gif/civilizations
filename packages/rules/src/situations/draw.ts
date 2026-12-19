import type { Rng } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import { SITUATION_KINDS, type SituationKind } from "./schema";

/**
 * Drawing a year's situation.
 *
 * The kind is rolled first, by the ruleset's weights: about a third of years
 * are quiet, a third bring a condition, a third a dilemma. Then a card of that
 * kind is picked from the era's own deck. A card that came up recently for its
 * kind is left out, so the same one is not drawn twice running.
 *
 * Pure and seeded: the same world, year and deck always draw the same card.
 */

/** What the draw needs to know about a card. */
export interface DeckCard {
  id: number;
  era: number;
  kind: SituationKind;
}

/** A past year's card, newest first. */
export interface DrawnBefore {
  id: number;
  kind: SituationKind;
}

/** The name the draw's random numbers are keyed by, with the world's seed and the year. */
export const SITUATION_STEP = "situation";

/** Picks a kind by the ruleset's weights. Weights need not add up to 1. */
export function rollKind(rng: Rng, ruleset: Ruleset): SituationKind {
  const { weights } = ruleset.situation;
  const total = SITUATION_KINDS.reduce((sum, kind) => sum + weights[kind], 0);
  let roll = rng.next() * total;
  for (const kind of SITUATION_KINDS) {
    roll -= weights[kind];
    if (roll < 0) return kind;
  }
  return SITUATION_KINDS[0];
}

/**
 * The id of the card for a year, or null when the era has no card of the kind
 * rolled (the year is then quiet, with nothing to show).
 *
 * @param deck          Every card. Only those of `eraNumber` can be drawn.
 * @param recentHistory Cards drawn in the years before, newest first.
 */
export function drawSituation(
  ruleset: Ruleset,
  eraNumber: number,
  rng: Rng,
  recentHistory: readonly DrawnBefore[],
  deck: readonly DeckCard[],
): number | null {
  const kind = rollKind(rng, ruleset);
  // Always drawn, so the stream stays aligned whatever the deck holds.
  const pick = rng.next();
  const ofKind = deck
    .filter((card) => card.era === eraNumber && card.kind === kind)
    .sort((left, right) => left.id - right.id);
  if (ofKind.length === 0) return null;

  // The last few cards of this kind sit out, as long as that leaves something to draw.
  const recent = recentHistory
    .filter((entry) => entry.kind === kind)
    .slice(0, ruleset.situation.noRepeatWindow)
    .map((entry) => entry.id);
  const fresh = ofKind.filter((card) => !recent.includes(card.id));
  const pool = fresh.length > 0 ? fresh : ofKind;
  return pool[Math.min(Math.floor(pick * pool.length), pool.length - 1)]!.id;
}
