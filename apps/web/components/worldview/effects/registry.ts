import type { SceneMapping, WorldScene } from "../../../lib/worldview";

/** How an effect's particles move. */
export type Motion = "rise" | "fall" | "drift" | "twinkle" | "ring";

export interface EffectEntry {
  kind: "cataclysm" | "windfall";
  name: string;
  /**
   * Where it shows when the event itself does not say more: in the regions the
   * event lists, or in every discovered region. An extinction-level cataclysm
   * is everywhere whatever its type.
   */
  scope: "listed" | "everywhere";
  motion: Motion;
  /** A colour laid over the ground, with how strongly. */
  ground?: { color: string; opacity: number };
  /** Settlements in the region are dimmed and tinted this colour. */
  dimSettlements?: string;
  /** The sun over the whole map is multiplied by this. */
  sun?: number;
  /** A warm light over the whole map. */
  warmLight?: boolean;
  /** Rising water fills the region. */
  water?: boolean;
  /** Something that happens once, in the year it strikes. */
  moment?: "meteor" | "shake";
  /** Lights high in the sky. */
  sky?: boolean;
}

/** Every cataclysm and windfall, and how the world view shows it. */
export const EFFECTS: Record<string, EffectEntry> = {
  megadrought: {
    kind: "cataclysm",
    name: "Megadrought",
    scope: "listed",
    motion: "drift",
    ground: { color: "#c9a25a", opacity: 0.45 },
  },
  great_flood: {
    kind: "cataclysm",
    name: "Great flood",
    scope: "listed",
    motion: "drift",
    water: true,
  },
  earthquake: {
    kind: "cataclysm",
    name: "Earthquake",
    scope: "listed",
    motion: "ring",
    moment: "shake",
  },
  volcanic_winter: {
    kind: "cataclysm",
    name: "Volcanic winter",
    scope: "listed",
    motion: "fall",
    ground: { color: "#55534f", opacity: 0.4 },
    sun: 0.55,
  },
  ice_age: {
    kind: "cataclysm",
    name: "Ice age",
    scope: "listed",
    motion: "fall",
    ground: { color: "#eef6fb", opacity: 0.6 },
  },
  meteor_impact: {
    kind: "cataclysm",
    name: "Meteor impact",
    scope: "listed",
    motion: "ring",
    moment: "meteor",
  },
  plague: {
    kind: "cataclysm",
    name: "Plague",
    scope: "listed",
    motion: "rise",
    dimSettlements: "#6f8050",
  },
  solar_storm: {
    kind: "cataclysm",
    name: "Solar storm",
    scope: "listed",
    motion: "twinkle",
    sky: true,
  },
  bumper_harvest: { kind: "windfall", name: "Bumper harvest", scope: "everywhere", motion: "rise" },
  mild_decade: { kind: "windfall", name: "Mild decade", scope: "everywhere", motion: "drift" },
  great_discovery: {
    kind: "windfall",
    name: "Great discovery",
    scope: "everywhere",
    motion: "twinkle",
  },
  baby_boom: { kind: "windfall", name: "Baby boom", scope: "everywhere", motion: "rise" },
  rich_find: { kind: "windfall", name: "Rich find", scope: "listed", motion: "twinkle" },
  golden_age: {
    kind: "windfall",
    name: "Golden age",
    scope: "everywhere",
    motion: "drift",
    warmLight: true,
  },
};

export const EFFECT_TYPES = Object.keys(EFFECTS);

export interface ActiveEffect {
  key: string;
  type: string;
  entry: EffectEntry;
  /** The discovered regions it shows in. */
  regionIds: number[];
  /** True in the year it struck: the one-off moment plays. */
  struckThisYear: boolean;
  /**
   * A solar storm before people understand it is only strange lights in the
   * sky. From the era they do, it is also failing machines.
   */
  understood: boolean;
}

/**
 * Every effect to show for a world at its year. Built only from the published
 * data, so opening the page mid-effect shows the same as having watched it
 * start, and a replayed year shows what that year had.
 */
export function activeEffects(
  scene: Pick<WorldScene, "year" | "regions" | "cataclysms" | "windfalls" | "world" | "mapping">,
): ActiveEffect[] {
  const discovered = scene.regions.filter((region) => region.discovered).map((region) => region.id);
  const events = [
    ...scene.cataclysms.map((event) => ({ ...event, extinction: event.tier === "extinction" })),
    ...scene.windfalls.map((event) => ({ ...event, extinction: false })),
  ];
  const effects: ActiveEffect[] = [];
  for (const event of events) {
    const entry = EFFECTS[event.type];
    if (!entry || event.year > scene.year || event.ends_year < scene.year) continue;
    const everywhere = event.extinction || entry.scope === "everywhere";
    const regionIds = everywhere
      ? discovered
      : event.region_ids.filter((id) => discovered.includes(id));
    if (regionIds.length === 0) continue;
    effects.push({
      key: `${entry.kind}-${event.id}`,
      type: event.type,
      entry,
      regionIds,
      struckThisYear: event.year === scene.year,
      understood: understandsSolarStorm(scene.world.era, scene.mapping),
    });
  }
  return effects;
}

export function understandsSolarStorm(era: number, mapping: SceneMapping): boolean {
  return era >= mapping.solarStormUnderstoodFromEra;
}

/** A made-up event for previewing one effect, on the first discovered region. */
export function previewEffect(
  type: string,
  scene: Pick<WorldScene, "year" | "regions">,
): Pick<WorldScene, "cataclysms" | "windfalls"> | null {
  const entry = EFFECTS[type];
  const first = scene.regions.find((region) => region.discovered);
  if (!entry || !first) return null;
  const event = {
    id: -1,
    year: scene.year,
    type,
    region_ids: [first.id],
    ends_year: scene.year + 1,
  };
  return entry.kind === "cataclysm"
    ? { cataclysms: [{ ...event, tier: "major", effect_years: 1 }], windfalls: [] }
    : { cataclysms: [], windfalls: [event] };
}
