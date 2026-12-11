import type { Ruleset } from "./ruleset/schema";

/**
 * Starting values for every tunable number in the game.
 *
 * This is the only file in the rules engine where game numbers may be written; a
 * lint rule rejects them anywhere else. Formulas never read this file. They read
 * the active ruleset, which is passed in as an argument, and this file supplies
 * the values a new database starts from.
 *
 * Every value is a playtest starting point, not a final balance decision. Values
 * marked "placeholder" are not in the design document at all and were chosen only
 * so the game can run; tune those first in the balance pass.
 *
 * The four to tune first, by the founder's order: the daily cataclysm chance, the
 * die-off sizes, skill costs (added with the skills part), and the missed-turn
 * multiplier.
 */
export const RULESET_DEFAULTS = {
  turn: {
    defaultAction: "work",
  },

  risk: {
    missedTurnMultiplier: 2,
    sicknessBaseChance: 0.01,
    probabilityCap: 0.9,
    restRiskModifier: 0.5, // placeholder
    exploreRiskModifier: 1.1, // placeholder
  },

  cataclysm: {
    dailyChance: 0.008,
    lockoutDays: 30,
    indiscriminateShare: 0.5, // placeholder
    tiers: {
      minor: { share: 0.7, tollMin: 0.05, tollMax: 0.1 },
      major: { share: 0.25, tollMin: 0.15, tollMax: 0.3 },
      // Extinction-level takes the remaining 0.05 share.
      extinction: { tollMin: 0.4, tollMax: 0.7 },
    },
  },

  windfall: {
    dailyChance: 0.015,
  },

  attrition: {
    luckMin: 0.6,
    luckMax: 1.4,
    stackingCap: 0.75,
    transitionTollMin: 0.15,
    transitionTollMax: 0.4,
    otherTollMin: 0.05,
    otherTollMax: 0.2,
  },

  births: {
    yearlyRate: 0.05,
    childhoodYears: 3,
    minBirths: 1,
    foundingBand: 20, // placeholder
    populationCapByEra: { "1": 1000 }, // placeholder
  },

  world: {
    homelandTerrain: "river_valley", // placeholder
    homelandCapacity: 150, // placeholder
  },

  gold: {
    survivorPay: 1,
    paidFromEra: 2,
  },

  stability: {
    max: 100, // placeholder
    recoveryPerYear: 5, // placeholder
    shortfallPenalty: 40, // placeholder
  },

  lineage: {
    // Names that would pass for the game itself or its staff. Add to this list
    // by publishing a new ruleset version.
    blockedNames: [
      "admin",
      "administrator",
      "moderator",
      "mod",
      "staff",
      "support",
      "system",
      "official",
      "civilizations",
      "the chronicle",
      "anonymous",
      "unknown",
      "nobody",
      "null",
      "undefined",
    ],
  },

  stoneAge: {
    workFood: 2, // placeholder
    restFood: 0.25, // placeholder
    exploreFoodCost: 0.5, // placeholder
    exploreDiscoveryChance: 0.02, // placeholder
    foodPerPerson: 1, // placeholder
    knowledgePerDiscovery: 1, // placeholder
  },
} as const satisfies Ruleset;
