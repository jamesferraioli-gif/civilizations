import { z } from "zod";
import {
  ANSWER_MAX,
  BODY_MAX,
  DILEMMA_LIMITS,
  KEY_MAX,
  MULTIPLIER_MAX,
  MULTIPLIER_MIN,
  TITLE_MAX,
} from "./limits";

/**
 * A situation: what the whole world faces in one year, shown to everyone the
 * moment the year before it resolves.
 *
 *   quiet      nothing changes. A year to choose by the dashboard alone.
 *   condition  the numbers change for this one year, so the best move changes.
 *   dilemma    a question put to everyone alongside their action. The answers
 *              are blind, and the outcome scales with how many chose each.
 *
 * The cards are data (see catalogue.ts and docs/situation-style-guide.md). They
 * are seeded into the `situations` table on every deploy.
 */

export const SITUATION_KINDS = ["quiet", "condition", "dilemma"] as const;
export type SituationKind = (typeof SITUATION_KINDS)[number];

export const DILEMMA_SIDES = ["a", "b"] as const;
export type DilemmaSide = (typeof DILEMMA_SIDES)[number];

const multiplier = z.number().min(MULTIPLIER_MIN).max(MULTIPLIER_MAX);

/**
 * What a condition changes for its one year. Each is a multiplier; 1, or left
 * out, changes nothing.
 */
export const conditionEffectSchema = z.strictObject({
  /** All food grown this year. Harsh winter: below 1. */
  foodMult: multiplier.optional(),
  /** What Work is worth in food. Herd migration: above 1. */
  workMult: multiplier.optional(),
  /** The chance that exploring finds something. Clear skies: 2. */
  exploreChanceMult: multiplier.optional(),
  /** The danger of a die-off to someone who rested. Below 1: Rest protects more. */
  restRiskMult: multiplier.optional(),
});
export type ConditionEffect = z.infer<typeof conditionEffectSchema>;

/**
 * What one answer to a dilemma does if everyone who answers chooses it. Each
 * is scaled by the share who did.
 */
export const dilemmaSideSchema = z.strictObject({
  /** The population cap, as a share: 0.1 is ten percent more room. Lasts `years`. */
  popCapDelta: z
    .number()
    .min(-DILEMMA_LIMITS.popCapDelta)
    .max(DILEMMA_LIMITS.popCapDelta)
    .optional(),
  /** Added to the risk of disease from crowding. Lasts `years`. */
  plagueRiskDelta: z
    .number()
    .min(-DILEMMA_LIMITS.plagueRiskDelta)
    .max(DILEMMA_LIMITS.plagueRiskDelta)
    .optional(),
  /** Food added to (or taken from) the stores at once, in years of eating. */
  foodDelta: z.number().min(-DILEMMA_LIMITS.foodDelta).max(DILEMMA_LIMITS.foodDelta).optional(),
  /** Stability gained or lost at once, in points. */
  stabilityDelta: z
    .number()
    .min(-DILEMMA_LIMITS.stabilityDelta)
    .max(DILEMMA_LIMITS.stabilityDelta)
    .optional(),
});
export type DilemmaSideEffect = z.infer<typeof dilemmaSideSchema>;

export const dilemmaEffectSchema = z.strictObject({
  /** Which answer is for the common good. The other favours personal safety. */
  commonGood: z.enum(DILEMMA_SIDES),
  /** How long the lasting effects last. Left out: the ruleset's usual length. */
  years: z.number().int().min(1).max(DILEMMA_LIMITS.years).optional(),
  a: dilemmaSideSchema,
  b: dilemmaSideSchema,
});
export type DilemmaEffect = z.infer<typeof dilemmaEffectSchema>;

/** The effect json stored with a card. A quiet year's is empty. */
export const situationEffectSchema = conditionEffectSchema.extend({
  /** A dilemma's two sides. Only on a dilemma. */
  dilemmaEffect: dilemmaEffectSchema.optional(),
});
export type SituationEffect = z.infer<typeof situationEffectSchema>;

export const situationSchema = z
  .strictObject({
    /** Stable across deploys: the card's own name, for example "e3-strangers-at-the-border". */
    key: z
      .string()
      .regex(/^e\d{1,2}-[a-z0-9-]+$/, "must look like e3-harsh-winter")
      .max(KEY_MAX),
    era: z.number().int().min(1),
    kind: z.enum(SITUATION_KINDS),
    title: z.string().min(1).max(TITLE_MAX),
    body: z.string().min(1).max(BODY_MAX),
    effect: situationEffectSchema,
    answerA: z.string().min(1).max(ANSWER_MAX).nullable(),
    answerB: z.string().min(1).max(ANSWER_MAX).nullable(),
  })
  .superRefine((card, context) => {
    const issue = (message: string) => context.addIssue({ code: "custom", message });
    const { dilemmaEffect, ...condition } = card.effect;
    const changes = Object.values(condition).some((value) => value !== undefined && value !== 1);
    if (card.kind === "dilemma") {
      if (!dilemmaEffect) issue("a dilemma needs a dilemmaEffect");
      if (card.answerA === null || card.answerB === null) issue("a dilemma needs two answers");
      if (changes) issue("a dilemma changes nothing by itself: its sides do");
    } else {
      if (dilemmaEffect) issue("only a dilemma has a dilemmaEffect");
      if (card.answerA !== null || card.answerB !== null) issue("only a dilemma has answers");
      if (card.kind === "condition" && !changes) issue("a condition must change something");
      if (card.kind === "quiet" && changes) issue("a quiet year changes nothing");
    }
  });
export type SituationDef = z.infer<typeof situationSchema>;

/** A card with the id the database gave it. */
export type StoredSituation = SituationDef & { id: number };

/** Validates a whole deck: every card, and no two cards in an era sharing a title or any key. */
export function parseSituations(input: unknown): SituationDef[] {
  const cards = z.array(situationSchema).parse(input);
  const keys = new Set<string>();
  const titles = new Set<string>();
  for (const card of cards) {
    if (keys.has(card.key)) throw new Error(`Two situations share the key "${card.key}"`);
    keys.add(card.key);
    const title = `${card.era}|${card.title.toLowerCase()}`;
    if (titles.has(title)) {
      throw new Error(`Two situations in era ${card.era} share the title "${card.title}"`);
    }
    titles.add(title);
  }
  return cards;
}
