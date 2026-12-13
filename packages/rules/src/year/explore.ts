import type { Rng } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import { type SkillIndex, outputMultiplier } from "../skills/effects";
import type { YearCharacter, YearDiscovery } from "./state";

/**
 * Explore: each explorer has a small chance of a discovery. It costs food
 * whether or not anything is found.
 *
 * Every explorer rolls on their own stream, keyed by their id, so the same
 * world, year and seed always find the same things, and adding or removing an
 * explorer never changes anybody else's luck.
 */

export interface ExploreInput {
  era: number;
  skills: SkillIndex;
  /** From the year's condition: 2 under Clear skies. 1 when there is none. */
  discoveryMultiplier: number;
  /** True when there is undiscovered land a discovery could open. */
  landToFind: boolean;
}

export interface ExploreResult {
  discoveries: YearDiscovery[];
  /** Food the explorers used, on top of what they ate. */
  foodCost: number;
  /** Knowledge the discoveries added. Finding land adds none. */
  knowledgeGained: number;
}

/** One explorer's chance of a discovery this year. Never above 1. */
export function discoveryChance(
  explorer: Pick<YearCharacter, "skillId" | "skillLevel">,
  input: ExploreInput,
  ruleset: Ruleset,
): number {
  const skill = explorer.skillId ? input.skills.get(explorer.skillId) : undefined;
  const fromSkill = outputMultiplier(
    { skill, level: explorer.skillLevel ?? 0 },
    "discovery",
    input.era,
    ruleset,
  );
  return Math.min(
    ruleset.stoneAge.exploreDiscoveryChance * input.discoveryMultiplier * fromSkill,
    1,
  );
}

export function resolveExplore(
  explorers: readonly YearCharacter[],
  input: ExploreInput,
  ruleset: Ruleset,
  stream: (key: string) => Rng,
): ExploreResult {
  const { exploreFoodCost, knowledgePerDiscovery } = ruleset.stoneAge;
  const discoveries: YearDiscovery[] = [];
  for (const explorer of explorers) {
    if (!stream(`explore.${explorer.id}`).chance(discoveryChance(explorer, input, ruleset))) {
      continue;
    }
    const foundLand =
      input.landToFind && stream(`explore-kind.${explorer.id}`).chance(ruleset.explore.regionShare);
    discoveries.push({
      characterId: explorer.id,
      lineageId: explorer.lineageId,
      kind: foundLand ? "region" : "knowledge",
    });
  }
  return {
    discoveries,
    foodCost: explorers.length * exploreFoodCost,
    knowledgeGained:
      discoveries.filter((discovery) => discovery.kind === "knowledge").length *
      knowledgePerDiscovery,
  };
}
