import { type GoalDef, parseGoalCatalogue } from "./schema";

/**
 * The goal catalogue. Data, seeded into the `goals` table on every deploy. Later
 * eras add their own rows here; the general pool (era null) serves every era.
 */
export const GOAL_CATALOGUE: readonly GoalDef[] = parseGoalCatalogue([
  // General pool: any era.
  goal("survive_ten_years", null, "Survive ten years", "survive_years", 10),
  goal("survive_twenty_five_years", null, "Survive twenty-five years", "survive_years", 25),
  goal("live_through_die_off", null, "Live through a die-off", "survive_die_off", 1),
  goal("make_discovery", null, "Make a discovery", "make_discovery", 1),
  goal(
    "contribute_finished_project",
    null,
    "Contribute to a project that gets finished",
    "contribute_finished_project",
    1,
  ),
  goal(
    "gateway_first_hundred",
    null,
    "Be among the first hundred to learn a new era's gateway skill",
    "gateway_first_n",
    100,
  ),

  // Stone Age.
  goal(
    "stone_survive_five_years",
    1,
    "Survive five years as a hunter-gatherer",
    "survive_years",
    5,
  ),
  goal(
    "stone_live_through_two_die_offs",
    1,
    "Live through two lean seasons' die-offs",
    "survive_die_off",
    2,
  ),
  goal(
    "stone_first_farmers",
    1,
    "Be among the first twenty-five to learn Farming",
    "gateway_first_n",
    25,
  ),
  goal("stone_two_discoveries", 1, "Make two discoveries", "make_discovery", 2),

  // Agricultural.
  goal("agri_survive_fifteen_years", 2, "Survive fifteen years on the land", "survive_years", 15),
  goal(
    "agri_live_through_famine",
    2,
    "Live through a die-off in the age of farming",
    "survive_die_off",
    1,
  ),
  goal(
    "agri_first_metalworkers",
    2,
    "Be among the first fifty to learn Metalworking",
    "gateway_first_n",
    50,
  ),
  goal("agri_three_discoveries", 2, "Make three discoveries", "make_discovery", 3),

  // Bronze Age.
  goal("bronze_survive_twenty_years", 3, "Survive twenty years", "survive_years", 20),
  goal(
    "bronze_live_through_three_die_offs",
    3,
    "Live through three die-offs",
    "survive_die_off",
    3,
  ),
  goal(
    "bronze_first_blacksmiths",
    3,
    "Be among the first fifty to learn Blacksmithing",
    "gateway_first_n",
    50,
  ),
  goal(
    "bronze_build_twice",
    3,
    "Contribute to two finished projects",
    "contribute_finished_project",
    2,
  ),
]);

function goal(
  id: string,
  era: number | null,
  description: string,
  type: GoalDef["condition"]["type"],
  target: number,
): GoalDef {
  return { id, era, description, condition: { type, target } };
}
