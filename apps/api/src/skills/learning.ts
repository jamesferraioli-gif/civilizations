import type { TurnContext } from "@civ/db";
import {
  type LearnCheck,
  type LearnError,
  type LearnMode,
  type Ruleset,
  type SkillDef,
  checkLearn,
  skillUsable,
} from "@civ/rules";

/**
 * What a character may learn this year, in words. The skills screen shows these
 * and submitting a Learn action is checked against the same function, so the
 * two can never disagree. The server's answer is final: a client never decides.
 */

const years = (count: number) => `${count} ${count === 1 ? "year" : "years"}`;

export function learnMessage(
  error: LearnError,
  detail: { yearsLeft?: number; short?: number } = {},
): string {
  switch (error) {
    case "CHILDHOOD":
      return `Too young to learn: ${years(detail.yearsLeft ?? 0)} left`;
    case "INSUFFICIENT_GOLD":
      return `You need ${detail.short ?? 0} more gold`;
    case "MAX_LEVEL":
      return "Already at the highest level";
    case "SKILL_NOT_AVAILABLE":
      return "That skill cannot be learned in this era";
    case "SKILL_ALREADY_HELD":
      return "You already hold that skill. Upgrade it instead";
    case "SKILL_NOT_HELD":
      return "You can only upgrade the skill you hold";
    case "NOT_LIVING":
      return "You have no living character. You are waiting to be born.";
  }
}

export interface LearnOption {
  skill_id: string;
  mode: LearnMode;
  /** Gold it costs, or null when there is nothing to buy (the highest level is held). */
  cost: number | null;
  /** The level this would give. */
  level: number | null;
  enabled: boolean;
  code: LearnError | null;
  /** Why it is disabled, in words. Null when enabled. */
  reason: string | null;
}

/** The learner the rules need, from a turn. */
export function learnerOf(turn: TurnContext, childhoodYears: number) {
  return {
    learnFromYear: turn.character.learnFromYear ?? turn.character.bornYear + childhoodYears,
    gold: turn.character.gold,
    skillId: turn.character.skillId,
    skillLevel: turn.character.skillLevel,
  };
}

/** One check, with its refusal put into words. */
export function checkTurnLearn(
  turn: TurnContext,
  skill: SkillDef | undefined,
  mode: LearnMode,
  ruleset: Ruleset,
): { check: LearnCheck; message: string | null } {
  const learner = learnerOf(turn, ruleset.births.childhoodYears);
  const check = checkLearn(learner, skill, mode, turn.world, ruleset);
  return {
    check,
    message: check.ok
      ? null
      : learnMessage(check.error, {
          yearsLeft: learner.learnFromYear - turn.world.year,
          short: check.short,
        }),
  };
}

/**
 * Every skill this era offers, each with what the caller could do with it: learn
 * it, or upgrade it if they hold it.
 */
export function learnOptions(
  turn: TurnContext,
  skills: readonly SkillDef[],
  ruleset: Ruleset,
): LearnOption[] {
  return skills
    .filter((skill) => !skill.isStarting && skillUsable(skill, turn.world.era))
    .map((skill) => {
      const held = turn.character.skillId === skill.id;
      const mode: LearnMode = held ? "upgrade" : "learn";
      const { check, message } = checkTurnLearn(turn, skill, mode, ruleset);
      const price = held ? (skill.upgradeCosts[turn.character.skillLevel - 1] ?? null) : skill.cost;
      return {
        skill_id: skill.id,
        mode,
        cost: check.ok ? check.cost : check.error === "MAX_LEVEL" ? null : price,
        level: check.ok ? check.level : null,
        enabled: check.ok,
        code: check.ok ? null : check.error,
        reason: message,
      };
    });
}
