/**
 * How the world view turns the state of the world into what is drawn. Kept in
 * one place, and sent to the browser with the world data, so these can be read
 * and changed without touching any drawing code.
 */

/** What a settlement looks like in each era. An era past the end of the list uses the last. */
export const SETTLEMENT_BY_ERA = [
  "campfire",
  "village",
  "walled_town",
  "city",
  "factory_town",
  "skyline",
  "launch_site",
  "colony",
] as const;
export type SettlementType = (typeof SETTLEMENT_BY_ERA)[number];

/** How people dress in each era. An era past the end of the list uses the last. */
export const FIGURE_STYLE_BY_ERA = [
  "stone",
  "ancient",
  "medieval",
  "medieval",
  "industrial",
  "modern",
  "space",
  "space",
] as const;

export const WORLD_VIEW = {
  settlementByEra: SETTLEMENT_BY_ERA,
  figureStyleByEra: FIGURE_STYLE_BY_ERA,
  /**
   * A settlement's size comes from how full its region is: population divided
   * by the region's cap. Below `medium` it is small; from `large` up it is large.
   */
  sizeAtShareOfCap: { medium: 0.33, large: 0.9 },
  /** A project shows this many stages while it is being built. */
  constructionStages: 4,
  /** A year in which more than this share of the living die leaves a monument. */
  monumentToll: 0.25,
  /**
   * Whether figures act out what they did in the last resolved year. Turn off to
   * make every past action private again: figures then just wander.
   */
  showLastActions: true,
  /** The era from which people understand a solar storm. Before it, it is lights in the sky. */
  solarStormUnderstoodFromEra: 5,
} as const;

export type WorldViewMapping = typeof WORLD_VIEW;
