import { z } from "zod";

/**
 * One era of the fifteen. Every number that decides when a civilization enters
 * an era, how dangerous its arrival is and what it takes to stay there lives on
 * the era's row, so that nothing else in the rules names an era by number.
 */
export const eraDefSchema = z.strictObject({
  /** 1 for the Stone Age to 15 for Interstellar. */
  number: z.number().int().min(1),
  name: z.string().min(1),
  /** The skill enough people must hold before the civilization can enter this era. Null for the first. */
  gatewaySkillId: z.string().min(1).nullable(),
  /** Knowledge the civilization must have gathered to enter this era. 0 for the first. */
  knowledgeTarget: z.number().min(0),
  /** The share of the population that must hold the gateway skill to enter. 0 for the first. */
  gatewayShare: z.number().min(0).max(1),
  /** The fewest years this era must last before the next can begin. */
  minYears: z.number().int().min(1),
  /** The upkeep floor: the fewest people, and the smallest share holding a core skill. */
  floorPopulation: z.number().min(0),
  floorShare: z.number().min(0).max(1),
  /** What entering this era puts at risk, in the founder's words. Shown to players. */
  transitionRisk: z.string(),
  /** The transition die-off's size, before luck: the least and the most. */
  transitionSizeMin: z.number().min(0).max(1),
  transitionSizeMax: z.number().min(0).max(1),
  /** What every skill's safe band is multiplied by in this era. 1 or less. */
  bandNarrowing: z.number().gt(0).max(1),
  /** The skills that keep this era running. The floor share counts their holders. */
  coreSkillIds: z.array(z.string().min(1)),
  /** The skills this era introduces. Must match the skill catalogue. */
  newSkillIds: z.array(z.string().min(1)),
});
export type EraDef = z.infer<typeof eraDefSchema>;

/** Names an era row that is wrong, and why. Thrown by the checks, never swallowed. */
export class EraTableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EraTableError";
  }
}
