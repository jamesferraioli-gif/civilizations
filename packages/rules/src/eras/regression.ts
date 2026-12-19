import { projectModifiers } from "../projects/engine";
import { FIRST_STRUCTURE } from "../politics/catalogue";
import { snapLanding, structureAllowed, structureOf } from "../politics/structures";
import type { Ruleset } from "../ruleset/schema";
import { indexSkills, skillUsable } from "../skills/effects";
import type { SkillDef } from "../skills/schema";
import { worldScale } from "../year/births";
import type { YearStepHandler } from "../year/pipeline";
import { type YearState, livingCharacters, withSummary } from "../year/state";
import { type SkillCounts, skillCounts } from "./advance";
import { eraOf } from "./table";
import { industryThisYear, transitionInputs } from "./transition-rules";

/**
 * The upkeep floor, and falling back an era.
 *
 * Every era needs a minimum population and a minimum share of people holding
 * its core skills. A civilization below either for the ruleset's number of
 * years in a row falls back exactly one era. It is measured after the year's
 * die-offs and cataclysms, so a civilization cannot escape a fall it has just
 * brought on itself.
 *
 * Nobody loses a skill in a fall. A skill from an era the civilization no
 * longer holds simply does nothing until the era is regained.
 */

/** True when a skill does anything in the given era: its era, or the next era's gateway. */
export function isSkillActive(skill: SkillDef, worldEra: number): boolean {
  return skillUsable(skill, worldEra);
}

export interface FloorCheck {
  /** True when the civilization is under its era's floor on either count. */
  below: boolean;
  population: { have: number; need: number };
  /** Share of the living holding one of the era's core skills. */
  coreShare: { have: number; need: number };
}

/** Measures the civilization against its era's upkeep floor. The first era has none. */
export function checkFloor(state: YearState, ruleset: Ruleset): FloorCheck {
  return floorFor(state.world, state, skillCounts(state, false), ruleset);
}

/** The same measure from counts alone, for the public era display. */
export function floorFor(
  world: YearState["world"],
  source: Pick<YearState, "eras" | "skills">,
  counts: SkillCounts,
  ruleset: Ruleset,
): FloorCheck {
  const era = eraOf(source, world.era);
  const skills = indexSkills(source.skills);
  // Only skills that work in this era count, or a fallen civilization could never recover.
  let holding = 0;
  for (const id of era.coreSkillIds) {
    const skill = skills.get(id);
    if (skill && isSkillActive(skill, era.number)) holding += counts.holders(id);
  }
  const share = counts.population > 0 ? holding / counts.population : 0;
  const needPopulation = era.floorPopulation * worldScale(ruleset, world.sizedFor);
  return {
    below: counts.population < needPopulation || share < era.floorShare,
    population: { have: counts.population, need: needPopulation },
    coreShare: { have: share, need: era.floorShare },
  };
}

/**
 * Falls back one era. Knowledge is kept in full with a Library, and reduced by
 * the ruleset's share without one. Any transition in progress ends, the count
 * of years below the floor starts again, and a political structure the lower
 * era cannot hold gives way to one it can.
 */
export function applyRegression(state: YearState, ruleset: Ruleset): YearState {
  const { world } = state;
  if (world.era <= 1) return state;
  const era = world.era - 1;
  // A Library keeps knowledge through the fall, by as much as it is kept up.
  const library = projectModifiers(state, ruleset).knowledgeKeepFraction;
  const ordinary = 1 - ruleset.eras.regression.knowledgeLoss;
  const kept = world.hasLibrary ? 1 : library === null ? ordinary : Math.max(library, ordinary);
  let politics = world.politics;
  if (politics && !structureAllowed(structureOf(politics), era)) {
    const landing = snapLanding(structureOf(politics), politics.scales, era, true);
    politics = {
      ...politics,
      structureId: structureAllowed(landing, era) ? landing.id : FIRST_STRUCTURE,
      sinceYear: world.year,
      strain: 0,
      strainYears: 0,
      ruler: null,
    };
  }
  return {
    ...state,
    world: {
      ...world,
      era,
      eraStartedYear: world.year,
      knowledge: Math.floor(world.knowledge * kept),
      transition: null,
      yearsBelowFloor: 0,
      regressionCount: (world.regressionCount ?? 0) + 1,
      highestEra: Math.max(world.highestEra ?? world.era, world.era),
      politics,
    },
  };
}

export interface RegressionSummary {
  floor: FloorCheck;
  /** Years in a row below the floor, after this year. */
  yearsBelowFloor: number;
  /** How many years in a row bring a fall. */
  yearsToFall: number;
  /** Set in a year the civilization falls. */
  fell: { from: string; to: string; knowledgeKept: number; knowledgeLost: number } | null;
}

/**
 * The floor step: after the year's die-offs and cataclysms. It also adds this
 * year's industry to the total the climate will one day answer for.
 */
export const upkeepFloor: YearStepHandler = {
  name: "upkeepFloor",
  run(state, { ruleset }): YearState {
    if (livingCharacters(state).length === 0) return state;
    const floor = checkFloor(state, ruleset);
    const years = floor.below ? (state.world.yearsBelowFloor ?? 0) + 1 : 0;
    const limit = ruleset.eras.regression.yearsBelowFloor;
    const industry = Math.max(
      (state.world.accumulatedIndustry ?? 0) +
        industryThisYear(transitionInputs(state, ruleset), state.world.era, ruleset),
      0,
    );
    const counted: YearState = {
      ...state,
      world: { ...state.world, yearsBelowFloor: years, accumulatedIndustry: industry },
    };
    const falls = years >= limit && state.world.era > 1;
    const after = falls ? applyRegression(counted, ruleset) : counted;
    const summary: RegressionSummary = {
      floor,
      yearsBelowFloor: after.world.yearsBelowFloor ?? 0,
      yearsToFall: limit,
      fell: falls
        ? {
            from: eraOf(state, state.world.era).name,
            to: eraOf(after, after.world.era).name,
            knowledgeKept: after.world.knowledge,
            knowledgeLost: state.world.knowledge - after.world.knowledge,
          }
        : null,
    };
    return withSummary(after, "upkeep", summary);
  },
};
