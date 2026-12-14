import { ERA_TABLE } from "../eras/catalogue";
import { type RiskTag, type SkillDef, type SkillRole, parseSkillCatalogue } from "./schema";

/**
 * Every skill in the game, era by era, from the design document's era table.
 *
 * This file is data, and one of the few in the rules engine where numbers may be
 * written. It is seeded into the `skills` table on every deploy, so a change here
 * reaches the game with the next deploy. docs/skills-catalogue.md lists it all
 * for review, with what was decided here and not in the design document.
 *
 * Every value except the costs is a placeholder for the balance pass.
 */

/** Gold to learn a skill, and for each upgrade. Farming and the starting skill are free. */
const LEARN_COST = 5;
const UPGRADE_COSTS = [15, 40];

/** Output at the first level, by role. A producer feeds people; the others give up food for what they do. */
const ROLE_OUTPUT: Record<SkillRole, SkillDef["output"]> = {
  producer: { food: 1.5, labour: 1, discovery: 1, perLevel: 0.15 },
  builder: { food: 0.75, labour: 2, discovery: 1, perLevel: 0.15 },
  organiser: { food: 0.75, labour: 1, discovery: 1, perLevel: 0.15 },
  protector: { food: 0.75, labour: 1, discovery: 1, perLevel: 0.15 },
};

/** Resilience by role. Every skill reaches 1 at its highest level; a protector starts higher. */
const ROLE_RESILIENCE: Record<SkillRole, SkillDef["resilience"]> = {
  producer: { base: 0.4, perLevel: 0.3 },
  builder: { base: 0.4, perLevel: 0.3 },
  organiser: { base: 0.4, perLevel: 0.3 },
  protector: { base: 0.6, perLevel: 0.2 },
};

/**
 * The widest safe share for a role in the Agricultural era, how much it narrows
 * with each era after, and where the narrowing stops. Only Farming and the
 * starting skill have a least share: the civilization always needs farmers.
 */
const ROLE_BAND: Record<SkillRole, { max: number; narrowing: number; floor: number }> = {
  producer: { max: 0.5, narrowing: 0.02, floor: 0.25 },
  builder: { max: 0.3, narrowing: 0.01, floor: 0.15 },
  organiser: { max: 0.25, narrowing: 0.01, floor: 0.12 },
  protector: { max: 0.2, narrowing: 0.008, floor: 0.1 },
};
const FIRST_BANDED_ERA = 2;

/**
 * A gateway skill has to be held by a set share of the population before its
 * era can begin, so its safe band cannot be its role's: it must have room above
 * that share. The room is widest for Farming and narrows with each era, which
 * is how a later era is harder to enter without overshooting.
 */
const GATEWAY_HEADROOM = 0.3;
const GATEWAY_HEADROOM_NARROWING = 0.015;
function gatewayBandMax(era: number): number {
  const required = ERA_TABLE[era - 1]?.gatewayShare ?? 0;
  const headroom = GATEWAY_HEADROOM - GATEWAY_HEADROOM_NARROWING * (era - FIRST_BANDED_ERA);
  // The era narrows every band, this one included: the room is what is left after that.
  const narrowing = ERA_TABLE[era - 1]?.bandNarrowing ?? 1;
  return Math.round(((required + headroom) / narrowing) * 1000) / 1000;
}

type Entry = [
  id: string,
  name: string,
  role: SkillRole,
  tags: RiskTag[],
  overrides?: Partial<SkillDef>,
];

/** A scholarly skill: its holder is twice as likely to make a discovery when exploring. */
const SCHOLAR: Partial<SkillDef> = {
  output: { ...ROLE_OUTPUT.organiser, discovery: 2 },
};

/** Era by era. The first skill listed for an era is its gateway. */
const ERAS: Entry[][] = [
  [
    [
      "hunting_gathering",
      "Hunting and gathering",
      "producer",
      ["famine"],
      {
        cost: 0,
        isStarting: true,
        output: { food: 1, labour: 1, discovery: 1, perLevel: 0 },
        resilience: { base: 0, perLevel: 0 },
        safeBandMin: 0.25,
        safeBandMax: 1,
      },
    ],
  ],
  [
    [
      "farming",
      "Farming",
      "producer",
      ["famine", "drought"],
      {
        cost: 0,
        output: { ...ROLE_OUTPUT.producer, food: 2 },
        safeBandMin: 0.2,
        safeBandMax: 0.6,
      },
    ],
    ["herding", "Herding", "producer", ["famine", "drought"]],
    ["pottery_storage", "Pottery and storage", "builder", ["famine", "flood"]],
  ],
  [
    ["metalworking", "Metalworking", "builder", ["conflict"]],
    ["trade", "Trade", "organiser", ["famine", "systemic"]],
    ["writing", "Writing", "organiser", ["systemic"], SCHOLAR],
  ],
  [
    ["blacksmithing", "Blacksmithing", "builder", ["conflict", "war"]],
    ["warfare", "Warfare", "protector", ["conflict", "war"]],
    ["administration", "Administration", "organiser", ["conflict", "systemic"]],
  ],
  [
    ["engineering", "Engineering", "builder", ["flood", "earthquake"]],
    ["law", "Law", "organiser", ["conflict"]],
    ["philosophy", "Philosophy", "organiser", ["systemic"], SCHOLAR],
    ["medicine", "Medicine", "protector", ["plague"]],
  ],
  [
    ["masonry", "Masonry", "builder", ["earthquake", "storm"]],
    ["guild_crafts", "Guild crafts", "producer", ["systemic"]],
    ["scholarship", "Scholarship", "organiser", ["plague", "systemic"], SCHOLAR],
    ["chivalry", "Chivalry", "protector", ["conflict", "war"]],
  ],
  [
    ["navigation", "Navigation", "producer", ["storm", "famine"]],
    ["printing", "Printing", "organiser", ["systemic"]],
    ["banking", "Banking", "organiser", ["systemic"]],
    ["natural_science", "Natural science", "organiser", ["plague", "climate"], SCHOLAR],
  ],
  [
    ["manufacturing", "Manufacturing", "producer", ["systemic"]],
    ["mining", "Mining", "producer", ["earthquake"]],
    ["steam_engineering", "Steam engineering", "builder", ["systemic", "flood"]],
    ["public_health", "Public health", "builder", ["plague"]],
  ],
  [
    ["electricity", "Electricity", "builder", ["storm", "systemic"]],
    ["mass_production", "Mass production", "producer", ["systemic", "famine"]],
    ["aviation", "Aviation", "organiser", ["storm"]],
    ["nuclear_physics", "Nuclear physics", "protector", ["war"]],
  ],
  [
    ["computing", "Computing", "builder", ["systemic"]],
    ["networks", "Networks", "organiser", ["systemic"]],
    ["biotechnology", "Biotechnology", "protector", ["plague", "famine"]],
    ["global_finance", "Global finance", "organiser", ["systemic"]],
  ],
  [
    ["artificial_intelligence", "Artificial intelligence", "organiser", ["systemic"]],
    ["renewable_energy", "Renewable energy", "producer", ["climate"]],
    ["spaceflight", "Spaceflight", "builder", ["climate", "systemic"]],
    [
      "climate_engineering",
      "Climate engineering",
      "protector",
      ["climate", "drought", "flood", "storm"],
    ],
  ],
  [
    ["fusion_power", "Fusion power", "producer", ["systemic", "climate"]],
    ["robotics", "Robotics", "producer", ["systemic"]],
    ["genetic_engineering", "Genetic engineering", "protector", ["plague", "famine"]],
    ["orbital_industry", "Orbital industry", "builder", ["systemic"]],
  ],
  [
    ["space_colonisation", "Space colonisation", "builder", ["systemic", "climate"]],
    ["closed_ecosystems", "Closed ecosystems", "producer", ["famine"]],
    ["asteroid_mining", "Asteroid mining", "producer", ["systemic"]],
    ["terraforming", "Terraforming", "builder", ["climate"]],
  ],
  [
    ["stellar_engineering", "Stellar engineering", "builder", ["systemic"]],
    ["megastructures", "Megastructures", "builder", ["systemic"]],
    ["planetary_governance", "Planetary governance", "organiser", ["conflict", "systemic"]],
    ["deep_space_medicine", "Deep-space medicine", "protector", ["plague"]],
  ],
  [
    ["interstellar_travel", "Interstellar travel", "builder", ["systemic"]],
    ["generation_ships", "Generation ships", "builder", ["famine", "systemic"]],
    ["suspended_animation", "Suspended animation", "protector", ["plague", "famine"]],
    ["stellar_cartography", "Stellar cartography", "organiser", ["systemic"], SCHOLAR],
  ],
];

function build(): SkillDef[] {
  return ERAS.flatMap((entries, index) => {
    const era = index + 1;
    return entries.map(([id, name, role, riskTags, overrides], position): SkillDef => {
      const band = ROLE_BAND[role];
      // The Stone Age has no gateway: its one skill is where everyone starts.
      const gateway = era > 1 && position === 0;
      return {
        id,
        name,
        era,
        role,
        cost: LEARN_COST,
        upgradeCosts: UPGRADE_COSTS,
        output: ROLE_OUTPUT[role],
        resilience: ROLE_RESILIENCE[role],
        riskTags,
        safeBandMin: 0,
        safeBandMax: gateway
          ? gatewayBandMax(era)
          : Math.max(
              band.floor,
              Math.round((band.max - band.narrowing * (era - FIRST_BANDED_ERA)) * 1000) / 1000,
            ),
        isGateway: gateway,
        isStarting: false,
        ...overrides,
      };
    });
  });
}

/** The whole catalogue, validated when this file loads. */
export const SKILL_CATALOGUE: readonly SkillDef[] = parseSkillCatalogue(build());
