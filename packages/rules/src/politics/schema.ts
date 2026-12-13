/**
 * Political structures: the shapes of the data.
 *
 * A society is described by three scales, each running from -1 to 1. Neither
 * end of any scale is the good one: both fail, with equal weight.
 *
 *   power    -1 dispersed    ...  1 concentrated
 *   economy  -1 individual   ...  1 collective
 *   rule     -1 free         ...  1 ordered
 *
 * Nobody chooses a structure. It is wherever the scales sit, among the
 * structures the era allows, and the scales move only with what everyone does.
 */

export const SCALE_IDS = ["power", "economy", "rule"] as const;
export type ScaleId = (typeof SCALE_IDS)[number];

/** One reading per scale, each from -1 to 1. */
export type Scales = Record<ScaleId, number>;

/**
 * What a structure changes while it lasts. Every factor multiplies something
 * that already exists, and 1 changes nothing.
 */
export interface StructureEffects {
  /** Food produced by Work. */
  foodOutput: number;
  /** How many years of food a region can keep. */
  reserveCap: number;
  /** An explorer's chance of a discovery. */
  discovery: number;
  /** Gold paid for a year survived. */
  goldPay: number;
  /** Added to the pay factor for each upgrade of the holder's skill. 0 adds nothing. */
  goldPerLevel: number;
  /** How fast stability climbs back in a calm year. */
  stabilityRecovery: number;
  /** How hard hunger, missed turns, crowding and surplus pull stability down. */
  stabilityLoss: number;
  /** The share of the living a food shortfall kills. */
  starvationToll: number;
  /** The share of the living a cataclysm takes. */
  disasterToll: number;
  /** How evenly hunger falls: 0 by personal risk, 1 the same for everyone. */
  evenHunger: number;
  /** How evenly a die-off falls, in the same way. */
  evenDieOff: number;
  /** What each upgrade of a skill adds to its output. */
  levelOutput: number;
  /** The protection a skill gives its holder in a die-off. */
  skillProtection: number;
  /** How exposed someone with no skill is in a die-off. */
  unskilledExposure: number;
  /** How wide every skill's safe band is. */
  bandWidth: number;
  /** True when stability recovers more slowly the larger the population. */
  strainsWithSize: boolean;
  /** True when stability only recovers as far as people turn up. */
  needsTurnout: boolean;
  /** True when one ruler's ability, rolled each generation, moves output. */
  ruler: boolean;
  /**
   * Effects on things that do not exist yet. Recorded so the numbers are
   * settled with the rest; nothing reads them until those parts are built.
   */
  later: {
    /** Labour and gold toward shared projects. */
    projectSpeed: number;
    /** The era's population cap. */
    populationCap: number;
    /** Food spent each year for every region held beyond the first. */
    regionUpkeep: number;
  };
}

export interface StructureDef {
  /** Stable id, such as `monarchy`. Stored on the world. */
  id: string;
  name: string;
  /** The first era in which it can exist. */
  fromEra: number;
  /**
   * The last era in which a society can move into it, other than by collapse.
   * A society still in it after that is out of its time, and strained by that
   * alone. Missing: it never goes out of date.
   */
  untilEra?: number;
  /** Where on the three scales this structure sits. */
  centre: Scales;
  /** What it changes. Anything left out is unchanged. */
  effects: Partial<Omit<StructureEffects, "later">> & {
    later?: Partial<StructureEffects["later"]>;
  };
  /**
   * Which way its own rewards push the scales each year, as shares of the
   * ruleset's yearly drift. This is the pendulum: left alone, every structure
   * walks toward its own breaking point.
   */
  drift: Partial<Scales>;
  /** True when the drift grows with the population. */
  driftGrowsWithSize?: boolean;
  /** Structures a break can land in. The nearest on the scales is chosen. */
  snapsTo: readonly string[];
  /** Where a collapse lands, in order of preference; the first the era allows. */
  collapsesTo: readonly string[];
  /** Shown to players: what it does well, and what it costs. Plain description only. */
  strengths: readonly string[];
  costs: readonly string[];
}

/** What a world remembers about its politics between years. */
export interface PoliticsState {
  structureId: string;
  scales: Scales;
  /** The year this structure began. */
  sinceYear: number;
  /** How far past its limits the structure is, 0 to 1. */
  strain: number;
  /** Years in a row under strain. */
  strainYears: number;
  /** Share of the living who submitted a turn in the last year resolved. */
  turnout: number;
  /** The ruler's ability, where the structure has one: what output is multiplied by. */
  ruler: { quality: number; sinceYear: number } | null;
}

/** How a break ends. From a peaceful handover to a collapse. */
export const SNAP_OUTCOMES = ["peaceful", "unrest", "civil_war", "collapse"] as const;
export type SnapOutcome = (typeof SNAP_OUTCOMES)[number];
