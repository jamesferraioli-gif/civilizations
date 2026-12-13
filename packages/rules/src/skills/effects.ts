import type { Ruleset } from "../ruleset/schema";
import type { RiskTag, SkillDef } from "./schema";

/**
 * What a skill does for its holder: more output, and a better chance of living
 * through a die-off.
 *
 * Order of application, the same everywhere:
 *   1. Is the skill usable in the era the world is in now? If not it does nothing.
 *   2. Output: the skill's factor for what was done, plus its per-level bonus,
 *      then the old-era penalty if the skill belongs to an earlier era.
 *   3. Risk (in the survival scoring): the action's factor, times one minus the
 *      protection from resilience, level and relevance, times the missed-turn
 *      multiplier, times the region's danger. The final chance is capped last.
 */

/** A catalogue looked up by skill id. */
export type SkillIndex = ReadonlyMap<string, SkillDef>;

export function indexSkills(skills: readonly SkillDef[] | undefined): SkillIndex {
  return new Map((skills ?? []).map((skill) => [skill.id, skill]));
}

/**
 * True when a skill can be learned and works in this era: it belongs to this
 * era or an earlier one, or it is the gateway to the next. After a fall back to
 * an earlier era, the lost era's skills stop working until it is regained.
 */
export function skillUsable(skill: SkillDef, era: number): boolean {
  return skill.era <= era || (skill.isGateway && skill.era === era + 1);
}

/**
 * What a character works with: the skill they hold, or, with none, the starting
 * skill everyone has. So a character who never learns anything is still hunting
 * and gathering ages later, and it is worth less then, like any old skill.
 */
export function holdingOf(
  skills: SkillIndex,
  starting: SkillDef | undefined,
  character: { skillId?: string | null; skillLevel?: number },
): { skill: SkillDef | undefined; level: number } {
  if (character.skillId) {
    return { skill: skills.get(character.skillId), level: character.skillLevel ?? 0 };
  }
  return { skill: starting, level: starting ? 1 : 0 };
}

/** The catalogue's starting skill, if it has one. */
export function startingSkill(skills: SkillIndex): SkillDef | undefined {
  for (const skill of skills.values()) if (skill.isStarting) return skill;
  return undefined;
}

export type OutputKind = "food" | "labour" | "discovery";

/**
 * What a character's output of one kind is multiplied by. 1 with no skill, or
 * with a skill the world has lost. Never 0 for a skill that works: an old skill
 * is worth less, not nothing.
 */
export function outputMultiplier(
  holding: { skill: SkillDef | undefined; level: number },
  kind: OutputKind,
  era: number,
  ruleset: Ruleset,
  /** What each upgrade's bonus is multiplied by. A political structure can change it. */
  levelFactor = 1,
): number {
  const { skill, level } = holding;
  if (!skill || level < 1 || !skillUsable(skill, era)) return 1;
  const atLevel = skill.output[kind] + skill.output.perLevel * (level - 1) * levelFactor;
  return skill.era < era ? atLevel * (1 - ruleset.skills.oldEraOutputPenalty) : atLevel;
}

/** What the survival scoring needs from a character's skill. All 0 without a working one. */
export interface SkillProtection {
  /** 0 to 1: the skill's resilience at this level. */
  resilience: number;
  /** 0 at the first level, 1 at the highest. */
  level: number;
  /** The causes this skill protects against. */
  riskTags: readonly RiskTag[];
}

export const NO_PROTECTION: SkillProtection = { resilience: 0, level: 0, riskTags: [] };

export function skillProtection(
  holding: { skill: SkillDef | undefined; level: number },
  era: number,
  ruleset: Ruleset,
): SkillProtection {
  const { skill, level } = holding;
  if (!skill || level < 1 || !skillUsable(skill, era)) return NO_PROTECTION;
  const upgrades = ruleset.skills.maxUpgradeLevel;
  return {
    resilience: Math.min(skill.resilience.base + skill.resilience.perLevel * (level - 1), 1),
    level: upgrades > 0 ? Math.min((level - 1) / upgrades, 1) : 0,
    riskTags: skill.riskTags,
  };
}
