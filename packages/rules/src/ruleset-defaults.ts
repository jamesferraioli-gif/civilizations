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
    probabilityFloor: 0.001,
    restRiskModifier: 0.6,
    exploreRiskModifier: 1.15,
  },

  cataclysm: {
    dailyChance: 0.008,
    lockoutDays: 30,
    indiscriminateShare: 0.5, // placeholder
    tiers: {
      // The output multipliers and the longest extinction-level effect are placeholders.
      minor: {
        share: 0.7,
        tollMin: 0.05,
        tollMax: 0.1,
        effectYearsMin: 1,
        effectYearsMax: 1,
        outputMultiplier: 0.8,
      },
      major: {
        share: 0.25,
        tollMin: 0.15,
        tollMax: 0.3,
        effectYearsMin: 2,
        effectYearsMax: 4,
        outputMultiplier: 0.65,
      },
      // Extinction-level takes the remaining 0.05 share.
      extinction: {
        tollMin: 0.4,
        tollMax: 0.7,
        effectYearsMin: 5,
        effectYearsMax: 8,
        outputMultiplier: 0.5,
      },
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
    spaceTransitionTollMin: 0.3,
    spaceTransitionTollMax: 0.6,
    earlyErasUntil: 5,
    spaceErasFrom: 12,
    severityMidpoint: 1, // placeholder
    triggers: {
      // Placeholders, for the balance simulator to tune. An era transition is
      // likelier to fire, so it lands between its second year and its tenth.
      era_transition: { baseChance: 0.1, growth: 0.15, maxChance: 0.6 },
      skill_out_of_band: { baseChance: 0.05, growth: 0.15, maxChance: 0.5 },
      food_shortage_or_surplus: { baseChance: 0.05, growth: 0.5, maxChance: 0.9 },
      density: { baseChance: 0.05, growth: 0.2, maxChance: 0.5 },
      low_stability: { baseChance: 0.05, growth: 0.25, maxChance: 0.6 },
    },
    foodShortageYears: 1,
    foodSurplusYears: 4, // placeholder
    stabilityFloor: 50, // placeholder
    starvationShare: 0.33, // placeholder
    leanStoreWeight: 0.25, // placeholder
    famineWeight: 3, // placeholder
    starvationCap: 0.5, // placeholder
    densityLimit: 1,
    elevatedFrom: 0.25, // placeholder
    highFrom: 1, // placeholder
  },

  births: {
    yearlyRate: 0.05,
    childhoodYears: 3,
    minBirths: 1,
    foundingBand: 20, // placeholder
    openBelow: 20,
    queueShare: 0.1,
    maxGrowthRate: 0.25,
    shortfallBirthShare: 0, // placeholder
    unrestBirthShare: 0.5, // placeholder
    newAgeMultiplier: 3,
    newAgeYears: 1,
    maxBirthsPerYear: 100_000,
    populationCapByEra: { "1": 1000 }, // placeholder
  },

  world: {
    homelandTerrain: "river_valley", // placeholder
    homelandCapacity: 150, // placeholder
  },

  gold: {
    survivorPay: 1,
    paidFromEra: 2,
    discoveryPay: 10,
    goalPay: 5,
    deficitWorkPay: 1,
    commonGoodPay: 1,
  },

  // What a skill costs is in the skill catalogue: 5 gold, then 15 and 40 to upgrade.
  skills: {
    maxUpgradeLevel: 2,
    oldEraOutputPenalty: 0.25, // placeholder
  },

  explore: {
    regionShare: 0.25, // placeholder
    clearSkiesMultiplier: 2,
  },

  adoption: {
    belowWeight: 5, // placeholder
    aboveWeight: 5, // placeholder
    cap: 3, // placeholder
  },

  // Placeholders: the names and thresholds are for the founder to review.
  titles: [
    { title: "Returning", field: "lives", threshold: 5 },
    { title: "Many-lived", field: "lives", threshold: 20 },
    { title: "Elder", field: "longestLife", threshold: 25 },
    { title: "Ancient", field: "longestLife", threshold: 60 },
    { title: "Witness of ages", field: "erasWitnessed", threshold: 3 },
    { title: "Survivor", field: "dieOffsSurvived", threshold: 3 },
    { title: "Unbroken", field: "dieOffsSurvived", threshold: 10 },
    { title: "Purposeful", field: "goalsCompleted", threshold: 5 },
    { title: "Pathfinder", field: "discoveries", threshold: 1 },
    { title: "Great discoverer", field: "discoveries", threshold: 5 },
    { title: "Builder", field: "projectsContributed", threshold: 1 },
    { title: "Master builder", field: "projectsContributed", threshold: 5 },
  ],

  survival: {
    // A fully prepared character (a skill at its highest level that is relevant
    // to the cause) is half as likely to die as an unprepared one: 1 - 0.5.
    resilienceWeight: 0.2,
    levelWeight: 0.15,
    relevanceBonus: 0.15,
    attritionLuckWeight: 0,
  },

  stability: {
    max: 100, // placeholder
    recoveryPerYear: 5, // placeholder
    shortfallPenalty: 40, // placeholder
    missedTurnPenalty: 40, // placeholder
    missedTurnTolerance: 0.1, // placeholder
    crowdingPenalty: 20, // placeholder
    surplusPenalty: 10, // placeholder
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
    reserveCapYears: 5, // placeholder
  },
} as const satisfies Ruleset;
