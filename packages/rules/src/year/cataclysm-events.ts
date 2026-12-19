import type { CATACLYSM_EVENT_IDS } from "../ruleset/schema";

/**
 * The eight cataclysms: what each is, how bad it can be, and which skills
 * soften it. This file is data. The numbers that size each one (how likely,
 * from which era, how hard it hits food, stores, room and people) are in the
 * ruleset, under cataclysm.events, so they can be tuned without a deploy.
 *
 * docs/cataclysm-events.md sets all of this out for review.
 */

export const CATACLYSM_TIERS = ["minor", "major", "extinction"] as const;
export type CataclysmTier = (typeof CATACLYSM_TIERS)[number];
export type CataclysmEventId = (typeof CATACLYSM_EVENT_IDS)[number];

export interface CataclysmType {
  /** Also recorded as the cause of death. */
  id: CataclysmEventId;
  name: string;
  /** Tiers this event can take. A meteor is never minor. */
  tiers: readonly CataclysmTier[];
  /** What kind of disaster it is: a skill tagged with any of these protects its holder. */
  tags?: readonly string[];
  /**
   * Skills that soften it for everyone: the more of the living hold one, the
   * less it takes, up to the ruleset's cap.
   */
  mitigatingSkills: readonly string[];
  /** Skills whose holders see it coming, and how many years ahead. */
  warnings?: readonly { skillId: string; years: number }[];
  /** What it damages, in plain words, for the record and the documents. */
  harms: readonly string[];
  /** True when it damages what has been built: it may destroy projects where it strikes. */
  damagesBuildings?: boolean;
  /** True when it is not a local thing at all: it strikes every region, whatever its size. */
  everywhere?: boolean;
}

export const CATACLYSM_EVENTS: readonly CataclysmType[] = [
  {
    id: "megadrought",
    name: "Megadrought",
    tiers: CATACLYSM_TIERS,
    tags: ["drought", "famine"],
    mitigatingSkills: ["pottery_storage", "herding", "engineering"],
    harms: ["food, for several years"],
  },
  {
    id: "great_flood",
    name: "Great flood",
    tiers: CATACLYSM_TIERS,
    tags: ["flood"],
    mitigatingSkills: ["masonry", "engineering"],
    harms: ["food in store", "buildings"],
    damagesBuildings: true,
  },
  {
    id: "earthquake",
    name: "Earthquake",
    tiers: CATACLYSM_TIERS,
    tags: ["earthquake"],
    mitigatingSkills: ["masonry", "engineering"],
    harms: ["people, more where they are crowded"],
    damagesBuildings: true,
  },
  {
    id: "volcanic_winter",
    everywhere: true,
    name: "Volcanic winter",
    tiers: CATACLYSM_TIERS,
    tags: ["climate", "famine"],
    mitigatingSkills: ["pottery_storage", "trade"],
    harms: ["food, everywhere"],
  },
  {
    id: "ice_age",
    everywhere: true,
    name: "Ice age",
    tiers: CATACLYSM_TIERS,
    tags: ["climate", "famine"],
    // The design names Exploration and Climate engineering. Neither is a skill in
    // the catalogue; Navigation and Terraforming are the nearest that are.
    mitigatingSkills: ["navigation", "terraforming"],
    harms: ["food, for many years", "how many the land can hold, for many years"],
  },
  {
    id: "meteor_impact",
    name: "Meteor impact",
    tiers: ["major", "extinction"],
    tags: ["climate"],
    mitigatingSkills: ["spaceflight"],
    warnings: [
      { skillId: "spaceflight", years: 3 },
      { skillId: "stellar_cartography", years: 3 },
    ],
    harms: ["people", "food", "food in store", "buildings"],
    damagesBuildings: true,
  },
  {
    id: "plague",
    name: "Plague",
    tiers: CATACLYSM_TIERS,
    tags: ["plague"],
    mitigatingSkills: ["medicine", "public_health", "biotechnology"],
    warnings: [{ skillId: "genetic_engineering", years: 2 }],
    harms: ["people, more where they are crowded and where many trade"],
  },
  {
    id: "solar_storm",
    everywhere: true,
    name: "Solar storm",
    tiers: CATACLYSM_TIERS,
    tags: ["storm", "systemic"],
    // Not named in the design. Chosen here: the skills that build and run the grid.
    mitigatingSkills: ["electricity", "networks", "computing"],
    warnings: [{ skillId: "stellar_cartography", years: 2 }],
    harms: ["everything that runs on power, for a while"],
  },
];

/** How far ahead any skill can see: the longest warning in the catalogue. */
export const LONGEST_WARNING = Math.max(
  ...CATACLYSM_EVENTS.flatMap((event) => (event.warnings ?? []).map((warning) => warning.years)),
);

export function cataclysmEvent(id: string): CataclysmType | undefined {
  return CATACLYSM_EVENTS.find((event) => event.id === id);
}
