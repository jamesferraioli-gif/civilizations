import { politicalEffects } from "../politics/structures";
import type { Ruleset } from "../ruleset/schema";
import { indexSkills, startingSkill } from "../skills/effects";
import { populationCap, worldScale } from "../year/births";
import { type YearState, livingCharacters } from "../year/state";
import { eraOf } from "./table";

/**
 * What each era's transition puts at risk.
 *
 * Every era has one rule. It reads how the population is spread across skills
 * and roles, always as shares and never as head counts, and returns a factor
 * from 0 (in balance) to 1 (as lopsided as it gets) with a short label that says
 * what went wrong. The factor feeds the size of the transition die-off; the
 * timing, and the cap on a year's total, are decided elsewhere.
 *
 * Each rule is pure: the shares go in, the factor comes out.
 */

/** Everything the rules may read. Built from the year's state; see transitionInputs. */
export interface TransitionInputs {
  living: number;
  /** Share of the living holding a skill. Those with no skill hold the starting skill. */
  share: (skillId: string) => number;
  /** Share of the living whose skill has this role. */
  roleShare: (role: string) => number;
  /** The top of a skill's safe band in the current era. */
  bandMax: (skillId: string) => number;
  /** How many times larger than an ordinary world this one is. */
  scale: number;
  /** The living as a share of the most the era allows. */
  fullness: number;
  /** Food in store, in years of what the living eat. */
  reserveYears: number;
  /** True when food ran short this year. */
  leanYear: boolean;
  /** The most crowded region: people as a share of what its land holds. */
  density: number;
  /** Stability as a share of its maximum. */
  stability: number;
  /** Industrial output added up since the Industrial era, in shares of the living. */
  accumulatedIndustry: number;
  /** Other worlds. One planet with nobody off it until the Planets phase. */
  planets: { offWorldShare: number; settlements: number; ships: number };
}

export interface TransitionRuleResult {
  /** 0 in balance, 1 as lopsided as it gets. */
  factor: number;
  /** What went wrong, for the public calculation. Says "in balance" when nothing has. */
  label: string;
  /** What the toll is multiplied by, where the era's rule says so. Missing: 1. */
  tollMultiplier?: number;
  /** Lasting consequences the rule sets, by name. */
  flags?: string[];
}

export type TransitionRule = (inputs: TransitionInputs, ruleset: Ruleset) => TransitionRuleResult;

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);
/** How far a share is above a limit, as a share of the room left above it. */
const over = (share: number, limit: number) =>
  limit >= 1 ? 0 : clamp((share - limit) / (1 - limit));
/** How far a share is below a floor, as a share of the floor. */
const under = (share: number, floor: number) => (floor <= 0 ? 0 : clamp((floor - share) / floor));
const mean = (...values: number[]) =>
  values.reduce((total, value) => total + value, 0) / Math.max(values.length, 1);
const PERCENT = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 0 });
const pct = (share: number) => PERCENT.format(share);
const balanced = (what: string): TransitionRuleResult => ({
  factor: 0,
  label: `${what}: in balance`,
});

/** Stone Age. Starvation in lean years: a small band has no buffer. */
export const stoneAgeRule: TransitionRule = (i, ruleset) => {
  const { smallBand, bufferYears } = ruleset.transitionRules.stoneAge;
  const noBuffer = under(i.reserveYears, bufferYears);
  if (noBuffer <= 0) return balanced("Food in store");
  const small = under(i.living, smallBand * i.scale);
  // A buffer of nothing in a lean year is the whole danger; a larger band spreads it.
  const factor = clamp(noBuffer * mean(i.leanYear ? 1 : 0, small, 1));
  return {
    factor,
    label: `A band of ${i.living} with ${pct(i.reserveYears)} of a year's food in store${i.leanYear ? ", in a lean year" : ""}`,
  };
};

/** Agricultural. Famine: nearly everyone farms, nobody hunts, one harvest fails. */
export const agriculturalRule: TransitionRule = (i, ruleset) => {
  const { hunterFloor, failedHarvestMultiplier } = ruleset.transitionRules.agricultural;
  const farming = i.share("farming");
  const others = i.share("herding") + i.share("hunting_gathering");
  const tooManyFarm = over(farming, i.bandMax("farming"));
  const tooFewHunt = under(others, hunterFloor);
  const factor = mean(tooManyFarm, tooFewHunt);
  if (factor <= 0) return balanced("Farming and hunting");
  const lopsided = tooManyFarm > 0 && tooFewHunt > 0;
  return {
    factor,
    label: `Farming at ${pct(farming)}, with ${pct(others)} still herding or hunting${lopsided && i.leanYear ? ", and the harvest failed" : ""}`,
    // With no hunters left, one failed harvest starves the civilization.
    ...(lopsided && i.leanYear ? { tollMultiplier: failedHarvestMultiplier } : {}),
  };
};

/** Bronze Age. Trade dependence: too many trade, too few produce. */
export const bronzeAgeRule: TransitionRule = (i, ruleset) => {
  const trade = i.share("trade");
  const producers = i.roleShare("producer");
  const factor = mean(
    over(trade, i.bandMax("trade")),
    under(producers, ruleset.transitionRules.bronzeAge.producerFloor),
  );
  if (factor <= 0) return balanced("Trade and production");
  return { factor, label: `Trade at ${pct(trade)}, with ${pct(producers)} producing` };
};

/** Iron Age. Internal conflict: cheap weapons and a high share of Warfare. */
export const ironAgeRule: TransitionRule = (i, ruleset) => {
  const warfare = i.share("warfare");
  const band = i.bandMax("warfare");
  const full = Math.max(ruleset.transitionRules.ironAge.warfareFull, band);
  const factor = full > band ? clamp((warfare - band) / (full - band)) : over(warfare, band);
  if (factor <= 0) return balanced("Warfare");
  return { factor, label: `Warfare at ${pct(warfare)}: civil war` };
};

/** Classical. Overextension: a large population needs administration and law to match. */
export const classicalRule: TransitionRule = (i, ruleset) => {
  const { adminBase, adminPerFullness } = ruleset.transitionRules.classical;
  const held = i.share("administration") + i.share("law");
  const needed = adminBase + adminPerFullness * clamp(i.fullness);
  const factor = under(held, needed);
  if (factor <= 0) return balanced("Administration and Law");
  return {
    factor,
    label: `Administration and Law at ${pct(held)}, where a population this size needs ${pct(needed)}`,
  };
};

/** Medieval. Hunger and disease when Medicine is thin and people are crowded. */
export const medievalRule: TransitionRule = (i, ruleset) => {
  const { medicineFloor, densityHigh } = ruleset.transitionRules.medieval;
  const medicine = i.share("medicine");
  const factor = clamp(under(medicine, medicineFloor) * clamp(i.density / densityHigh));
  if (factor <= 0) return balanced("Medicine");
  return { factor, label: `Medicine at ${pct(medicine)}, in crowded land` };
};

/** Renaissance. Financial bubbles from heavy Banking, and new diseases from explorers. */
export const renaissanceRule: TransitionRule = (i, ruleset) => {
  const { navigatorsLimit, bubbleWeight, diseaseWeight } = ruleset.transitionRules.renaissance;
  const banking = i.share("banking");
  const navigation = i.share("navigation");
  const bubble = over(banking, i.bandMax("banking"));
  const disease = over(navigation, navigatorsLimit);
  const weight = bubbleWeight + diseaseWeight;
  const factor = weight > 0 ? clamp((bubble * bubbleWeight + disease * diseaseWeight) / weight) : 0;
  if (factor <= 0) return balanced("Banking and exploration");
  const parts = [
    ...(bubble > 0 ? [`Banking at ${pct(banking)}: a bubble`] : []),
    ...(disease > 0 ? [`Navigation at ${pct(navigation)}: new diseases`] : []),
  ];
  return { factor, label: parts.join("; ") };
};

/** Industrial. Pollution, slum disease and labour unrest, together. */
export const industrialRule: TransitionRule = (i, ruleset) => {
  const { industryLimit, publicHealthFloor, densityHigh } = ruleset.transitionRules.industrial;
  const industry = i.share("manufacturing") + i.share("mining");
  const pollution = over(industry, industryLimit);
  const slums = clamp(
    under(i.share("public_health"), publicHealthFloor) * clamp(i.density / densityHigh),
  );
  const unrest = clamp(1 - i.stability);
  const factor = mean(pollution, slums, unrest);
  if (factor <= 0) return balanced("Industry");
  const parts = [
    ...(pollution > 0 ? ["pollution"] : []),
    ...(slums > 0 ? ["slum disease"] : []),
    ...(unrest > 0 ? ["labour unrest"] : []),
  ];
  return { factor, label: `Industry at ${pct(industry)}: ${parts.join(", ")}` };
};

/** Modern. Total war: high Warfare with Nuclear physics. The largest man-made die-off. */
export const modernRule: TransitionRule = (i, ruleset) => {
  const { warfareFull, nuclearFull, tollMultiplier } = ruleset.transitionRules.modern;
  const warfare = i.share("warfare");
  const nuclear = i.share("nuclear_physics");
  const factor = clamp((warfare / warfareFull) * (nuclear / nuclearFull));
  if (factor <= 0) return balanced("Warfare and Nuclear physics");
  return {
    factor,
    label: `Warfare at ${pct(warfare)} with Nuclear physics at ${pct(nuclear)}: total war`,
    tollMultiplier: 1 + (tollMultiplier - 1) * factor,
  };
};

/** Information. Systemic crashes: a failure in finance or networks spreads within a year. */
export const informationRule: TransitionRule = (i, ruleset) => {
  const finance = over(i.share("global_finance"), i.bandMax("global_finance"));
  const networks = over(i.share("networks"), i.bandMax("networks"));
  const factor = Math.max(finance, networks);
  if (factor <= 0) return balanced("Finance and networks");
  const which = finance >= networks ? "Global finance" : "Networks";
  const share = finance >= networks ? i.share("global_finance") : i.share("networks");
  return {
    factor,
    label: `${which} at ${pct(share)}: a crash that spreads everywhere within the year`,
    ...(ruleset.transitionRules.information.allRegions ? { flags: ["all_regions"] } : {}),
  };
};

/** Present. Climate stress from the industrial output added up since the Industrial era. */
export const presentRule: TransitionRule = (i, ruleset) => {
  const factor = clamp(i.accumulatedIndustry / ruleset.transitionRules.present.climateFull);
  if (factor <= 0) return balanced("Climate");
  return { factor, label: `Climate stress from generations of industry` };
};

/** Near Future. Automation dependence: few producers, and nobody remembers how to grow food. */
export const nearFutureRule: TransitionRule = (i, ruleset) => {
  const { producerFloor, foodSkillLossFrom } = ruleset.transitionRules.nearFuture;
  const producers = i.roleShare("producer");
  const factor = under(producers, producerFloor);
  if (factor <= 0) return balanced("Producers");
  return {
    factor,
    label: `Producers at ${pct(producers)}: the systems fail and few remember how to grow food`,
    ...(factor >= foodSkillLossFrom ? { flags: ["food_skill_loss"] } : {}),
  };
};

/** Interplanetary. Supply lines: everyone off-world dies if Earth falters. */
export const interplanetaryRule: TransitionRule = (i, ruleset) => {
  const { offWorldFull, ecosystemsFloor } = ruleset.transitionRules.interplanetary;
  const exposed = clamp(i.planets.offWorldShare / offWorldFull);
  const factor = clamp(exposed * under(i.share("closed_ecosystems"), ecosystemsFloor));
  if (factor <= 0) return balanced("Supply lines");
  return {
    factor,
    label: `${pct(i.planets.offWorldShare)} live off-world on supplies from Earth`,
  };
};

/** Solar. Concentration: one neglected failure cascades. */
export const solarRule: TransitionRule = (i, ruleset) => {
  const concentrated = under(i.planets.settlements, ruleset.transitionRules.solar.settlementsSafe);
  const strained = Math.max(
    over(i.share("megastructures"), i.bandMax("megastructures")),
    over(i.share("stellar_engineering"), i.bandMax("stellar_engineering")),
  );
  const factor = clamp(concentrated * strained);
  if (factor <= 0) return balanced("Concentration");
  return { factor, label: `Everything rests on ${i.planets.settlements} settled worlds` };
};

/** Interstellar. Fragmentation: a lost ship takes its people with it. */
export const interstellarRule: TransitionRule = (i, ruleset) => {
  const { governanceFloor, shipsFull } = ruleset.transitionRules.interstellar;
  const scattered = clamp(i.planets.ships / shipsFull);
  const factor = clamp(scattered * under(i.share("planetary_governance"), governanceFloor));
  if (factor <= 0) return balanced("Fragmentation");
  return { factor, label: `${i.planets.ships} ships with little holding them together` };
};

/** Every era's rule, by era number. */
export const TRANSITION_RULES: Readonly<Record<number, TransitionRule>> = [
  stoneAgeRule,
  agriculturalRule,
  bronzeAgeRule,
  ironAgeRule,
  classicalRule,
  medievalRule,
  renaissanceRule,
  industrialRule,
  modernRule,
  informationRule,
  presentRule,
  nearFutureRule,
  interplanetaryRule,
  solarRule,
  interstellarRule,
].reduce<Record<number, TransitionRule>>((table, rule, index) => {
  table[index + 1] = rule;
  return table;
}, {});

/** The rule for an era. An era with none is always in balance. */
export function transitionRule(era: number): TransitionRule {
  return TRANSITION_RULES[era] ?? (() => balanced("This era"));
}

/** The skills whose holders add to industrial output, for the climate that follows. */
export const INDUSTRIAL_SKILLS: readonly string[] = [
  "manufacturing",
  "mining",
  "steam_engineering",
  "mass_production",
];
export const CLEAN_SKILLS: readonly string[] = ["renewable_energy", "climate_engineering"];

/** Reads the rules' inputs from the year's state. Shares are of those now living. */
export function transitionInputs(state: YearState, ruleset: Ruleset): TransitionInputs {
  const living = livingCharacters(state);
  const skills = indexSkills(state.skills);
  const starting = startingSkill(skills)?.id ?? "";
  const people = Math.max(living.length, 1);
  const held = new Map<string, number>();
  const roles = new Map<string, number>();
  for (const character of living) {
    const id = character.skillId ?? starting;
    held.set(id, (held.get(id) ?? 0) + 1);
    const role = skills.get(id)?.role ?? "";
    roles.set(role, (roles.get(role) ?? 0) + 1);
  }
  const era = eraOf(state, state.world.era);
  const width = era.bandNarrowing * politicalEffects(state, ruleset).bandWidth;
  const need = living.length * ruleset.stoneAge.foodPerPerson;
  const reserve = state.regions.reduce((total, region) => total + region.foodReserve, 0);
  const shortfall = (state.summary.tally as { food?: { shortfall?: number } } | undefined)?.food
    ?.shortfall;
  const crowd = new Map<number, number>();
  for (const character of living)
    crowd.set(character.regionId, (crowd.get(character.regionId) ?? 0) + 1);
  const scale = worldScale(ruleset, state.world.sizedFor);
  const cap = populationCap(ruleset, state.world.era, state.world.sizedFor);
  return {
    living: living.length,
    share: (id) => (held.get(id) ?? 0) / people,
    roleShare: (role) => (roles.get(role) ?? 0) / people,
    bandMax: (id) => Math.min((skills.get(id)?.safeBandMax ?? 1) * width, 1),
    scale,
    fullness: cap > 0 ? living.length / cap : 0,
    reserveYears: need > 0 ? reserve / need : 0,
    leanYear: (shortfall ?? 0) > 0,
    density: Math.max(
      0,
      ...state.regions
        .filter((region) => region.discovered && region.capacity > 0)
        .map((region) => (crowd.get(region.id) ?? 0) / region.capacity),
    ),
    stability: ruleset.stability.max > 0 ? state.world.stability / ruleset.stability.max : 1,
    accumulatedIndustry: state.world.accumulatedIndustry ?? 0,
    planets: state.planets ?? { offWorldShare: 0, settlements: 1, ships: 0 },
  };
}

/**
 * This year's addition to the industrial output the climate will answer for:
 * the share doing industrial work, less the share undoing it. Nothing before
 * the Industrial era, and never below zero in total.
 */
export function industryThisYear(inputs: TransitionInputs, era: number, ruleset: Ruleset): number {
  const { industryFromEra, renewableOffset } = ruleset.transitionRules.present;
  if (era < industryFromEra) return 0;
  const dirty = INDUSTRIAL_SKILLS.reduce((total, id) => total + inputs.share(id), 0);
  const clean = CLEAN_SKILLS.reduce((total, id) => total + inputs.share(id), 0);
  return dirty - clean * renewableOffset;
}
