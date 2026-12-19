/** The kinds of land a region on Earth can be. The database accepts exactly these. */
export const TERRAIN_TYPES = ["river_valley", "coast", "mountain", "steppe"] as const;
export type TerrainType = (typeof TERRAIN_TYPES)[number];

export const TERRAIN_NAMES: Record<TerrainType, string> = {
  river_valley: "River valley",
  coast: "Coast",
  mountain: "Mountain",
  steppe: "Steppe",
};
