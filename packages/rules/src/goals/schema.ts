import { z } from "zod";

/**
 * Personal goals: three per life, drawn at birth. Each is a row of data with a
 * condition the year's events are judged against, so a new goal needs a row,
 * not new code.
 */

export const GOAL_CONDITION_TYPES = [
  /** Live this many years. */
  "survive_years",
  /** Be alive through a die-off, and still alive after it. */
  "survive_die_off",
  /** Make a discovery by exploring. */
  "make_discovery",
  /** Have put labour or gold into a project that is finished. */
  "contribute_finished_project",
  /** Be among the first `target` to learn an era's gateway skill. */
  "gateway_first_n",
] as const;
export type GoalConditionType = (typeof GOAL_CONDITION_TYPES)[number];

export const goalDefSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  /** The era whose newborns can draw it. Null: any era. */
  era: z.number().int().min(1).nullable(),
  description: z.string().min(1),
  condition: z.strictObject({
    type: z.enum(GOAL_CONDITION_TYPES),
    /** What progress has to reach: years, or how many may be first. 1 for a single event. */
    target: z.number().int().min(1),
  }),
});
export type GoalDef = z.infer<typeof goalDefSchema>;

export function parseGoalCatalogue(candidate: unknown): GoalDef[] {
  const goals = z.array(goalDefSchema).parse(candidate);
  const seen = new Set<string>();
  for (const goal of goals) {
    if (seen.has(goal.id)) throw new Error(`Goal "${goal.id}" is in the catalogue twice`);
    seen.add(goal.id);
  }
  return goals;
}

/** One of a character's goals, as stored. */
export interface GoalProgress {
  goalId: string;
  progress: number;
  /** The year it was completed. Null until then. */
  completedYear: number | null;
}

/** A change to one of a character's goals, to be saved. */
export interface GoalUpdate extends GoalProgress {
  characterId: number;
  lineageId: number;
  /** True when this year completed it. */
  completed: boolean;
}
