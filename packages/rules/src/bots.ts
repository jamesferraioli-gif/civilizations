import type { Ruleset } from "./ruleset/schema";

/**
 * Computer-run lineages that fill out a world while few people are playing.
 *
 * They make no decisions. Each year every one of them plays a living human's
 * turn, chosen at random, so every share the rules read (food per head, turnout,
 * the political scales, the skill bands) stays what the humans made it, at a
 * larger scale. They live, die and wait in the queue as any player does, and a
 * human always goes before them.
 *
 * They arrive a few at a time, so the world grows over weeks. As people join,
 * the computer-run lineages make room: the world's total is
 * held at the ruleset's most, and past it each new human replaces one of them.
 */

/** How many computer-run lineages a world with this many human lineages should have. */
export function botTarget(humans: number, ruleset: Ruleset): number {
  const { enabled, perHuman, minTotal, maxTotal } = ruleset.bots;
  // With nobody playing there is nobody to follow.
  if (!enabled || humans <= 0) return 0;
  const total = Math.min(Math.max(humans * (1 + perHuman), minTotal), maxTotal);
  return Math.max(Math.floor(total) - humans, 0);
}

/**
 * How many computer-run lineages to add this year. They arrive a few at a time,
 * so a world grows over weeks and never jumps: at most the ruleset's yearly
 * share of every lineage already in the game, and at least its minimum while
 * more are wanted. Never more than the target calls for.
 */
export function botsToAdd(humans: number, bots: number, ruleset: Ruleset): number {
  const wanted = botTarget(humans, ruleset) - bots;
  if (wanted <= 0) return 0;
  const { yearlyGrowth, minPerYear } = ruleset.bots;
  const pace = Math.max(Math.floor((humans + bots) * yearlyGrowth), minPerYear);
  return Math.min(wanted, pace);
}
