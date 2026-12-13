import type { StructureDef } from "./schema";

/**
 * Every political structure in the game.
 *
 * This file is data, and one of the few in the rules engine where numbers may
 * be written. The strengths and costs follow well-documented historical
 * patterns; none is here as a reward or a punishment, each has real strengths
 * and real costs, and each can be left in more than one direction.
 *
 * Every number is a placeholder for the balance pass. The balance test in
 * politics.test.ts fails if any structure is given strengths without costs.
 *
 * Centres read power (concentrated +, dispersed -), economy (collective +,
 * individual -), rule (ordered +, free -).
 */
export const STRUCTURES: readonly StructureDef[] = [
  {
    id: "tribal_council",
    name: "Tribal council",
    fromEra: 1,
    untilEra: 2,
    centre: { power: -0.6, economy: 0.6, rule: -0.6 },
    effects: {
      stabilityRecovery: 1.5,
      evenHunger: 0.5,
      strainsWithSize: true,
      later: { projectSpeed: 0.75 },
    },
    drift: { power: 1 },
    driftGrowsWithSize: true,
    snapsTo: ["chiefdom"],
    collapsesTo: ["tribal_council"],
    strengths: ["Stability recovers quickly while the people are few", "Hunger is shared evenly"],
    costs: ["Stability recovers more slowly as the population grows"],
  },
  {
    id: "chiefdom",
    name: "Chiefdom",
    fromEra: 2,
    untilEra: 4,
    centre: { power: 0.5, economy: 0.5, rule: 0.4 },
    effects: { reserveCap: 1.5, foodOutput: 0.95, later: { projectSpeed: 1.2 } },
    drift: { rule: 1 },
    snapsTo: ["tribal_council", "monarchy"],
    collapsesTo: ["tribal_council"],
    strengths: ["Stores are managed: half as much food again can be kept"],
    costs: ["Tribute: a share of the food grown goes to the chief"],
  },
  {
    id: "monarchy",
    name: "Monarchy",
    fromEra: 3,
    centre: { power: 0.5, economy: 0, rule: 0.45 },
    effects: {
      stabilityLoss: 0.85,
      disasterToll: 0.9,
      goldPay: 0.9,
      ruler: true,
      later: { projectSpeed: 1.3 },
    },
    drift: { power: 0.5, economy: -0.5 },
    snapsTo: ["republic", "aristocratic_oligarchy", "chiefdom"],
    collapsesTo: ["feudalism", "chiefdom"],
    strengths: ["Stability holds better under pressure", "Disasters take fewer"],
    costs: [
      "A ruler is rolled each generation, and a poor one cuts output for years",
      "The crown takes a share of gold",
    ],
  },
  {
    id: "aristocratic_oligarchy",
    name: "Aristocratic oligarchy",
    fromEra: 4,
    centre: { power: 0.75, economy: -0.5, rule: -0.35 },
    effects: {
      discovery: 1.2,
      goldPerLevel: 0.25,
      skillProtection: 1.2,
      unskilledExposure: 1.25,
    },
    drift: { power: 1 },
    snapsTo: ["republic", "monarchy", "nationalist_state", "socialism"],
    collapsesTo: ["feudalism", "chiefdom"],
    strengths: ["Discoveries are likelier", "Upgraded skills earn more gold and protect better"],
    costs: ["The unskilled are more exposed in every die-off"],
  },
  {
    id: "republic",
    name: "Republic",
    fromEra: 5,
    centre: { power: -0.65, economy: 0.1, rule: -0.45 },
    effects: {
      stabilityRecovery: 1.5,
      discovery: 1.1,
      disasterToll: 1.1,
      later: { projectSpeed: 0.75 },
    },
    drift: { rule: -1 },
    snapsTo: ["empire", "nationalist_state", "aristocratic_oligarchy"],
    collapsesTo: ["feudalism", "chiefdom"],
    strengths: ["Stability recovers quickly", "Discoveries are a little likelier"],
    costs: ["Slow to act: disasters take more"],
  },
  {
    id: "empire",
    name: "Empire",
    fromEra: 5,
    centre: { power: 0.65, economy: 0.2, rule: -0.45 },
    effects: {
      stabilityLoss: 0.9,
      foodOutput: 0.93,
      stabilityRecovery: 0.8,
      later: { projectSpeed: 1.4, populationCap: 1.5, regionUpkeep: 0.02 },
    },
    drift: { power: 0.5, rule: -0.5 },
    snapsTo: ["feudalism", "monarchy", "republic"],
    collapsesTo: ["feudalism", "chiefdom"],
    strengths: ["Stability holds better under pressure"],
    costs: ["Upkeep takes a share of the food grown", "Stability recovers slowly"],
  },
  {
    id: "feudalism",
    name: "Feudalism",
    fromEra: 6,
    centre: { power: -0.5, economy: 0.2, rule: 0.65 },
    effects: { disasterToll: 0.8, stabilityLoss: 0.8, foodOutput: 0.9, discovery: 0.7 },
    drift: { economy: -0.5, rule: -0.5 },
    snapsTo: ["monarchy", "republic"],
    collapsesTo: ["tribal_council"],
    strengths: ["Hard to break further: disasters take fewer and stability holds"],
    costs: ["Less food is grown", "Discoveries are rare"],
  },
  {
    id: "free_market",
    name: "Free market",
    fromEra: 7,
    centre: { power: -0.7, economy: -0.65, rule: -0.35 },
    effects: {
      foodOutput: 1.15,
      goldPay: 1.25,
      discovery: 1.3,
      reserveCap: 0.7,
      unskilledExposure: 1.3,
      stabilityLoss: 1.3,
    },
    drift: { power: 1 },
    snapsTo: ["socialism", "nationalist_state", "mixed_democracy", "republic"],
    collapsesTo: ["feudalism"],
    strengths: ["The most food, gold and discovery of any structure"],
    costs: [
      "Less food can be kept in store",
      "The unskilled are more exposed in every die-off",
      "Stability falls faster under pressure",
    ],
  },
  {
    id: "mixed_democracy",
    name: "Mixed-economy democracy",
    fromEra: 8,
    centre: { power: -0.6, economy: 0.2, rule: 0 },
    effects: {
      foodOutput: 1.05,
      reserveCap: 1.15,
      stabilityLoss: 0.8,
      needsTurnout: true,
      later: { projectSpeed: 0.85 },
    },
    drift: { power: 0.5 },
    snapsTo: ["nationalist_state", "socialism", "aristocratic_oligarchy"],
    collapsesTo: ["feudalism"],
    strengths: ["More food is grown, and more can be kept in store", "Stability withstands shocks"],
    costs: ["Stability recovers only as far as people turn up"],
  },
  {
    id: "socialism",
    name: "Socialism (planned economy)",
    fromEra: 8,
    centre: { power: 0.3, economy: 0.75, rule: -0.1 },
    effects: {
      starvationToll: 0.7,
      evenHunger: 0.75,
      evenDieOff: 0.5,
      bandWidth: 1.25,
      levelOutput: 0.5,
      goldPay: 0.75,
      discovery: 0.8,
      later: { projectSpeed: 1.3 },
    },
    drift: { rule: 1 },
    snapsTo: ["free_market", "nationalist_state", "mixed_democracy"],
    collapsesTo: ["feudalism"],
    strengths: [
      "Food is pooled: hunger kills fewer, and die-offs fall evenly",
      "Skills have wider safe ranges",
    ],
    costs: ["Upgraded skills add less output", "Less gold for everyone", "Discoveries are rarer"],
  },
  {
    id: "nationalist_state",
    name: "Nationalist state",
    fromEra: 8,
    centre: { power: 0.3, economy: 0.4, rule: 0.55 },
    effects: {
      stabilityRecovery: 1.4,
      disasterToll: 0.85,
      discovery: 0.8,
      foodOutput: 0.97,
      ruler: true,
      later: { projectSpeed: 1.2 },
    },
    drift: { rule: 1 },
    snapsTo: ["republic", "mixed_democracy", "socialism"],
    collapsesTo: ["feudalism"],
    strengths: ["Stability recovers quickly", "Disasters take fewer"],
    costs: [
      "Discoveries are rarer and a little less food is grown",
      "A ruler is rolled each generation, and a poor one cuts output for years",
    ],
  },
  {
    id: "corporatism",
    name: "Corporatism",
    fromEra: 10,
    centre: { power: 0.5, economy: -0.55, rule: 0.55 },
    effects: {
      stabilityRecovery: 1.3,
      foodOutput: 1.05,
      bandWidth: 0.75,
      stabilityLoss: 1.25,
      disasterToll: 1.15,
      later: { projectSpeed: 1.5 },
    },
    drift: { power: 1 },
    snapsTo: ["nationalist_state", "socialism", "free_market"],
    collapsesTo: ["feudalism"],
    strengths: ["Stability recovers quickly", "A little more food is grown"],
    costs: [
      "Skills have narrower safe ranges",
      "One failure spreads: stability falls faster and disasters take more",
    ],
  },
];

/** The structure every world begins with, and the last resort when nothing else is allowed. */
export const FIRST_STRUCTURE = "tribal_council";

/** A skill with any of these tags is a weapon when a structure breaks. */
export const WEAPON_TAGS: readonly string[] = ["war"];

/** Skills that make a peaceful handover likelier. */
export const INSTITUTION_SKILLS: readonly string[] = [
  "law",
  "administration",
  "planetary_governance",
];

/** Skill roles that push a society toward order. */
export const ORDER_ROLES: readonly string[] = ["protector", "organiser"];
