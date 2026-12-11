import type { SceneMapping, SceneProject, SceneRegion } from "../../lib/worldview";

/**
 * The rules that turn the state of the world into what is drawn. Every
 * threshold comes from the `mapping` the server sends with the world; nothing
 * here is a number of its own. No drawing code decides any of this.
 */

export type SettlementSize = "s" | "m" | "l";
const TERRAINS = ["river_valley", "coast", "mountain", "steppe"] as const;

/** The terrain model for a region. A terrain with no model of its own uses steppe. */
export function terrainAsset(terrain: string | null): string {
  const known = TERRAINS.find((name) => name === terrain) ?? "steppe";
  return `terrain_${known}`;
}

/**
 * What a region's settlement is, from the world's era. Regions added in the
 * space eras are never villages: a colony is a colony, a ship a launch site.
 */
export function settlementType(era: number, mapping: SceneMapping, kind = "land"): string {
  if (kind === "colony") return "colony";
  if (kind === "ship") return "launch_site";
  const stages = mapping.settlementByEra;
  return stages[Math.min(Math.max(era, 1), stages.length) - 1]!;
}

/**
 * A settlement's size, from how full its region is. Raw population would make a
 * full frontier region look smaller than a half-empty homeland. Null when
 * nobody lives there: an empty region has no settlement.
 */
export function settlementSize(
  population: number,
  cap: number,
  mapping: SceneMapping,
): SettlementSize | null {
  if (population <= 0) return null;
  const share = cap > 0 ? population / cap : 1;
  if (share >= mapping.sizeAtShareOfCap.large) return "l";
  if (share >= mapping.sizeAtShareOfCap.medium) return "m";
  return "s";
}

/** The settlement model for a region, or null when it has none. */
export function settlementAsset(
  region: Pick<SceneRegion, "population" | "cap" | "kind">,
  era: number,
  mapping: SceneMapping,
): string | null {
  const size = settlementSize(region.population, region.cap, mapping);
  return size ? `settlement_${settlementType(era, mapping, region.kind)}_${size}` : null;
}

/**
 * Which part of a project's model to show: a construction stage by progress,
 * the finished building, or the ruin. Decayed (upkeep lapsed) and destroyed
 * (by a cataclysm) both stand in ruins; `projectStateText` tells them apart.
 */
export function projectNode(
  project: Pick<SceneProject, "progress" | "labour_required" | "state">,
  mapping: SceneMapping,
): string {
  if (project.state === "decayed" || project.state === "destroyed") return "ruin";
  const share = project.labour_required > 0 ? project.progress / project.labour_required : 1;
  if (project.state === "finished" || share >= 1) return "finished";
  const stages = mapping.constructionStages;
  return `stage_${Math.min(stages, Math.floor(Math.max(0, share) * stages) + 1)}`;
}

export function projectStateText(project: Pick<SceneProject, "state">): string {
  return {
    building: "Under construction",
    finished: "Complete",
    decayed: "In ruins: its upkeep lapsed",
    destroyed: "In ruins: destroyed by a cataclysm",
  }[project.state];
}

/** How the people of an era are dressed: the figure models to use. */
export function figureStyle(era: number, mapping: SceneMapping): string {
  const styles = mapping.figureStyleByEra;
  return styles[Math.min(Math.max(era, 1), styles.length) - 1]!;
}

/** How people describe a settlement: "Large walled town". */
export function settlementText(asset: string | null): string {
  if (!asset) return "Nobody lives here";
  const [, ...rest] = asset.split("_");
  const size = { s: "Small", m: "Mid-sized", l: "Large" }[rest.pop() as SettlementSize];
  return `${size} ${rest.join(" ")}`;
}
