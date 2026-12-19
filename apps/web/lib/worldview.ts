/** Shapes of the public world-view endpoints. The API is the single source of truth. */

export interface SceneRegion {
  id: number;
  discovered: boolean;
  /** Null while undiscovered. */
  name: string | null;
  terrain: string | null;
  /** "land", or "colony" / "ship" in the space eras. */
  kind: string;
  population: number;
  cap: number;
}

export interface SceneCataclysm {
  id: number;
  year: number;
  tier: string;
  type: string;
  region_ids: number[];
  effect_years: number;
  ends_year: number;
}

/** Arrives with the windfalls part. */
export interface SceneWindfall {
  id: number;
  year: number;
  type: string;
  region_ids: number[];
  ends_year: number;
}

/** Arrives with the shared projects part. */
export interface SceneProject {
  id: number;
  type: string;
  region_id: number;
  progress: number;
  labour_required: number;
  state: "building" | "finished" | "decayed" | "destroyed";
}

export interface SceneMonument {
  id: number;
  year: number;
  region_id: number;
  cause: string;
  deaths: number;
  toll: number;
}

export interface SceneMapping {
  settlementByEra: readonly string[];
  figureStyleByEra: readonly string[];
  showLastActions: boolean;
  sizeAtShareOfCap: { medium: number; large: number };
  constructionStages: number;
  monumentToll: number;
  solarStormUnderstoodFromEra: number;
}

/** GET /api/regions and GET /api/world/year/:n. The same shape, live or past. */
export interface WorldScene {
  server_now: string;
  world: {
    id: number;
    number: number;
    status: "active" | "ended";
    current_year: number;
    last_resolved_year: number;
    era: number;
  };
  year: number;
  live: boolean;
  regions: SceneRegion[];
  cataclysms: SceneCataclysm[];
  windfalls: SceneWindfall[];
  projects: SceneProject[];
  planets: unknown[];
  monuments: SceneMonument[];
  cataclysm_years: number[];
  mapping: SceneMapping;
}

/** GET /api/regions/:id/figures. */
export interface Figure {
  id: number;
  lineage_name: string;
  skill_id: string | null;
  seed: number;
  /** What they did in the last resolved year: work, explore, build, rest, learn, migrate. */
  last_action: string | null;
}

/** GET /api/lineages/:id. Public: no action, vote or gold is ever in it. */
export interface LineageCardData {
  id: number;
  name: string;
  status: "living" | "queued" | "dead" | "unborn";
  life: {
    world_number: number;
    born_year: number;
    years: number;
    region_id: number;
    region_name: string;
    skill: string | null;
    skill_level: number | null;
  } | null;
  queue_position: number | null;
  /** For a signed-in reader. Null when signed out, and left out by an older API. */
  viewer?: { own: boolean; following: boolean } | null;
  lives: number;
  longest_life: number;
  eras_witnessed: number;
  die_offs_survived: number;
  goals_completed: number;
  discoveries: number;
  projects_contributed: number;
  past_lives: {
    world_number: number;
    born_year: number;
    died_year: number;
    cause: string;
    region_name: string;
  }[];
}

/** GET /api/regions/:id/burial. */
export interface Burial {
  dead: {
    lineage_id: number;
    lineage_name: string;
    died_year: number;
    cause: string;
    queued: boolean;
  }[];
  more: number;
}

export const RANKINGS = [
  ["oldest_living", "Oldest living"],
  ["longest_life", "Longest life"],
  ["most_lives", "Most lives"],
  ["most_discoveries", "Most discoveries"],
  ["most_eras_witnessed", "Most eras witnessed"],
  ["most_die_offs_survived", "Most die-offs survived"],
  ["most_goals", "Most goals"],
] as const;
export type RankingKind = (typeof RANKINGS)[number][0];

/** GET /api/rankings. */
export interface Ranking {
  kind: RankingKind;
  entries: { lineage_id: number; lineage_name: string; value: number; region_id: number | null }[];
}

/** GET /api/search. */
export interface SearchResults {
  results: {
    kind: "lineage" | "project" | "monument";
    id: number;
    name: string;
    region_id: number | null;
    region_name?: string | null;
    state?: string;
    link: string;
  }[];
}

/** The fewest letters a search needs. The server refuses fewer. */
export const SEARCH_MIN_LENGTH = 2;

/** GET /api/monuments/:id. */
export interface MonumentData {
  id: number;
  world_number: number;
  year: number;
  region_id: number | null;
  region_name: string | null;
  toll_pct: number;
  kind: string | null;
  text: string | null;
  lost: { lineage_id: number; name: string }[];
  lost_count: number;
}

export class WorldViewError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly lastYear: number | null = null,
  ) {
    super(message);
  }
}

/** Fetches a public endpoint. Never sends or needs a sign-in. */
export async function getPublic<T>(url: string, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new WorldViewError(0, "Could not reach the server. Check your connection.");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      message?: string;
      last_year?: number;
    } | null;
    throw new WorldViewError(
      response.status,
      body?.message ?? "Could not load.",
      body?.last_year ?? null,
    );
  }
  return (await response.json()) as T;
}

/** "great_flood" -> "Great flood". */
export function label(id: string): string {
  const words = id.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
