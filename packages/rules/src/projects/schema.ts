/**
 * Shared projects: what the civilization builds together.
 *
 * The values a project's `type` and `state` can take are fixed here and checked
 * by the database. Every number about a project is in the ruleset, under
 * `projectDefinitions`.
 */

export const PROJECT_TYPES = [
  "granary",
  "walls",
  "aqueduct",
  "library",
  "hospital",
  "university",
  "sewers",
  "seed_vault",
  "planetary_defence",
  "ark",
  "colony_ship",
] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

/**
 * open: being built. complete: finished and kept up. decaying: finished, with
 * too few builders to keep it up, so its benefit is fading. ruined: decayed to
 * nothing; it can still be brought back. destroyed: lost to a cataclysm, for good.
 */
export const PROJECT_STATES = ["open", "complete", "decaying", "ruined", "destroyed"] as const;
export type ProjectState = (typeof PROJECT_STATES)[number];

export const PROJECT_NAMES: Record<ProjectType, string> = {
  granary: "Granary",
  walls: "Walls",
  aqueduct: "Aqueduct",
  library: "Library",
  hospital: "Hospital",
  university: "University",
  sewers: "Sewers",
  seed_vault: "Seed vault",
  planetary_defence: "Planetary defence",
  ark: "Ark",
  colony_ship: "Colony ship",
};

/** What each project does once it stands, in a sentence. */
export const PROJECT_BENEFITS: Record<ProjectType, string> = {
  granary: "More food can be kept in store, and famine and drought take fewer.",
  walls: "Stability holds better, and unrest takes fewer.",
  aqueduct: "Its region can hold more people before it is crowded.",
  library: "Knowledge is kept if the civilization falls back an era.",
  hospital: "Plague takes fewer.",
  university: "Knowledge grows faster.",
  sewers: "Crowding no longer spreads disease in its region.",
  seed_vault: "After an extinction-level disaster, food recovers in half the time.",
  planetary_defence: "A meteor is seen years ahead, and takes fewer.",
  ark: "If Earth is emptied, the world carries on from its colonies.",
  colony_ship: "Carries settlers to another world.",
};

/** A project as a year is resolved with it. */
export interface YearProject {
  /** The stored row's id. Null for one opened this year and not saved yet. */
  id: number | null;
  type: ProjectType;
  regionId: number;
  eraAvailable: number;
  labourRequired: number;
  /** Labour put in so far, from Build and from gold. */
  progress: number;
  state: ProjectState;
  completedYear: number | null;
  /** How much of its benefit it gives, from 0 to 1. 1 while it is kept up. */
  strength: number;
  /** Every lineage that has put labour or gold into it, in any year. */
  contributorLineageIds: readonly number[];
}

/** Labour one lineage put into one project this year, to be saved with the year. */
export interface YearProjectLabour {
  /** Which project: its place in the year's project list. */
  projectIndex: number;
  lineageId: number;
  labour: number;
}

/**
 * What the standing projects change, worked out fresh each year. Every
 * multiplier is 1, and every amount 0, when nothing stands.
 */
export interface ProjectModifiers {
  foodCapMult: number;
  famineTollMult: number;
  droughtTollMult: number;
  /** Points of stability added each year. */
  stabilityBonus: number;
  conflictTollMult: number;
  /** What a region's room is multiplied by, by region id. */
  densityLimitMult: ReadonlyMap<number, number>;
  /** The share of knowledge kept through a fall. Null: the ordinary rule. */
  knowledgeKeepFraction: number | null;
  plagueTollMult: number;
  knowledgeGrowthMult: number;
  /** Regions where crowding no longer spreads disease. */
  sewersRegions: ReadonlySet<number>;
  /** What the years of lost food after an extinction-level event are multiplied by. */
  seedVaultRecoveryMult: number;
  /** True when a meteor is seen coming by everyone. */
  meteorWarning: boolean;
  meteorTollMult: number;
  arkActive: boolean;
}
