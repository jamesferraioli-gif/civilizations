import { type Rng, rngFor } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import { indexSkills } from "../skills/effects";
import type { YearCharacter, YearState } from "../year/state";
import { livingCharacters } from "../year/state";
import { roundFood } from "../year/tally";
import {
  PROJECT_TYPES,
  type ProjectModifiers,
  type ProjectState,
  type ProjectType,
  type YearProject,
  type YearProjectLabour,
} from "./schema";

/**
 * The rules of shared projects. Pure: every function takes what it needs and
 * returns what changed. The worker loads the projects, runs the steps and saves
 * the result.
 */

export const NO_PROJECT_MODIFIERS: ProjectModifiers = {
  foodCapMult: 1,
  famineTollMult: 1,
  droughtTollMult: 1,
  stabilityBonus: 0,
  conflictTollMult: 1,
  densityLimitMult: new Map(),
  knowledgeKeepFraction: null,
  plagueTollMult: 1,
  knowledgeGrowthMult: 1,
  sewersRegions: new Set(),
  seedVaultRecoveryMult: 1,
  meteorWarning: false,
  meteorTollMult: 1,
  arkActive: false,
};

/** True for a project that still stands in some form: anything but destroyed. */
const stands = (project: YearProject) => project.state !== "destroyed";

/**
 * True when a project gives its benefit this year: it was finished in an
 * earlier year, has not been destroyed, and has some strength left. A project
 * finished this year helps from next year, so the order of the year's steps
 * never changes what a replay gives.
 */
export function givesBenefit(project: YearProject, year: number): boolean {
  return (
    (project.state === "complete" || project.state === "decaying") &&
    project.completedYear !== null &&
    project.completedYear < year &&
    project.strength > 0
  );
}

/** A multiplier at part strength: all of it at 1, none of it at 0. */
const scaled = (multiplier: number, strength: number) => 1 + (multiplier - 1) * strength;

/** What the standing projects change this year. */
export function getModifiers(
  projects: readonly YearProject[] | undefined,
  year: number,
  ruleset: Ruleset,
): ProjectModifiers {
  if (!projects || projects.length === 0) return NO_PROJECT_MODIFIERS;
  const b = ruleset.projectDefinitions.benefits;
  const density = new Map<number, number>();
  const sewers = new Set<number>();
  const out = { ...NO_PROJECT_MODIFIERS, densityLimitMult: density, sewersRegions: sewers };
  for (const project of projects) {
    if (!givesBenefit(project, year)) continue;
    const s = project.strength;
    switch (project.type) {
      case "granary":
        out.foodCapMult *= scaled(b.granaryReserveCap, s);
        out.famineTollMult *= scaled(b.granaryFamineToll, s);
        out.droughtTollMult *= scaled(b.granaryDroughtToll, s);
        break;
      case "walls":
        out.stabilityBonus += b.wallsStability * s;
        out.conflictTollMult *= scaled(b.wallsConflictToll, s);
        break;
      case "aqueduct":
        density.set(
          project.regionId,
          (density.get(project.regionId) ?? 1) * scaled(b.aqueductDensity, s),
        );
        break;
      case "library":
        out.knowledgeKeepFraction = Math.max(out.knowledgeKeepFraction ?? 0, b.libraryKeep * s);
        break;
      case "hospital":
        out.plagueTollMult *= scaled(b.hospitalPlagueToll, s);
        break;
      case "university":
        out.knowledgeGrowthMult *= scaled(b.universityKnowledge, s);
        break;
      case "sewers":
        // All or nothing: a sewer that half works still spreads disease.
        if (project.state === "complete") sewers.add(project.regionId);
        break;
      case "seed_vault":
        out.seedVaultRecoveryMult *= scaled(b.seedVaultRecovery, s);
        break;
      case "planetary_defence":
        out.meteorWarning = true;
        out.meteorTollMult *= scaled(b.defenceMeteorToll, s);
        break;
      case "ark":
        // Behind a switch until the worlds to carry on from exist.
        out.arkActive = b.arkEnabled && project.state === "complete";
        break;
      case "colony_ship":
        break;
    }
  }
  return out;
}

/** The year's project modifiers, straight from a year's state. */
export const projectModifiers = (state: YearState, ruleset: Ruleset): ProjectModifiers =>
  getModifiers(state.projectList, state.world.year, ruleset);

/** What a new project of a type will take to build, for a civilization of this size. */
export function labourRequiredFor(
  type: ProjectType,
  living: number,
  shipsFounded: number,
  ruleset: Ruleset,
): number {
  const { labourFloor, colonyShipMultiplier, types } = ruleset.projectDefinitions;
  const base = Math.max(living, labourFloor) * types[type].labourPerPerson;
  const scale = type === "colony_ship" ? colonyShipMultiplier ** shipsFounded : 1;
  return Math.max(Math.round(base * scale), 1);
}

/**
 * Opens the projects the world's era offers and that do not stand already. One
 * of each type, in the homeland: the first discovered region. Running it again
 * opens nothing more. A type lost to a cataclysm may be opened afresh; the lost
 * one stays on record. Colony ships are opened by the Planets rules, not here.
 */
export function spawnProjects(state: YearState, ruleset: Ruleset): YearProject[] {
  const projects = [...(state.projectList ?? [])];
  const homeland = [...state.regions]
    .filter((region) => region.discovered)
    .sort((a, b) => a.id - b.id)[0];
  if (!homeland) return projects;
  const living = livingCharacters(state).length;
  for (const type of PROJECT_TYPES) {
    if (type === "colony_ship") continue;
    const definition = ruleset.projectDefinitions.types[type];
    if (state.world.era < definition.eraAvailable) continue;
    if (projects.some((project) => project.type === type && stands(project))) continue;
    projects.push({
      id: null,
      type,
      regionId: homeland.id,
      eraAvailable: definition.eraAvailable,
      labourRequired: labourRequiredFor(type, living, 0, ruleset),
      progress: 0,
      state: "open",
      completedYear: null,
      strength: 1,
      contributorLineageIds: [],
    });
  }
  return projects;
}

/**
 * Which project a Build goes to: the one aimed at, if it is open and in the
 * builder's own region; otherwise the open project there that is nearest to
 * being finished. -1 when there is nothing to build.
 */
export function buildTarget(
  character: Pick<YearCharacter, "regionId" | "targetProjectId">,
  projects: readonly YearProject[],
): number {
  const open = (project: YearProject) =>
    project.state === "open" && project.regionId === character.regionId;
  if (character.targetProjectId !== null) {
    const aimed = projects.findIndex(
      (project) => project.id === character.targetProjectId && open(project),
    );
    if (aimed >= 0) return aimed;
  }
  let best = -1;
  projects.forEach((project, index) => {
    if (!open(project)) return;
    const left = project.labourRequired - project.progress;
    const bestLeft =
      best < 0 ? Infinity : projects[best]!.labourRequired - projects[best]!.progress;
    if (left < bestLeft) best = index;
  });
  return best;
}

export interface LabourResult {
  projects: YearProject[];
  /** Labour by project and lineage, to be saved. */
  labour: YearProjectLabour[];
  /** Labour that found no project to go to. */
  unspent: number;
  /** Projects finished this year, by their place in the list. */
  completed: number[];
}

/**
 * Puts the year's Build labour into the projects, and finishes any whose
 * progress has reached what it needs (from labour or from gold donated during
 * the year). `labourOf` is what one builder's year is worth, by their skill.
 */
export function applyBuildLabour(
  state: YearState,
  labourOf: (character: YearCharacter) => number,
): LabourResult {
  const projects = (state.projectList ?? []).map((project) => ({ ...project }));
  const byPair = new Map<string, YearProjectLabour>();
  let unspent = 0;
  for (const character of livingCharacters(state)) {
    if (character.action !== "build") continue;
    const worth = labourOf(character);
    const index = buildTarget(character, projects);
    if (index < 0) {
      unspent += worth;
      continue;
    }
    const project = projects[index]!;
    project.progress += worth;
    if (!project.contributorLineageIds.includes(character.lineageId)) {
      project.contributorLineageIds = [...project.contributorLineageIds, character.lineageId];
    }
    const key = `${index}:${character.lineageId}`;
    const entry = byPair.get(key) ?? {
      projectIndex: index,
      lineageId: character.lineageId,
      labour: 0,
    };
    entry.labour += worth;
    byPair.set(key, entry);
  }
  const completed: number[] = [];
  projects.forEach((project, index) => {
    if (project.state !== "open" || project.progress < project.labourRequired) return;
    project.state = "complete";
    project.completedYear = state.world.year;
    project.strength = 1;
    completed.push(index);
  });
  return { projects, labour: [...byPair.values()], unspent, completed };
}

/** The share of the living whose skill is a builder's, in one region or in the whole world. */
export function builderShare(
  characters: readonly YearCharacter[],
  skills: YearState["skills"],
  regionId: number | null = null,
): number {
  const index = indexSkills(skills);
  const here = characters.filter(
    (character) => character.alive && (regionId === null || character.regionId === regionId),
  );
  if (here.length === 0) return 0;
  const builders = here.filter(
    (character) => character.skillId && index.get(character.skillId)?.role === "builder",
  );
  return builders.length / here.length;
}

/** The smallest share of builders a finished project of this type needs. */
export const minBuilderShare = (type: ProjectType, ruleset: Ruleset): number =>
  ruleset.projectDefinitions.types[type].minBuilderShare ??
  ruleset.projectDefinitions.minBuilderShare;

/**
 * A year's upkeep. With too few builders, a finished project loses strength and
 * is decaying; at nothing it is a ruin. With enough, it mends, and a decaying or
 * ruined project is whole again once its strength is back to 1. A project
 * finished this year, an open one and a destroyed one are left as they are.
 */
export function stepUpkeep(
  projects: readonly YearProject[],
  share: number,
  year: number,
  ruleset: Ruleset,
): YearProject[] {
  const { decayStep, recoveryStep } = ruleset.projectDefinitions;
  return projects.map((project) => {
    const kept: ProjectState[] = ["complete", "decaying", "ruined"];
    if (!kept.includes(project.state) || project.completedYear === year) return project;
    if (share < minBuilderShare(project.type, ruleset)) {
      // Kept to a thousandth, so ten steps of a tenth come to exactly nothing.
      const strength = Math.max(roundFood(project.strength - decayStep), 0);
      return { ...project, strength, state: strength <= 0 ? "ruined" : "decaying" };
    }
    if (project.strength >= 1)
      return project.state === "complete" ? project : { ...project, state: "complete" };
    const strength = Math.min(roundFood(project.strength + recoveryStep), 1);
    return { ...project, strength, state: strength >= 1 ? "complete" : "decaying" };
  });
}

/**
 * The projects a cataclysm destroys, by their place in the list. An
 * extinction-level event destroys every one that stands. A lesser event that
 * damages buildings may destroy each project in a region it struck, on that
 * project's own seeded roll. Returns the list: the caller applies it.
 */
export function destroyedByCataclysm(
  projects: readonly YearProject[],
  cataclysm: { tier: "minor" | "major" | "extinction"; regionIds: readonly number[] },
  damagesBuildings: boolean,
  ruleset: Ruleset,
  stream: (key: string) => Rng,
): number[] {
  const lost: number[] = [];
  projects.forEach((project, index) => {
    if (!stands(project)) return;
    if (cataclysm.tier === "extinction") {
      lost.push(index);
      return;
    }
    if (!damagesBuildings || !cataclysm.regionIds.includes(project.regionId)) return;
    // Always drawn, so a replay rolls the same numbers whatever stands.
    const roll = stream(`project.${project.type}.${project.regionId}`).next();
    if (roll < ruleset.projectDefinitions.destroyChance[cataclysm.tier]) lost.push(index);
  });
  return lost;
}

/** The list with the named projects destroyed. */
export function destroyProjects(
  projects: readonly YearProject[],
  lost: readonly number[],
): YearProject[] {
  return projects.map((project, index) =>
    lost.includes(index) ? { ...project, state: "destroyed" as const, strength: 0 } : project,
  );
}

/** One line of a builder roll. */
export interface BuilderRollEntry {
  lineageId: number;
  labour: number;
  gold: number;
  /** Labour plus gold: what the roll is ordered by. */
  total: number;
  rank: number;
}

/**
 * The roll of builders from a project's contribution rows: each lineage once,
 * its years added up, largest total first. Ties go to the lower lineage id, so
 * the order never changes between two readings.
 */
export function builderRoll(
  rows: readonly { lineageId: number; labour: number; gold: number }[],
): BuilderRollEntry[] {
  const totals = new Map<number, { labour: number; gold: number }>();
  for (const row of rows) {
    const entry = totals.get(row.lineageId) ?? { labour: 0, gold: 0 };
    entry.labour += row.labour;
    entry.gold += row.gold;
    totals.set(row.lineageId, entry);
  }
  return [...totals.entries()]
    .map(([lineageId, entry]) => ({ lineageId, ...entry, total: entry.labour + entry.gold }))
    .sort((a, b) => b.total - a.total || a.lineageId - b.lineageId)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}

/**
 * A meteor that everyone is told of, when a Planetary defence stands: how many
 * years off it is. Each meteor is seen between the ruleset's fewest and most
 * years ahead, fixed by the world's seed and the year it lands, so the notice
 * never changes from one reading to the next. Null when there is nothing to tell.
 */
export function meteorNotice(
  warned: readonly { year: number; type: string }[] | undefined,
  world: { year: number; seed: number },
  built: ProjectModifiers,
  ruleset: Ruleset,
): { inYears: number } | null {
  if (!built.meteorWarning) return null;
  const { defenceWarningMin, defenceWarningMax } = ruleset.projectDefinitions.benefits;
  const span = Math.max(defenceWarningMax - defenceWarningMin, 0) + 1;
  for (const event of [...(warned ?? [])].sort((a, b) => a.year - b.year)) {
    if (event.type !== "meteor_impact" || event.year <= world.year) continue;
    const notice =
      defenceWarningMin +
      Math.floor(rngFor(world.seed, event.year, "defence.notice").next() * span);
    const inYears = event.year - world.year;
    if (inYears <= notice) return { inYears };
  }
  return null;
}
