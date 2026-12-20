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
    // Every value from here to the end of the block is a placeholder.
    mitigation: { perShare: 0.5, perUpgrade: 0.25, cap: 0.3 },
    warnedTollReduction: 0.3,
    strangeLightsChance: 0.01,
    events: {
      // Hits food for several years.
      megadrought: {
        weight: 1,
        eraFrom: 1,
        tollFactor: 1,
        foodFactor: 1,
        yearsFactor: 1.5,
        reserveLoss: 0,
        capMultiplier: 1,
        densityWeight: 0,
        tradeWeight: 0,
      },
      // Hits the food in store, and buildings.
      great_flood: {
        weight: 1,
        eraFrom: 1,
        tollFactor: 1,
        foodFactor: 0.5,
        yearsFactor: 1,
        reserveLoss: 0.5,
        capMultiplier: 1,
        densityWeight: 0,
        tradeWeight: 0,
      },
      // Hits people, in proportion to how crowded they are.
      earthquake: {
        weight: 1,
        eraFrom: 1,
        tollFactor: 1,
        foodFactor: 0.25,
        yearsFactor: 1,
        reserveLoss: 0,
        capMultiplier: 1,
        densityWeight: 1,
        tradeWeight: 0,
      },
      // Hits food everywhere.
      volcanic_winter: {
        weight: 1,
        eraFrom: 1,
        tollFactor: 1,
        foodFactor: 1,
        yearsFactor: 1,
        reserveLoss: 0,
        capMultiplier: 1,
        densityWeight: 0,
        tradeWeight: 0,
      },
      // Hits food and the population cap, for many years.
      ice_age: {
        weight: 1,
        eraFrom: 1,
        tollFactor: 1,
        foodFactor: 0.75,
        yearsFactor: 3,
        reserveLoss: 0,
        capMultiplier: 0.8,
        densityWeight: 0,
        tradeWeight: 0,
      },
      // Damages everything. Never minor.
      meteor_impact: {
        weight: 1,
        eraFrom: 1,
        tollFactor: 1,
        foodFactor: 1,
        yearsFactor: 1,
        reserveLoss: 0.5,
        capMultiplier: 1,
        densityWeight: 0,
        tradeWeight: 0,
      },
      // Hits people: worse where they are crowded and where many trade.
      plague: {
        weight: 1,
        eraFrom: 2,
        tollFactor: 1,
        foodFactor: 0.25,
        yearsFactor: 1,
        reserveLoss: 0,
        capMultiplier: 1,
        densityWeight: 0.5,
        tradeWeight: 1,
      },
      // From the Modern era: hits what runs on power. Few die of it directly.
      solar_storm: {
        weight: 1,
        eraFrom: 9,
        tollFactor: 0.5,
        foodFactor: 0.75,
        yearsFactor: 1,
        reserveLoss: 0,
        capMultiplier: 1,
        densityWeight: 0,
        tradeWeight: 0,
      },
    },
  },

  windfall: {
    dailyChance: 0.015,
    // Placeholders, except that the golden age is the rarest.
    weights: {
      bumper_harvest: 5,
      mild_decade: 3,
      great_discovery: 3,
      baby_boom: 4,
      rich_find: 4,
      golden_age: 1,
    },
    bumperHarvest: { foodMultiplier: 1.5, years: 1 },
    mildDecade: { attritionMultiplier: 0.85, years: 10 }, // placeholder reduction
    greatDiscovery: { targetShare: 0.05 }, // placeholder
    babyBoom: { birthMultiplier: 2, years: 3 },
    richFind: { gold: 3 }, // placeholder
    goldenAge: { knowledgeMultiplier: 2, workGold: 1, years: 5 },
  },

  chronicle: { monumentThreshold: 0.25 },
  // What a right guess is worth to someone waiting to be born: a share of the
  // line, so it is worth the same whether thirty are waiting or thirty thousand.
  // Placeholders, to be tuned.
  foresight: {
    perYearPrediction: 0.01,
    perTenYearPrediction: 0.03,
    capPerLife: 0.2,
    eraWindowYears: 10,
  },

  hall: { thousandYear: { year: 1000, planetsAlive: 3 } },

  // Every number here is a placeholder. A hazard of 0 means that kind of
  // disaster never strikes that terrain; an event not named strikes as anywhere.
  terrain: {
    river_valley: {
      weight: 3,
      foodYield: 1,
      tradeBonus: 1,
      herdingBonus: 1,
      room: 1,
      hazards: { great_flood: 3, earthquake: 0, megadrought: 0.5 },
    },
    coast: {
      weight: 2,
      foodYield: 0.9,
      tradeBonus: 1.25,
      herdingBonus: 1,
      room: 0.8,
      hazards: { great_flood: 2, earthquake: 1 },
    },
    mountain: {
      weight: 2,
      foodYield: 0.75,
      tradeBonus: 1,
      herdingBonus: 1,
      room: 0.5,
      hazards: { great_flood: 0, earthquake: 3 },
    },
    steppe: {
      weight: 2,
      foodYield: 0.8,
      tradeBonus: 1,
      herdingBonus: 1.5,
      room: 0.7,
      hazards: { great_flood: 0.5, megadrought: 3 },
    },
  },

  regions: {
    max: 8, // the homeland and seven more
    maxOpenedPerYear: 1,
    tradeUnlockShare: 0.05,
    majorSpread: 2,
    disasterMemoryYears: 10,
  },

  // Eras by number: see eras/catalogue.ts. Every labour figure and benefit is a
  // placeholder for the playtest to tune.
  projectDefinitions: {
    goldToLabour: 1,
    minBuilderShare: 0.03,
    decayStep: 0.1,
    recoveryStep: 0.2,
    destroyChance: { minor: 0.15, major: 0.4 },
    colonyShipMultiplier: 1.5,
    labourFloor: 20,
    types: {
      granary: { eraAvailable: 2, labourPerPerson: 0.5 },
      walls: { eraAvailable: 3, labourPerPerson: 0.75 },
      aqueduct: { eraAvailable: 5, labourPerPerson: 1 },
      library: { eraAvailable: 5, labourPerPerson: 1 },
      hospital: { eraAvailable: 6, labourPerPerson: 1.25 },
      university: { eraAvailable: 7, labourPerPerson: 1.5 },
      sewers: { eraAvailable: 8, labourPerPerson: 1.5 },
      seed_vault: { eraAvailable: 10, labourPerPerson: 2 },
      planetary_defence: { eraAvailable: 11, labourPerPerson: 2.5 },
      ark: { eraAvailable: 13, labourPerPerson: 3 },
      colony_ship: { eraAvailable: 15, labourPerPerson: 3 },
    },
    benefits: {
      granaryReserveCap: 1.5,
      granaryFamineToll: 0.75,
      granaryDroughtToll: 0.75,
      granaryFloodLoss: 0.5,
      wallsStability: 1,
      wallsConflictToll: 0.75,
      aqueductDensity: 1.25,
      libraryKeep: 1,
      hospitalPlagueToll: 0.6,
      universityKnowledge: 1.25,
      seedVaultRecovery: 0.5,
      defenceMeteorToll: 0.6,
      defenceWarningMin: 1,
      defenceWarningMax: 3,
      arkEnabled: false,
    },
  },

  situation: {
    weights: { quiet: 1, condition: 1, dilemma: 1 },
    noRepeatWindow: 1,
  },

  dilemma: {
    effectYears: 5, // placeholder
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
    severeFrom: 2, // placeholder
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

  // Eras: how a transition into a new era runs, and how a civilization falls back.
  // The era table itself (targets, shares, years, floors, sizes) is data in
  // packages/rules/src/eras/catalogue.ts. Every value here is a placeholder.
  eras: {
    transition: {
      // The die-off cannot come in the year the era begins. From the second
      // year its chance is base + growth for each year since, and by the
      // tenth it is certain: never a date, only a chance that keeps rising.
      firstYear: 2,
      baseChance: 0.14,
      growthPerYear: 0.06,
      certainFromYear: 10,
      // While the transition lasts, a new era's tools raise output.
      outputMultiplier: 1.25,
      // Gateway holders who took the skill within this many years count as synchronised.
      syncWindowYears: 2,
      syncWeight: 1,
      ruleWeight: 1,
    },
    regression: {
      yearsBelowFloor: 5,
      knowledgeLoss: 0.5,
      // An era held before is regained without waiting out its full length.
      reclimbMinYears: 5,
    },
    risk: { elevatedFrom: 0.25, highFrom: 0.5, severeFrom: 0.75 },
  },

  // What each era's transition puts at risk. One block for each era's rule.
  // When too few are left to keep a civilization going, it ends. The line is a
  // share of the most alive in recent years, and it rises every era.
  collapse: {
    fromEra: 2,
    baseShare: 0.45,
    sharePerEra: 0.005,
    windowYears: 10,
    minPeak: 20,
  },

  transitionRules: {
    stoneAge: { smallBand: 30, bufferYears: 1, threshold: 0.5 },
    agricultural: { hunterFloor: 0.2, failedHarvestMultiplier: 3 },
    bronzeAge: { producerFloor: 0.4 },
    ironAge: { warfareFull: 0.4 },
    classical: { adminBase: 0.05, adminPerFullness: 0.1 },
    medieval: { medicineFloor: 0.05, densityHigh: 0.8 },
    renaissance: { navigatorsLimit: 0.3, bubbleWeight: 0.5, diseaseWeight: 0.5 },
    industrial: { industryLimit: 0.5, publicHealthFloor: 0.05, densityHigh: 0.8 },
    modern: { warfareFull: 0.2, nuclearFull: 0.1, tollMultiplier: 2 },
    information: { allRegions: true },
    present: { industryFromEra: 8, climateFull: 30, renewableOffset: 1 },
    nearFuture: { producerFloor: 0.3, foodSkillLossFrom: 0.5 },
    interplanetary: { offWorldFull: 0.5, ecosystemsFloor: 0.1 },
    solar: { settlementsSafe: 4 },
    interstellar: { governanceFloor: 0.05, shipsFull: 10 },
  },

  // Computer-run lineages that fill out a world while few people are playing.
  // With 20 for each human: 1 human makes a world of 100, 10 make 210, 100 make
  // 2,100, and from 477 humans the total stays at 10,000 while they make room.
  bots: {
    enabled: true,
    perHuman: 20,
    minTotal: 100,
    maxTotal: 10_000,
    // They arrive a few at a time: each year at most a tenth more lineages than
    // the game already has, and never fewer than 2 while more are wanted.
    yearlyGrowth: 0.1,
    minPerYear: 2,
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

  // Political structures. Every value here is a placeholder for the balance pass.
  politics: {
    // No structure can break before this era: until then there is nowhere else to go.
    snapsFromEra: 2,
    minPeople: 2,
    inertia: 0.1,
    centreWeight: 0.5,
    driftPerYear: 0.02,
    turnoutDriftWeight: 1,
    sizeDriftMax: 2,
    comfortSize: 150,
    sizeRecoveryFloor: 0.5,
    topShareOf: 0.1,
    hoardGold: 15,
    signals: {
      goldTopShare: { neutral: 0.4, weight: 1 },
      skillGap: { neutral: 0.06, weight: 1 },
      learning: { neutral: 0.05, weight: 0.5 },
      building: { neutral: 0.1, weight: 1 },
      commonGood: { neutral: 0.5, weight: 1 },
      resting: { neutral: 0.15, weight: 1 },
      hoarding: { neutral: 0.3, weight: 1 },
      orderSkills: { neutral: 0.25, weight: 1 },
      roaming: { neutral: 0.2, weight: 1 },
      variety: { neutral: 0.5, weight: 0.5 },
    },
    switchMargin: 0.15,
    tolerance: 0.6,
    strainSpan: 0.6,
    extremeFrom: 0.85,
    outdatedStrain: 0.5,
    strainRecoveryWeight: 1,
    elevatedFrom: 0.2,
    highFrom: 0.6,
    gentleStabilityCost: 10,
    ruler: { generationYears: 20, outputMin: 0.85, outputMax: 1.1 },
    snap: {
      baseChance: 0.01,
      growth: 0.2,
      maxChance: 0.5,
      resetShare: 0.7,
    },
    severity: {
      hungerWeight: 1,
      pressureWeight: 1,
      instabilityWeight: 1,
      weaponsWeight: 1,
      timingWeight: 0.5,
      fullAt: 2.5,
      institutionsCalm: 0.3,
      turnoutCalm: 0.15,
      luckShare: 0.3,
      thinStoreWeight: 0.5,
      pressureYearsFull: 20,
      weaponsFull: 0.2,
      institutionsFull: 0.15,
      recentCataclysmYears: 10,
      newEraYears: 10,
      unrestFrom: 0.45,
      civilWarFrom: 0.6,
      collapseFrom: 0.8,
    },
    outcomes: {
      peaceful: { tollMin: 0, tollMax: 0, stabilityCost: 15, outputMultiplier: 1, effectYears: 1 },
      unrest: {
        tollMin: 0.05,
        tollMax: 0.1,
        stabilityCost: 25,
        outputMultiplier: 0.9,
        effectYears: 2,
      },
      civil_war: {
        tollMin: 0.15,
        tollMax: 0.3,
        stabilityCost: 40,
        outputMultiplier: 0.75,
        effectYears: 4,
      },
      collapse: {
        tollMin: 0.4,
        tollMax: 0.7,
        stabilityCost: 60,
        outputMultiplier: 0.5,
        effectYears: 8,
      },
    },
  },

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
    // Learning and building are a year's hard labour too, and use as much.
    learnFoodCost: 0.5, // placeholder
    buildFoodCost: 0.5, // placeholder
    // Tuned with the balance simulator: knowledge keeps pace with the eras' minimum years.
    exploreDiscoveryChance: 0.035,
    foodPerPerson: 1, // placeholder
    knowledgePerDiscovery: 1, // placeholder
    reserveCapYears: 5, // placeholder
    // Food in store beyond this many years' eating rots, this share of it a year.
    spoilFromYears: 2,
    spoilShare: 0.3,
  },
} as const satisfies Ruleset;
