import { TERRAIN_TYPES } from "../regions/terrain-types";
import { PROJECT_TYPES } from "../projects/schema";
import { z } from "zod";

/**
 * The shape of a ruleset: every tunable number the first phase of the game needs.
 *
 * Units are part of the contract. A chance or a share is a fraction from 0 to 1,
 * never a percentage. Durations are whole days or whole years. A modifier
 * multiplies a risk. docs/ruleset.md describes every parameter.
 *
 * Later parts add their own parameters here when they need them, and existing
 * worlds pick them up through a new ruleset version.
 */

/** A probability or a share of a whole: 0 to 1. */
const fraction = z.number().min(0).max(1);
const positive = z.number().positive();
const notNegative = z.number().min(0);
const wholePositive = z.number().int().positive();
/** One attrition trigger's yearly chance of firing: base + growth x imbalance, at most max. */
const triggerChance = z
  .strictObject({ baseChance: fraction, growth: z.number().min(0), maxChance: fraction })
  .refine((value) => value.baseChance <= value.maxChance, {
    path: ["maxChance"],
    message: "must be at least baseChance",
  });

const ACTION_TYPES = ["work", "explore", "build", "rest", "learn", "migrate"] as const;

/** A death toll range, as shares of the living population. */
/** What every cataclysm tier has: how many it takes, and how long output suffers afterwards. */
const tierEffects = {
  tollMin: fraction,
  tollMax: fraction,
  /** Years after the cataclysm in which output is reduced: fewest and most. */
  effectYearsMin: wholePositive,
  effectYearsMax: wholePositive,
  /** What food output is multiplied by in those years. 1 means no effect. */
  outputMultiplier: fraction,
};

const tollInOrder = (tier: { tollMin: number; tollMax: number }) => tier.tollMin <= tier.tollMax;
const tollMessage = { path: ["tollMax"], message: "must be at least tollMin" };
const effectInOrder = (tier: { effectYearsMin: number; effectYearsMax: number }) =>
  tier.effectYearsMin <= tier.effectYearsMax;
const effectMessage = { path: ["effectYearsMax"], message: "must be at least effectYearsMin" };

const tollRange = z
  .strictObject(tierEffects)
  .refine(tollInOrder, tollMessage)
  .refine(effectInOrder, effectMessage);

const cataclysmTier = z
  .strictObject({ share: fraction, ...tierEffects })
  .refine(tollInOrder, tollMessage)
  .refine(effectInOrder, effectMessage);

/** The readings the political scales are worked out from. */
/** The eight cataclysms. Their names, tiers and protecting skills are in year/cataclysm-events.ts. */
export const CATACLYSM_EVENT_IDS = [
  "megadrought",
  "great_flood",
  "earthquake",
  "volcanic_winter",
  "ice_age",
  "meteor_impact",
  "plague",
  "solar_storm",
] as const;

/** What can be tuned about one kind of cataclysm. */
const terrainType = z.strictObject({
  /** How likely a newly found region, or a homeland, is to be this terrain. */
  weight: notNegative,
  /** What food from Work is multiplied by here. */
  foodYield: positive,
  /** What a trader's and a herder's food is multiplied by here, on top of the yield. */
  tradeBonus: positive,
  herdingBonus: positive,
  /** How many people it holds, as a share of what the homeland holds. */
  room: positive,
  /** How readily each kind of cataclysm strikes here. 0: never. An event not named: 1. */
  hazards: z.partialRecord(z.enum(CATACLYSM_EVENT_IDS), notNegative),
});

const projectType = z.strictObject({
  /** The first era, by number, in which it can be built. */
  eraAvailable: wholePositive,
  /** Years of one person's labour it takes, for each person alive when it opens. */
  labourPerPerson: positive,
  /** Its own smallest share of builders, when it differs from the general one. */
  minBuilderShare: fraction.optional(),
});

const cataclysmEvent = z.strictObject({
  /** How likely it is to be the one that strikes, against the others possible in the era. */
  weight: notNegative,
  /** The first era it can strike in. */
  eraFrom: wholePositive,
  /** Multiplies the tier's toll: how hard it falls on people. */
  tollFactor: notNegative,
  /** How much of the tier's loss of output it brings: 1 all of it, 0 none. */
  foodFactor: fraction,
  /** Multiplies how many years the loss of output lasts. */
  yearsFactor: positive,
  /** The share of food in store destroyed at once. */
  reserveLoss: fraction,
  /** What the population cap is multiplied by while it lasts. 1: unchanged. */
  capMultiplier: z.number().positive().max(1),
  /** How much crowding adds to the toll: 0 not at all. */
  densityWeight: notNegative,
  /** How much the share of traders adds to the toll: 0 not at all. */
  tradeWeight: notNegative,
});

export const WINDFALL_TYPES = [
  "bumper_harvest",
  "mild_decade",
  "great_discovery",
  "baby_boom",
  "rich_find",
  "golden_age",
] as const;

export const POLITICAL_SIGNALS = [
  "goldTopShare",
  "skillGap",
  "learning",
  "building",
  "commonGood",
  "resting",
  "hoarding",
  "orderSkills",
  "roaming",
  "variety",
] as const;
export type PoliticalSignalId = (typeof POLITICAL_SIGNALS)[number];

const politicalSignal = z.strictObject({
  neutral: fraction.refine((value) => value > 0 && value < 1, "must be between 0 and 1"),
  weight: notNegative,
});

/** How one way a structure can break plays out. */
const snapOutcome = z
  .strictObject({
    tollMin: fraction,
    tollMax: fraction,
    /** Stability lost at once. */
    stabilityCost: notNegative,
    /** What food output is multiplied by afterwards, and for how many years. */
    outputMultiplier: fraction,
    effectYears: wholePositive,
  })
  .refine(tollInOrder, tollMessage);

export const rulesetSchema = z.strictObject({
  turn: z.strictObject({
    /** Played for a character whose player submits nothing before the deadline. */
    defaultAction: z.enum(ACTION_TYPES),
  }),

  risk: z.strictObject({
    /** A character's risk is multiplied by this for each consecutive missed turn. */
    missedTurnMultiplier: positive,
    /** Chance of fatal sickness on the first missed turn, before the multiplier. */
    sicknessBaseChance: fraction,
    /** No single chance of death ever rises above this, so death is never certain. */
    probabilityCap: fraction,
    /** No chance of death in a die-off falls below this, so nobody is safe by rule. */
    probabilityFloor: fraction,
    /** Multiplies personal risk for a character who rested. 1 means no effect. */
    restRiskModifier: fraction,
    /** Multiplies personal risk for a character who explored. 1 means no effect. */
    exploreRiskModifier: z.number().min(1),
  }),

  cataclysm: z
    .strictObject({
      /** Chance per day that a cataclysm strikes. */
      dailyChance: fraction,
      /**
       * Years after a cataclysm during which no other can strike. One in year Y
       * rules out Y+1 to Y+29 when this is 30; year Y+30 is open again.
       */
      lockoutDays: wholePositive,
      /**
       * The weight of luck in who a cataclysm takes. Each cataclysm draws how
       * indiscriminate it is, from fully personal to fully even, averaging this
       * share. 0 always weighs personal risk in full.
       */
      indiscriminateShare: fraction,
      tiers: z.strictObject({
        minor: cataclysmTier,
        major: cataclysmTier,
        // Extinction-level takes whatever share minor and major leave over.
        extinction: tollRange,
      }),
      /** How much a prepared civilization softens a cataclysm. */
      mitigation: z.strictObject({
        /**
         * The share of the damage removed for each share of the living who hold
         * one of the event's protecting skills: 1 means a tenth holding it
         * removes a tenth.
         */
        perShare: notNegative,
        /** How much more an upgraded holder counts, for each upgrade. */
        perUpgrade: notNegative,
        /** The most that can ever be removed. Below 1: nobody is immune. */
        cap: z.number().min(0).max(1),
      }),
      /** How much of a meteor's toll is removed when it was seen coming. */
      warnedTollReduction: fraction,
      /**
       * Before the era a solar storm can do harm, the yearly chance of strange
       * lights in the sky: a line in the chronicle, and nothing else.
       */
      strangeLightsChance: fraction,
      /** Each event's own numbers. */
      events: z.strictObject(
        Object.fromEntries(CATACLYSM_EVENT_IDS.map((id) => [id, cataclysmEvent])) as Record<
          (typeof CATACLYSM_EVENT_IDS)[number],
          typeof cataclysmEvent
        >,
      ),
    })
    .refine((value) => value.tiers.minor.share + value.tiers.major.share <= 1, {
      path: ["tiers", "major", "share"],
      message: "minor and major shares together must not exceed 1",
    }),

  windfall: z.strictObject({
    /** Chance per day of a windfall. */
    dailyChance: fraction,
    /** How likely each is to be the one that comes. The golden age is the rarest. */
    weights: z.strictObject(
      Object.fromEntries(WINDFALL_TYPES.map((type) => [type, notNegative])) as Record<
        (typeof WINDFALL_TYPES)[number],
        typeof notNegative
      >,
    ),
    /** All food grown is multiplied by this, for this many years. */
    bumperHarvest: z.strictObject({ foodMultiplier: z.number().min(1), years: wholePositive }),
    /** An attrition die-off's toll is multiplied by this, for this many years. */
    mildDecade: z.strictObject({ attritionMultiplier: fraction, years: wholePositive }),
    /** Knowledge jumps once, by this share of the next era's target. */
    greatDiscovery: z.strictObject({ targetShare: fraction }),
    /** Births each year are multiplied by this, for this many years. */
    babyBoom: z.strictObject({ birthMultiplier: z.number().min(1), years: wholePositive }),
    /** Every living character is paid this much gold, once. */
    richFind: z.strictObject({ gold: z.number().int().min(0) }),
    /**
     * Knowledge from discoveries is multiplied, and everyone who neither rested
     * nor learned is paid extra gold each year, for this many years.
     */
    goldenAge: z.strictObject({
      knowledgeMultiplier: z.number().min(1),
      workGold: z.number().int().min(0),
      years: wholePositive,
    }),
  }),

  chronicle: z.strictObject({
    /** An event that takes more than this share of the living leaves a monument. */
    monumentThreshold: fraction,
  }),

  /**
   * What a right guess is worth to someone waiting to be born, as a share of the
   * line. A share is turned into places against the line as it stands, so it is
   * worth as much in a line of thirty thousand as in a line of thirty.
   */
  foresight: z.strictObject({
    /** For a right guess about the year being lived. */
    perYearPrediction: fraction,
    /** For a right guess about the years ahead. */
    perTenYearPrediction: fraction,
    /** The most of the line one wait can gain. */
    capPerLife: fraction,
    /** How many years a guess about the years ahead covers, counting the year it is made. */
    eraWindowYears: wholePositive,
  }),

  hall: z.strictObject({
    /** The thousand-year record: reach this year with at least this many planets alive. */
    thousandYear: z.strictObject({ year: wholePositive, planetsAlive: wholePositive }),
  }),

  /** The land: what each kind of region yields and what strikes it. See docs/regions.md. */
  terrain: z.strictObject(
    Object.fromEntries(TERRAIN_TYPES.map((type) => [type, terrainType])) as Record<
      (typeof TERRAIN_TYPES)[number],
      typeof terrainType
    >,
  ),

  regions: z.strictObject({
    /** The most regions a world on Earth can have, the homeland included. */
    max: wholePositive,
    /** The most new regions that open in one year. Other land found that year adds knowledge instead. */
    maxOpenedPerYear: wholePositive,
    /** The share of the living who must hold Trade before regions share one food store. */
    tradeUnlockShare: fraction,
    /** How many neighbours of the struck region a major cataclysm also strikes, at most. */
    majorSpread: z.number().int().min(0),
    /** How far back, in years, a region's recent disasters are shown. */
    disasterMemoryYears: wholePositive,
  }),

  /**
   * Shared projects: what each takes to build and what it gives. See
   * docs/projects.md.
   */
  projectDefinitions: z.strictObject({
    /** Labour one gold buys when it is donated. */
    goldToLabour: positive,
    /** The smallest share of the living who must be builders to keep finished projects up. */
    minBuilderShare: fraction,
    /** Strength a finished project loses in a year without enough builders, and regains in a year with. */
    decayStep: fraction,
    recoveryStep: fraction,
    /** The chance a project in a struck region is destroyed, by the size of the cataclysm. */
    destroyChance: z.strictObject({ minor: fraction, major: fraction }),
    /** Each Colony ship needs this many times the labour of the last. */
    colonyShipMultiplier: z.number().min(1),
    /** Projects are sized for at least this many people. */
    labourFloor: wholePositive,
    types: z.strictObject(
      Object.fromEntries(PROJECT_TYPES.map((type) => [type, projectType])) as Record<
        (typeof PROJECT_TYPES)[number],
        typeof projectType
      >,
    ),
    benefits: z.strictObject({
      /** Granary: the food store's cap, and the toll of famine and of drought, are multiplied by these. */
      granaryReserveCap: z.number().min(1),
      granaryFamineToll: fraction,
      granaryDroughtToll: fraction,
      /** What a flood's loss of stored food is multiplied by in a region with a Granary. */
      granaryFloodLoss: fraction,
      /** Walls: points of stability added each year, and what the toll of unrest is multiplied by. */
      wallsStability: notNegative,
      wallsConflictToll: fraction,
      /** Aqueduct: what its region can hold is multiplied by this. */
      aqueductDensity: z.number().min(1),
      /** Library: the share of knowledge kept through a fall. */
      libraryKeep: fraction,
      /** Hospital: what a plague's toll is multiplied by. */
      hospitalPlagueToll: fraction,
      /** University: what knowledge gained is multiplied by. */
      universityKnowledge: z.number().min(1),
      /** Seed vault: what the years of lost food after an extinction-level event are multiplied by. */
      seedVaultRecovery: fraction,
      /** Planetary defence: what a meteor's toll is multiplied by, and how many years ahead it is seen. */
      defenceMeteorToll: fraction,
      defenceWarningMin: wholePositive,
      defenceWarningMax: wholePositive,
      /** Ark: off until there are colonies to carry on from. */
      arkEnabled: z.boolean(),
    }),
  }),

  situation: z.strictObject({
    /** How often each kind of year comes, against the others. Equal: a third each. */
    weights: z.strictObject({ quiet: notNegative, condition: notNegative, dilemma: notNegative }),
    /** How many of the last cards of a kind sit out the next draw of that kind. */
    noRepeatWindow: z.number().int().min(0),
  }),

  dilemma: z.strictObject({
    /** How long a dilemma's lasting effects last when its card does not say. */
    effectYears: wholePositive,
  }),

  attrition: z
    .strictObject({
      /** The expected toll is multiplied by a luck roll between these two values. */
      luckMin: positive,
      luckMax: positive,
      /** Most of the population that stacked triggers can remove in one year. */
      stackingCap: fraction,
      /** Expected toll of an era transition. */
      transitionTollMin: fraction,
      transitionTollMax: fraction,
      /** Expected toll of any other attrition trigger. */
      otherTollMin: fraction,
      otherTollMax: fraction,
      /**
       * An era transition's toll in the space eras. Eras up to earlyErasUntil use
       * transitionToll*, eras from spaceErasFrom use these, and the eras between
       * move evenly from one to the other.
       */
      spaceTransitionTollMin: fraction,
      spaceTransitionTollMax: fraction,
      earlyErasUntil: wholePositive,
      spaceErasFrom: wholePositive,
      /**
       * How imbalance becomes a toll: at this imbalance a trigger's expected toll
       * is halfway through its range. More imbalance always means more toll, and
       * the range's top is never quite reached.
       */
      severityMidpoint: positive,
      /**
       * Each trigger's yearly chance of firing while its condition holds:
       * base + growth x imbalance, never above max. Nothing fires on a date.
       */
      triggers: z.strictObject({
        era_transition: triggerChance,
        skill_out_of_band: triggerChance,
        food_shortage_or_surplus: triggerChance,
        density: triggerChance,
        low_stability: triggerChance,
      }),
      /** Food in store below this many years of eating is a shortage. */
      foodShortageYears: positive,
      /** Food in store above this many years of eating is a surplus that drives a boom. */
      foodSurplusYears: positive,
      /** Stability below this is unrest. */
      stabilityFloor: z.number().min(0),
      /**
       * Hunger kills directly: this share of the missing food's share of the
       * living die of starvation. 0.33 means a 30 percent shortfall starves a tenth.
       */
      starvationShare: z.number().min(0),
      /**
       * How much lean stores count toward famine risk when nobody went hungry:
       * an empty store with enough food grown is this much imbalance.
       */
      leanStoreWeight: fraction,
      /** Famine imbalance per share of food missing: 3 makes a 30 percent shortfall 0.9. */
      famineWeight: z.number().min(0),
      /** Most of the living that starvation can take in one year. */
      starvationCap: fraction,
      /** A region holding more than this share of what its land can hold is crowded. */
      densityLimit: positive,
      /** Imbalance from which the dashboard calls a risk raised, then high, then severe. */
      elevatedFrom: positive,
      highFrom: positive,
      severeFrom: positive,
    })
    .refine((value) => value.luckMin <= value.luckMax, {
      path: ["luckMax"],
      message: "must be at least luckMin",
    })
    .refine((value) => value.transitionTollMin <= value.transitionTollMax, {
      path: ["transitionTollMax"],
      message: "must be at least transitionTollMin",
    })
    .refine((value) => value.otherTollMin <= value.otherTollMax, {
      path: ["otherTollMax"],
      message: "must be at least otherTollMin",
    })
    .refine((value) => value.spaceTransitionTollMin <= value.spaceTransitionTollMax, {
      path: ["spaceTransitionTollMax"],
      message: "must be at least spaceTransitionTollMin",
    })
    .refine((value) => value.earlyErasUntil < value.spaceErasFrom, {
      path: ["spaceErasFrom"],
      message: "must be after earlyErasUntil",
    })
    .refine((value) => value.foodShortageYears < value.foodSurplusYears, {
      path: ["foodSurplusYears"],
      message: "must be more than foodShortageYears",
    })
    .refine((value) => value.elevatedFrom < value.highFrom, {
      path: ["highFrom"],
      message: "must be more than elevatedFrom",
    }),

  births: z.strictObject({
    /** Births per year as a share of the living population. */
    yearlyRate: fraction,
    /** Years after birth before a character may learn a skill. */
    childhoodYears: wholePositive,
    /**
     * Births in a year when the living population is too small for the yearly
     * rate to give even one, so a nearly extinct world still recovers, slowly.
     */
    minBirths: z.number().int().min(0),
    /**
     * How many are born at once into a world with nobody living, so a new world
     * starts with a band and not a single person. 0 means use minBirths.
     */
    foundingBand: z.number().int().min(0),
    /**
     * While fewer than this many are living, nobody waits: a new player or one
     * whose character died is born the moment they ask, and each year's births
     * take everyone left in the queue, up to this number. A small world fills
     * at once; above it, births follow the yearly rate. 0 switches it off.
     */
    openBelow: z.number().int().min(0),
    /**
     * Share of the queue born each year on top of the yearly rate, so a long
     * line clears faster than one that is short.
     */
    queueShare: fraction,
    /**
     * Most births in a year, as a share of the living: the world grows at most
     * this much in a day, so newcomers never swamp it. The yearly rate is
     * always allowed in full.
     */
    maxGrowthRate: fraction,
    /**
     * Births in a year with a food shortfall, as a share of what would otherwise
     * be born. 0: nobody is born into a famine. A world with nobody living, and a
     * young world below openBelow, are not held back.
     */
    shortfallBirthShare: fraction,
    /** Births while stability is below attrition.stabilityFloor, as a share of normal. */
    unrestBirthShare: fraction,
    /** In the first years of a new era, births and the growth ceiling are multiplied by this. */
    newAgeMultiplier: z.number().min(1),
    /** How many years a new age's baby boom lasts. 0 switches it off. */
    newAgeYears: z.number().int().min(0),
    /**
     * Most births in any one year, however large the world and its queue: one
     * midnight never has to create more characters than this.
     */
    maxBirthsPerYear: wholePositive,
    /**
     * Most characters that may be alive at once, by era number. An era with no
     * entry uses the nearest earlier one. The cap never falls when people die.
     */
    populationCapByEra: z
      .record(z.string().regex(/^[1-9][0-9]*$/, "must be an era number"), wholePositive)
      .refine((caps) => "1" in caps, { message: "must include era 1" }),
  }),

  world: z.strictObject({
    /** Terrain of the region a new world starts with. */
    homelandTerrain: z.string().min(1),
    /** How many characters the homeland can hold. */
    homelandCapacity: wholePositive,
  }),

  gold: z.strictObject({
    /** Gold paid to each eligible character still alive when a year ends. */
    survivorPay: z.number().int().min(0),
    /** The first era in which surviving a year pays gold. Nobody earns gold before it. */
    paidFromEra: wholePositive,
    /** Gold for a discovery made by exploring. */
    discoveryPay: z.number().int().min(0),
    /** Gold for completing a personal goal. */
    goalPay: z.number().int().min(0),
    /** Extra gold for Work in a year that grew less food than it needed. */
    deficitWorkPay: z.number().int().min(0),
    /** Extra gold for answering a dilemma for the common good, when that side carries. */
    commonGoodPay: z.number().int().min(0),
  }),

  skills: z.strictObject({
    /** How many times a skill can be upgraded after it is learned. */
    maxUpgradeLevel: z.number().int().min(0),
    /** The share of its output a skill loses once the world is in a later era than its own. */
    oldEraOutputPenalty: fraction.refine((value) => value < 1, "must be below 1"),
  }),

  explore: z.strictObject({
    /** The share of discoveries that find somewhere new, not something learned. */
    regionShare: fraction,
    /** What the Clear skies condition multiplies the chance of a discovery by. */
    clearSkiesMultiplier: positive,
  }),

  adoption: z.strictObject({
    /** Added risk per share of the living a skill is short of its safe band. */
    belowWeight: notNegative,
    /** Added risk per share of the living a skill is over its safe band. */
    aboveWeight: notNegative,
    /** The most risk all skills outside their bands can add together. */
    cap: notNegative,
  }),

  /** Political structures: how the three scales move, and when a structure breaks. */
  politics: z.strictObject({
    /** The first era in which strain builds and a structure can break. */
    snapsFromEra: wholePositive,
    /** Fewest living for the scales to move at all. */
    minPeople: wholePositive,
    /** The share of the way a scale moves toward what players did, each year. */
    inertia: fraction,
    /** How strongly the structure's own position pulls, against the signals' weights. */
    centreWeight: notNegative,
    /** How far a structure's own rewards push a scale each year. */
    driftPerYear: notNegative,
    /** Drift is multiplied by 1 + this x the share who did not turn up. */
    turnoutDriftWeight: notNegative,
    /** The most a population-driven drift is multiplied by. */
    sizeDriftMax: notNegative,
    /** The population a tribal council holds together comfortably. */
    comfortSize: wholePositive,
    /** The least of its recovery a size-strained structure keeps. */
    sizeRecoveryFloor: fraction,
    /** The share of the living counted as "the few" when measuring who holds the gold. */
    topShareOf: fraction.refine((value) => value > 0, "must be above 0"),
    /** Gold held at or above this counts as hoarded. */
    hoardGold: positive,
    /** Each signal: the value that pushes neither way, and how much it counts. */
    signals: z.strictObject({
      goldTopShare: politicalSignal,
      skillGap: politicalSignal,
      learning: politicalSignal,
      building: politicalSignal,
      commonGood: politicalSignal,
      resting: politicalSignal,
      hoarding: politicalSignal,
      orderSkills: politicalSignal,
      roaming: politicalSignal,
      variety: politicalSignal,
    }),
    /** How much nearer a neighbouring structure must be before the society drifts into it. */
    switchMargin: notNegative,
    /** How far a scale may sit from the structure's own position before strain begins. */
    tolerance: positive,
    /** How much further takes strain from nothing to full. */
    strainSpan: positive,
    /** A scale this close to either end strains any structure. */
    extremeFrom: fraction.refine((value) => value < 1, "must be below 1"),
    /** The least strain on a structure the age has left behind. */
    outdatedStrain: fraction,
    /** The share of stability's recovery that full strain removes. */
    strainRecoveryWeight: fraction,
    /** Strain at or above this is shown as elevated, and as high. */
    elevatedFrom: fraction,
    highFrom: fraction,
    /** Stability lost when one structure drifts gently into another. */
    gentleStabilityCost: notNegative,
    ruler: z
      .strictObject({
        /** Years one ruler lasts. */
        generationYears: wholePositive,
        /** What the worst and best rulers multiply output by. */
        outputMin: positive,
        outputMax: positive,
      })
      .refine((value) => value.outputMin <= value.outputMax, {
        path: ["outputMax"],
        message: "must be at least outputMin",
      }),
    /** A strained structure's yearly chance of breaking: base + growth x strain, at most max. */
    snap: z.strictObject({
      baseChance: fraction,
      growth: notNegative,
      maxChance: fraction,
      /** How far the scales move to the new structure's position after a break. */
      resetShare: fraction,
    }),
    /** What decides how a break ends. Never which structure is breaking. */
    severity: z
      .strictObject({
        hungerWeight: notNegative,
        pressureWeight: notNegative,
        instabilityWeight: notNegative,
        weaponsWeight: notNegative,
        timingWeight: notNegative,
        /** The weighted total that counts as the worst a break can be. */
        fullAt: positive,
        /** The share of severity that strong institutions, and full turnout, each remove. */
        institutionsCalm: fraction,
        turnoutCalm: fraction,
        /** How much of the outcome is luck. */
        luckShare: fraction,
        /** How much a store of under a year's food counts as hunger when none is missing. */
        thinStoreWeight: fraction,
        /** Years under strain that count as full pressure. */
        pressureYearsFull: wholePositive,
        /** Share of the living holding weapon skills that counts as fully armed. */
        weaponsFull: fraction.refine((value) => value > 0, "must be above 0"),
        /** Share holding institution skills that counts as strong institutions. */
        institutionsFull: fraction.refine((value) => value > 0, "must be above 0"),
        /** A break this soon after a cataclysm, or into a new era, is worse. */
        recentCataclysmYears: wholePositive,
        newEraYears: wholePositive,
        /** Severity at or above each line gives that outcome. */
        unrestFrom: fraction,
        civilWarFrom: fraction,
        collapseFrom: fraction,
      })
      .refine(
        (value) =>
          value.unrestFrom <= value.civilWarFrom && value.civilWarFrom <= value.collapseFrom,
        { path: ["collapseFrom"], message: "the outcome lines must be in order" },
      ),
    outcomes: z.strictObject({
      peaceful: snapOutcome,
      unrest: snapOutcome,
      civil_war: snapOutcome,
      collapse: snapOutcome,
    }),
  }),

  /** Eras: how a transition into a new era runs, and how a civilization falls back. */
  eras: z.strictObject({
    transition: z
      .strictObject({
        /** The first year of an era in which its die-off can come. The year the era begins is 1. */
        firstYear: wholePositive,
        /** The chance in that first year, and what each further year adds. */
        baseChance: fraction,
        growthPerYear: fraction.refine((value) => value > 0, "must be above 0"),
        /** From this year of the era the die-off is certain. */
        certainFromYear: wholePositive,
        /** What food output is multiplied by while the transition lasts. */
        outputMultiplier: positive,
        /** Gateway holders who took the skill within this many years count as synchronised. */
        syncWindowYears: wholePositive,
        /** How much synchrony, and the era's own imbalance, each count toward the size. */
        syncWeight: notNegative,
        ruleWeight: notNegative,
      })
      .refine((value) => value.firstYear < value.certainFromYear, {
        path: ["certainFromYear"],
        message: "must be after firstYear",
      }),
    regression: z.strictObject({
      /** Years in a row below the upkeep floor before the civilization falls back an era. */
      yearsBelowFloor: wholePositive,
      /** The share of knowledge lost in a fall, without a Library. */
      knowledgeLoss: fraction,
      /** The fewest years before regaining an era the world has held before. */
      reclimbMinYears: wholePositive,
    }),
    /** Where the transition's risk is called elevated, high and severe. */
    risk: z
      .strictObject({ elevatedFrom: fraction, highFrom: fraction, severeFrom: fraction })
      .refine(
        (value) => value.elevatedFrom <= value.highFrom && value.highFrom <= value.severeFrom,
        {
          path: ["severeFrom"],
          message: "the levels must be in order",
        },
      ),
  }),

  /** When a civilization has lost too many to go on, and ends. */
  collapse: z.strictObject({
    /** The first era with a collapse line. Earlier eras have none. */
    fromEra: wholePositive,
    /** The line in that era, as a share of the most alive in recent years. */
    baseShare: fraction,
    /** Added to the share for each era after. */
    sharePerEra: fraction,
    /** How many recent years the peak is taken over. */
    windowYears: wholePositive,
    /** A civilization whose recent peak is below this cannot collapse this way. */
    minPeak: notNegative,
  }),

  /** What each era's transition puts at risk: the thresholds of each era's rule. */
  transitionRules: z.strictObject({
    stoneAge: z.strictObject({
      /** A band this small, at the ordinary world size, has no buffer of its own. */
      smallBand: wholePositive,
      /** A store of this many years' food is a buffer. */
      bufferYears: positive,
      /** The factor a small band with no buffer in a lean year exceeds. */
      threshold: fraction,
    }),
    agricultural: z.strictObject({
      /** The least share still herding or hunting. */
      hunterFloor: fraction,
      /** What a failed harvest multiplies the toll by when nearly everyone farms. */
      failedHarvestMultiplier: positive,
    }),
    bronzeAge: z.strictObject({ producerFloor: fraction }),
    ironAge: z.strictObject({ warfareFull: fraction }),
    classical: z.strictObject({ adminBase: fraction, adminPerFullness: fraction }),
    medieval: z.strictObject({ medicineFloor: fraction, densityHigh: positive }),
    renaissance: z.strictObject({
      navigatorsLimit: fraction,
      bubbleWeight: notNegative,
      diseaseWeight: notNegative,
    }),
    industrial: z.strictObject({
      industryLimit: fraction,
      publicHealthFloor: fraction,
      densityHigh: positive,
    }),
    modern: z.strictObject({
      warfareFull: fraction,
      nuclearFull: fraction,
      /** Total war is the largest die-off people bring on themselves. */
      tollMultiplier: positive,
    }),
    information: z.strictObject({ allRegions: z.boolean() }),
    present: z.strictObject({
      industryFromEra: wholePositive,
      climateFull: positive,
      renewableOffset: notNegative,
    }),
    nearFuture: z.strictObject({ producerFloor: fraction, foodSkillLossFrom: fraction }),
    interplanetary: z.strictObject({ offWorldFull: fraction, ecosystemsFloor: fraction }),
    solar: z.strictObject({ settlementsSafe: wholePositive }),
    interstellar: z.strictObject({ governanceFloor: fraction, shipsFull: wholePositive }),
  }),

  /** Computer-run lineages that fill out a world while few people are playing. */
  bots: z.strictObject({
    /** False: none are created, and any that exist are removed at the next year. */
    enabled: z.boolean(),
    /** How many are added for each human lineage. */
    perHuman: notNegative,
    /** The smallest a world with at least one human is filled out to, humans included. */
    minTotal: wholePositive,
    /** Humans and computer-run lineages together never exceed this. Past it, each new human replaces one. */
    maxTotal: wholePositive,
    /** The most that may be added in one year, as a share of every lineage already in the game. */
    yearlyGrowth: notNegative,
    /** Added in a year regardless, while more are wanted. */
    minPerYear: wholePositive,
  }),

  /** Titles a lineage earns from its record. Each is awarded once, the first time it is met. */
  titles: z.array(
    z.strictObject({
      title: z.string().min(1),
      field: z.enum([
        "lives",
        "longestLife",
        "erasWitnessed",
        "dieOffsSurvived",
        "goalsCompleted",
        "discoveries",
        "projectsContributed",
      ]),
      threshold: wholePositive,
    }),
  ),

  survival: z.strictObject({
    /** Protection from a character's resilience at its highest. */
    resilienceWeight: fraction,
    /** Protection from a skill at its highest level. */
    levelWeight: fraction,
    /** Protection from holding a skill that is relevant to the cause. */
    relevanceBonus: fraction,
    /** The weight of luck in who attrition takes. See cataclysm.indiscriminateShare. */
    attritionLuckWeight: fraction,
  }),

  stability: z.strictObject({
    /** The highest stability can be, and where a new world starts. */
    max: z.number().positive(),
    /** Points regained in a year with enough food. */
    recoveryPerYear: z.number().min(0),
    /** Points lost in a year when none of the food needed was there. A part shortfall loses a part. */
    shortfallPenalty: z.number().min(0),
    /**
     * Points lost in a year when every living player missed their turn. The
     * share above missedTurnTolerance counts, scaled so all missing loses all of it.
     */
    missedTurnPenalty: z.number().min(0),
    /** Share of players who may miss a turn in a year without stability suffering. */
    missedTurnTolerance: fraction.refine((value) => value < 1, "must be below 1"),
    /** Points lost per unit of crowding: 1 is a region holding twice what its land can. */
    crowdingPenalty: z.number().min(0),
    /**
     * Points lost per unit of surplus: 1 is food in store of twice
     * attrition.foodSurplusYears. Hoarding breeds quarrels.
     */
    surplusPenalty: z.number().min(0),
  }),

  lineage: z.strictObject({
    /**
     * Names no lineage may take. A name is refused when the whole name, or any
     * one word of it, matches an entry. Case does not matter.
     */
    blockedNames: z.array(z.string().min(1)),
  }),

  stoneAge: z.strictObject({
    /** Food one character produces in a year of Work. */
    workFood: notNegative,
    /** Food one character produces in a year of Rest. */
    restFood: notNegative,
    /** Food one character uses up in a year of Explore, on top of what they eat. */
    exploreFoodCost: notNegative,
    /** Extra food one year of Learn uses up. */
    learnFoodCost: notNegative,
    /** Extra food one year of Build uses up. */
    buildFoodCost: notNegative,
    /** Chance that one year of Explore makes a discovery. */
    exploreDiscoveryChance: fraction,
    /** Food one character eats in a year. */
    foodPerPerson: positive,
    /** Knowledge gained from one discovery. */
    knowledgePerDiscovery: notNegative,
    /** Most food a region can keep, in years of what its people eat. More than this spoils. */
    reserveCapYears: positive,
    /** Food in store beyond this many years of eating starts to rot. */
    spoilFromYears: notNegative,
    /** The share of that excess lost each year. */
    spoilShare: fraction,
  }),
});

export type Ruleset = z.infer<typeof rulesetSchema>;

/** One reason a candidate ruleset was rejected: the field and what is wrong with it. */
export interface RulesetIssue {
  /** Dotted path to the field, for example `cataclysm.dailyChance`. */
  field: string;
  message: string;
}

export class RulesetValidationError extends Error {
  readonly issues: RulesetIssue[];

  constructor(issues: RulesetIssue[]) {
    super(
      `Invalid ruleset:\n${issues.map((issue) => `  - ${issue.field}: ${issue.message}`).join("\n")}`,
    );
    this.name = "RulesetValidationError";
    this.issues = issues;
  }
}

/** Validates a candidate ruleset. Throws RulesetValidationError naming every bad field. */
export function parseRuleset(candidate: unknown): Ruleset {
  const result = rulesetSchema.safeParse(candidate);
  if (result.success) return result.data;

  const issues: RulesetIssue[] = [];
  for (const issue of result.error.issues) {
    const path = issue.path.map(String);
    if (issue.code === "unrecognized_keys") {
      // Name each unknown key, so a typo points at itself.
      for (const key of issue.keys) {
        issues.push({ field: [...path, key].join("."), message: "is not a ruleset parameter" });
      }
    } else {
      issues.push({ field: path.join(".") || "(ruleset)", message: issue.message });
    }
  }
  throw new RulesetValidationError(issues);
}

/**
 * Reads a ruleset that was stored by this release or a newer one.
 *
 * During a deploy the database is updated first, so for a minute or two the old
 * release reads a ruleset the new one has just published. Values it has never
 * heard of belong to rules it does not have, so it leaves them out and carries
 * on. Everything else is as strict as parseRuleset: a value this release needs
 * that is missing or wrong is still refused.
 *
 * Only for reading what is stored. Publishing uses parseRuleset, where an
 * unknown name is a typo and must be refused.
 */
export function parseStoredRuleset(candidate: unknown): Ruleset {
  const result = rulesetSchema.safeParse(candidate);
  if (result.success) return result.data;
  const unknown = result.error.issues.filter((issue) => issue.code === "unrecognized_keys");
  if (unknown.length === 0) return parseRuleset(candidate);

  const copy = structuredClone(candidate) as Record<string, unknown>;
  for (const issue of unknown) {
    let holder: unknown = copy;
    for (const step of issue.path) holder = (holder as Record<PropertyKey, unknown>)?.[step];
    if (holder && typeof holder === "object") {
      for (const key of issue.keys) delete (holder as Record<string, unknown>)[key];
    }
  }
  // Whatever is still wrong is wrong for this release too.
  return parseRuleset(copy);
}

/** The chance of each cataclysm tier. Extinction-level takes the remainder. */
export function cataclysmTierShares(ruleset: Ruleset) {
  const { minor, major } = ruleset.cataclysm.tiers;
  return {
    minor: minor.share,
    major: major.share,
    extinction: Math.max(0, 1 - minor.share - major.share),
  };
}
