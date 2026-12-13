import { z } from "zod";

/**
 * The shape of one skill in the catalogue.
 *
 * The catalogue is data: it is seeded into the `skills` table and handed to the
 * rules as part of a year's state. Nothing in the rules names a skill, so a skill
 * can be added, or its numbers tuned, without touching a formula.
 */

/** What a skill is for. Each role fails in its own way when too many hold it. */
export const SKILL_ROLES = ["producer", "builder", "organiser", "protector"] as const;
export type SkillRole = (typeof SKILL_ROLES)[number];

/** The causes a skill can count as relevant to, when a die-off or cataclysm selects. */
export const RISK_TAGS = [
  "famine",
  "drought",
  "plague",
  "conflict",
  "flood",
  "earthquake",
  "storm",
  "systemic",
  "climate",
  "war",
] as const;
export type RiskTag = (typeof RISK_TAGS)[number];

const share = z.number().min(0).max(1);
const factor = z.number().min(0);

export const skillDefSchema = z
  .strictObject({
    /** Stable id, such as `farming`. Other parts refer to a skill by this, never by number. */
    id: z.string().regex(/^[a-z][a-z0-9_]*$/),
    name: z.string().min(1),
    /** The era that brings the skill. */
    era: z.number().int().min(1),
    role: z.enum(SKILL_ROLES),
    /** Gold to learn it. */
    cost: z.number().int().min(0),
    /** Gold for each upgrade, in order. */
    upgradeCosts: z.array(z.number().int().positive()),
    /**
     * What the holder's output is multiplied by at the first level, for food from
     * Work, labour from Build and the discovery chance from Explore; and what
     * each further level adds to all three.
     */
    output: z.strictObject({ food: factor, labour: factor, discovery: factor, perLevel: factor }),
    /** Personal resilience at the first level, from 0 to 1, and what each level adds. */
    resilience: z.strictObject({ base: share, perLevel: share }),
    /** The causes this skill protects against. */
    riskTags: z.array(z.enum(RISK_TAGS)).min(1),
    /** The safe range for the share of the living who hold it. Public. */
    safeBandMin: share,
    safeBandMax: share,
    /** True for the skill whose adoption opens its era. */
    isGateway: z.boolean(),
    /** True for the one skill everybody starts with: holding no other skill. */
    isStarting: z.boolean(),
  })
  .refine((skill) => skill.safeBandMin < skill.safeBandMax, {
    path: ["safeBandMax"],
    message: "must be above safeBandMin",
  });

export type SkillDef = z.infer<typeof skillDefSchema>;

/** Validates a whole catalogue: every skill well formed, ids unique, one starting skill. */
export function parseSkillCatalogue(candidate: unknown): SkillDef[] {
  const skills = z.array(skillDefSchema).parse(candidate);
  const seen = new Set<string>();
  for (const skill of skills) {
    if (seen.has(skill.id)) throw new Error(`Skill "${skill.id}" is in the catalogue twice`);
    seen.add(skill.id);
  }
  const starting = skills.filter((skill) => skill.isStarting);
  if (starting.length !== 1) {
    throw new Error(`The catalogue needs exactly one starting skill, and has ${starting.length}`);
  }
  return skills;
}
