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
    })
    .refine((value) => value.tiers.minor.share + value.tiers.major.share <= 1, {
      path: ["tiers", "major", "share"],
      message: "minor and major shares together must not exceed 1",
    }),

  windfall: z.strictObject({
    /** Chance per day of a windfall. */
    dailyChance: fraction,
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
      /** Imbalance from which the dashboard calls a risk elevated, then high. */
      elevatedFrom: positive,
      highFrom: positive,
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
    /** Chance that one year of Explore makes a discovery. */
    exploreDiscoveryChance: fraction,
    /** Food one character eats in a year. */
    foodPerPerson: positive,
    /** Knowledge gained from one discovery. */
    knowledgePerDiscovery: notNegative,
    /** Most food a region can keep, in years of what its people eat. More than this spoils. */
    reserveCapYears: positive,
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

/** The chance of each cataclysm tier. Extinction-level takes the remainder. */
export function cataclysmTierShares(ruleset: Ruleset) {
  const { minor, major } = ruleset.cataclysm.tiers;
  return {
    minor: minor.share,
    major: major.share,
    extinction: Math.max(0, 1 - minor.share - major.share),
  };
}
