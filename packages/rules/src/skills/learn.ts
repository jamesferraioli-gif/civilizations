import type { Ruleset } from "../ruleset/schema";
import { skillUsable } from "./effects";
import type { SkillDef } from "./schema";

/**
 * Whether a character may learn or upgrade a skill, and what it costs.
 *
 * One function decides, for the skills screen, for submitting a Learn action and
 * again when the year resolves, so the three can never disagree. Gold is not
 * taken when the action is chosen: it is taken when the year resolves, so a
 * player who changes their mind loses nothing.
 */

export const LEARN_MODES = ["learn", "upgrade"] as const;
export type LearnMode = (typeof LEARN_MODES)[number];

export const LEARN_ERRORS = [
  "CHILDHOOD",
  "SKILL_NOT_AVAILABLE",
  "INSUFFICIENT_GOLD",
  "MAX_LEVEL",
  "NOT_LIVING",
  "SKILL_ALREADY_HELD",
  "SKILL_NOT_HELD",
] as const;
export type LearnError = (typeof LEARN_ERRORS)[number];

export interface Learner {
  /** The first year this character may learn: their birth year plus childhood. */
  learnFromYear: number;
  gold: number;
  skillId: string | null;
  /** 0 with no skill; 1 when first learned; one more for each upgrade. */
  skillLevel: number;
}

export type LearnCheck =
  | { ok: true; cost: number; skillId: string; level: number }
  | {
      ok: false;
      error: LearnError;
      /** Gold still needed, for INSUFFICIENT_GOLD. */ short?: number;
    };

export function checkLearn(
  learner: Learner,
  skill: SkillDef | undefined,
  mode: LearnMode,
  world: { year: number; era: number },
  ruleset: Ruleset,
): LearnCheck {
  if (world.year < learner.learnFromYear) return { ok: false, error: "CHILDHOOD" };
  // The starting skill is what everyone has without learning anything.
  if (!skill || skill.isStarting || !skillUsable(skill, world.era)) {
    return { ok: false, error: "SKILL_NOT_AVAILABLE" };
  }

  let cost: number;
  let level: number;
  if (mode === "learn") {
    if (learner.skillId === skill.id) return { ok: false, error: "SKILL_ALREADY_HELD" };
    cost = skill.cost;
    level = 1;
  } else {
    if (learner.skillId !== skill.id || learner.skillLevel < 1) {
      return { ok: false, error: "SKILL_NOT_HELD" };
    }
    const upgradesDone = learner.skillLevel - 1;
    const price = skill.upgradeCosts[upgradesDone];
    if (upgradesDone >= ruleset.skills.maxUpgradeLevel || price === undefined) {
      return { ok: false, error: "MAX_LEVEL" };
    }
    cost = price;
    level = learner.skillLevel + 1;
  }

  if (learner.gold < cost) {
    return { ok: false, error: "INSUFFICIENT_GOLD", short: cost - learner.gold };
  }
  return { ok: true, cost, skillId: skill.id, level };
}
