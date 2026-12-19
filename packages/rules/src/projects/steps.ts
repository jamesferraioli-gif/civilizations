import { holdingOf, indexSkills, outputMultiplier, startingSkill } from "../skills/effects";
import { politicalEffects } from "../politics/structures";
import { cataclysmEvent } from "../year/cataclysm-events";
import type { YearStepHandler } from "../year/pipeline";
import { roundFood } from "../year/tally";
import { type YearState, livingCharacters, withSummary } from "../year/state";
import {
  applyBuildLabour,
  builderShare,
  destroyProjects,
  destroyedByCataclysm,
  spawnProjects,
  stepUpkeep,
} from "./engine";
import type { YearProject } from "./schema";

/**
 * The year's steps for shared projects.
 *
 *   tally                 projectLabour      Build labour goes in; finished projects complete
 *   eraCheck              projectSpawn       the era's projects open
 *   eraCheck              projectUpkeep      too few builders: decay; enough: recovery
 *   cataclysmAndWindfall  projectDestruction a cataclysm may destroy what stands where it struck
 *
 * A project finished this year gives its benefit from next year.
 */

const openCount = (projects: readonly YearProject[]) => ({
  open: projects.filter((project) => project.state === "open").length,
});

/** The year's published record of what happened to projects: types only, never who built. */
function note(state: YearState, key: string, types: readonly string[]): YearState {
  if (types.length === 0) return state;
  const before = (state.summary.projects ?? {}) as Record<string, unknown>;
  return withSummary(state, "projects", { ...before, [key]: types });
}

export const projectLabour: YearStepHandler = {
  name: "projectLabour",
  run(state, { ruleset }): YearState {
    if (!state.projectList) return state;
    const skills = indexSkills(state.skills);
    const starting = startingSkill(skills);
    const politics = politicalEffects(state, ruleset);
    const result = applyBuildLabour(state, (character) =>
      outputMultiplier(
        holdingOf(skills, starting, character),
        "labour",
        state.world.era,
        ruleset,
        politics.levelOutput,
      ),
    );
    const projects = result.projects.map((project) => ({
      ...project,
      progress: roundFood(project.progress),
    }));
    // Everyone living whose lineage put labour or gold into a project finished this year.
    const credited = new Set(
      result.completed.flatMap((index) => projects[index]!.contributorLineageIds),
    );
    const contributors = livingCharacters(state)
      .filter((character) => credited.has(character.lineageId))
      .map((character) => character.id);
    const next: YearState = {
      ...state,
      projectList: projects,
      projects: openCount(projects),
      projectLabour: result.labour.map((entry) => ({ ...entry, labour: roundFood(entry.labour) })),
      projectContributors: [...(state.projectContributors ?? []), ...contributors],
    };
    return note(
      next,
      "completed",
      result.completed.map((index) => projects[index]!.type),
    );
  },
};

export const projectSpawn: YearStepHandler = {
  name: "projectSpawn",
  run(state, { ruleset }): YearState {
    // A world loaded without projects (a rules test, an old fixture) gets none.
    if (!state.projectList) return state;
    const before = state.projectList;
    const projects = spawnProjects(state, ruleset);
    if (projects.length === before.length) return state;
    const next = { ...state, projectList: projects, projects: openCount(projects) };
    return note(
      next,
      "opened",
      projects.slice(before.length).map((project) => project.type),
    );
  },
};

export const projectUpkeep: YearStepHandler = {
  name: "projectUpkeep",
  run(state, { ruleset }): YearState {
    if (!state.projectList || state.projectList.length === 0) return state;
    const share = builderShare(state.characters, state.skills);
    const projects = stepUpkeep(state.projectList, share, state.world.year, ruleset);
    const ruined = projects
      .filter(
        (project, index) =>
          project.state === "ruined" && state.projectList![index]!.state !== "ruined",
      )
      .map((project) => project.type);
    const next = withSummary({ ...state, projectList: projects }, "projectUpkeep", {
      builderShare: share,
    });
    return note(next, "ruined", ruined);
  },
};

export const projectDestruction: YearStepHandler = {
  name: "projectDestruction",
  run(state, { ruleset, stream }): YearState {
    const struck = state.cataclysm;
    if (!struck || !state.projectList || state.projectList.length === 0) return state;
    const lost = destroyedByCataclysm(
      state.projectList,
      struck,
      cataclysmEvent(struck.type)?.damagesBuildings === true,
      ruleset,
      stream,
    );
    if (lost.length === 0) return state;
    const projects = destroyProjects(state.projectList, lost);
    return note(
      { ...state, projectList: projects, projects: openCount(projects) },
      "destroyed",
      lost.map((index) => projects[index]!.type),
    );
  },
};
