import type { EraDef } from "./schema";

/**
 * The fifteen eras, in the founder's order, with every tuning number.
 *
 * This file is data, and one of the few in the rules engine where numbers may be
 * written. The formulas are below and in docs/era-tuning.md, which is checked
 * against this table by a test so the two cannot drift.
 *
 * Every number is a placeholder for the balance pass.
 */

/** Knowledge needed to enter the Agricultural era. Each later era needs half as much again. */
const KNOWLEDGE_BASE = 4;
const KNOWLEDGE_GROWTH = 1.5;
/** The share holding the gateway skill needed to enter the Agricultural era, and what each era adds. */
const GATEWAY_SHARE_BASE = 0.3;
const GATEWAY_SHARE_STEP = 0.01;
/** The upkeep floor of the Agricultural era, and what each era adds. */
const FLOOR_POPULATION_BASE = 20;
const FLOOR_POPULATION_STEP = 5;
const FLOOR_SHARE_BASE = 0.1;
const FLOOR_SHARE_STEP = 0.005;
/** Every era narrows every safe band a little more. */
const BAND_NARROWING_STEP = 0.01;
/** The last era of the early range of transition sizes; later eras use the space range. */
const EARLY_ERAS = 8;

interface Row {
  name: string;
  gateway: string | null;
  /** Years the era must last. Eras 1 to 10 add up to 300; eras 11 to 15 add up to 300. */
  minYears: number;
  risk: string;
  skills: string[];
}

const ROWS: Row[] = [
  {
    name: "Stone Age",
    gateway: null,
    minYears: 10,
    risk: "Starvation in lean years",
    skills: ["hunting_gathering"],
  },
  {
    name: "Agricultural",
    gateway: "farming",
    minYears: 16,
    risk: "Famine",
    skills: ["farming", "herding", "pottery_storage"],
  },
  {
    name: "Bronze Age",
    gateway: "metalworking",
    minYears: 20,
    risk: "Trade dependence",
    skills: ["metalworking", "trade", "writing"],
  },
  {
    name: "Iron Age",
    gateway: "blacksmithing",
    minYears: 24,
    risk: "Internal conflict",
    skills: ["blacksmithing", "warfare", "administration"],
  },
  {
    name: "Classical",
    gateway: "engineering",
    minYears: 28,
    risk: "Overextension",
    skills: ["engineering", "law", "philosophy", "medicine"],
  },
  {
    name: "Medieval",
    gateway: "masonry",
    minYears: 32,
    risk: "Hunger and disease",
    skills: ["masonry", "guild_crafts", "scholarship", "chivalry"],
  },
  {
    name: "Renaissance and Exploration",
    gateway: "navigation",
    minYears: 36,
    risk: "Financial bubbles and new diseases",
    skills: ["navigation", "printing", "banking", "natural_science"],
  },
  {
    name: "Industrial",
    gateway: "manufacturing",
    minYears: 40,
    risk: "Pollution, slum disease and labour unrest",
    skills: ["manufacturing", "mining", "steam_engineering", "public_health"],
  },
  {
    name: "Modern",
    gateway: "electricity",
    minYears: 44,
    risk: "Total war",
    skills: ["electricity", "mass_production", "aviation", "nuclear_physics"],
  },
  {
    name: "Information",
    gateway: "computing",
    minYears: 50,
    risk: "Systemic crashes",
    skills: ["computing", "networks", "biotechnology", "global_finance"],
  },
  {
    name: "Present",
    gateway: "artificial_intelligence",
    minYears: 52,
    risk: "Climate stress",
    skills: ["artificial_intelligence", "renewable_energy", "spaceflight", "climate_engineering"],
  },
  {
    name: "Near Future",
    gateway: "fusion_power",
    minYears: 56,
    risk: "Automation dependence",
    skills: ["fusion_power", "robotics", "genetic_engineering", "orbital_industry"],
  },
  {
    name: "Interplanetary",
    gateway: "space_colonisation",
    minYears: 60,
    risk: "Supply lines",
    skills: ["space_colonisation", "closed_ecosystems", "asteroid_mining", "terraforming"],
  },
  {
    name: "Solar",
    gateway: "stellar_engineering",
    minYears: 64,
    risk: "Concentration",
    skills: [
      "stellar_engineering",
      "megastructures",
      "planetary_governance",
      "deep_space_medicine",
    ],
  },
  {
    name: "Interstellar",
    gateway: "interstellar_travel",
    minYears: 68,
    risk: "Fragmentation",
    skills: [
      "interstellar_travel",
      "generation_ships",
      "suspended_animation",
      "stellar_cartography",
    ],
  },
];

/** To three places: enough for a share, and no stray digits from the arithmetic. */
const share = (value: number) => Math.round(value * 1000) / 1000;

/** The size range of an era's transition die-off. It rises with every era. */
function transitionSize(number: number): { min: number; max: number } {
  if (number <= EARLY_ERAS) {
    // 0.15 to 0.40 across eras 1 to 8.
    return { min: share(0.15 + (number - 1) * 0.02), max: share(0.26 + (number - 1) * 0.02) };
  }
  // 0.30 to 0.60 across eras 9 to 15.
  return { min: share(0.3 + (number - 9) * 0.025), max: share(0.45 + (number - 9) * 0.025) };
}

export const ERA_TABLE: readonly EraDef[] = ROWS.map((row, index): EraDef => {
  const number = index + 1;
  const first = number === 1;
  const size = transitionSize(number);
  return {
    number,
    name: row.name,
    gatewaySkillId: row.gateway,
    knowledgeTarget: first ? 0 : Math.round(KNOWLEDGE_BASE * KNOWLEDGE_GROWTH ** (number - 2)),
    gatewayShare: first ? 0 : share(GATEWAY_SHARE_BASE + (number - 2) * GATEWAY_SHARE_STEP),
    minYears: row.minYears,
    floorPopulation: first ? 0 : FLOOR_POPULATION_BASE + (number - 2) * FLOOR_POPULATION_STEP,
    floorShare: first ? 0 : share(FLOOR_SHARE_BASE + (number - 2) * FLOOR_SHARE_STEP),
    transitionRisk: row.risk,
    transitionSizeMin: size.min,
    transitionSizeMax: size.max,
    // The first two eras judge bands at their full width; each era after narrows them.
    bandNarrowing: share(1 - Math.max(number - 2, 0) * BAND_NARROWING_STEP),
    coreSkillIds: [...row.skills],
    newSkillIds: [...row.skills],
  };
});

/** The formulas behind the table, for the tuning sheet. */
export const ERA_TUNING = {
  knowledgeBase: KNOWLEDGE_BASE,
  knowledgeGrowth: KNOWLEDGE_GROWTH,
  gatewayShareBase: GATEWAY_SHARE_BASE,
  gatewayShareStep: GATEWAY_SHARE_STEP,
  floorPopulationBase: FLOOR_POPULATION_BASE,
  floorPopulationStep: FLOOR_POPULATION_STEP,
  floorShareBase: FLOOR_SHARE_BASE,
  floorShareStep: FLOOR_SHARE_STEP,
  bandNarrowingStep: BAND_NARROWING_STEP,
} as const;
