import {
  GOAL_CATALOGUE,
  type GoalDef,
  SKILL_CATALOGUE,
  type SkillDef,
  parseGoalCatalogue,
  parseSkillCatalogue,
} from "@civ/rules";
import { asc, notInArray, sql } from "drizzle-orm";
import type { Executor } from "./client";
import { goals, skills } from "./schema";

/**
 * The skill and goal catalogues: seeded from the rules package, read back for
 * the year resolver and the API.
 */

/**
 * Writes both catalogues into the database. Safe to run on every deploy: a row
 * is matched by its stable id and brought up to date, and nothing a character
 * refers to is ever removed.
 */
export async function seedCatalogues(
  db: Executor,
  catalogue: { skills?: readonly SkillDef[]; goals?: readonly GoalDef[] } = {},
): Promise<{ skills: number; goals: number }> {
  // Validated before anything is written: a bad role or band fails here, by name.
  const skillRows = parseSkillCatalogue(catalogue.skills ?? SKILL_CATALOGUE);
  const goalRows = parseGoalCatalogue(catalogue.goals ?? GOAL_CATALOGUE);

  if (skillRows.length > 0) {
    await db
      .insert(skills)
      .values(skillRows)
      .onConflictDoUpdate({
        target: skills.id,
        set: {
          name: sql`excluded.name`,
          era: sql`excluded.era`,
          role: sql`excluded.role`,
          cost: sql`excluded.cost`,
          upgradeCosts: sql`excluded.upgrade_costs`,
          output: sql`excluded.output`,
          resilience: sql`excluded.resilience`,
          riskTags: sql`excluded.risk_tags`,
          safeBandMin: sql`excluded.safe_band_min`,
          safeBandMax: sql`excluded.safe_band_max`,
          isGateway: sql`excluded.is_gateway`,
          isStarting: sql`excluded.is_starting`,
        },
      });
  }
  if (goalRows.length > 0) {
    await db
      .insert(goals)
      .values(goalRows)
      .onConflictDoUpdate({
        target: goals.id,
        set: {
          era: sql`excluded.era`,
          description: sql`excluded.description`,
          condition: sql`excluded.condition`,
          retired: false,
        },
      });
    // A goal dropped from the catalogue is no longer drawn. Its row stays, for
    // the lives that already hold it.
    await db
      .update(goals)
      .set({ retired: true })
      .where(
        notInArray(
          goals.id,
          goalRows.map((goal) => goal.id),
        ),
      );
  }
  return { skills: skillRows.length, goals: goalRows.length };
}

/** The whole skill catalogue, in era order. */
export async function loadSkillCatalogue(db: Executor): Promise<SkillDef[]> {
  const rows = await db.select().from(skills).orderBy(asc(skills.era), asc(skills.id));
  return rows.map((row): SkillDef => ({
    ...row,
    riskTags: row.riskTags as SkillDef["riskTags"],
  }));
}

/** The goals that can be drawn or judged. */
export async function loadGoalCatalogue(db: Executor): Promise<GoalDef[]> {
  const rows = await db.select().from(goals).orderBy(asc(goals.id));
  return rows
    .filter((row) => !row.retired)
    .map((row) => ({
      id: row.id,
      era: row.era,
      description: row.description,
      condition: row.condition as GoalDef["condition"],
    }));
}

/** Every goal ever seeded, including retired ones, for showing a life's goals. */
export async function loadAllGoals(db: Executor): Promise<Map<string, GoalDef>> {
  const rows = await db.select().from(goals);
  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        era: row.era,
        description: row.description,
        condition: row.condition as GoalDef["condition"],
      },
    ]),
  );
}
