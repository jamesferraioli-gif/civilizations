/** GET /api/world/regions. Public. Adjacency, density and what is crowded are decided by the server. */

export interface Region {
  id: number;
  name: string;
  terrain: string;
  terrain_name: string;
  population: number;
  capacity: number;
  density_percent: number;
  crowded: boolean;
  discovered_year: number | null;
  map_x: number;
  map_y: number;
  adjacent_region_ids: number[];
  projects: { id: number; name: string; state: string; progress_percent: number }[];
  recent_disasters: {
    type: string;
    name: string;
    year: number;
    tier: string;
    toll_percent: number;
  }[];
}

export interface RegionList {
  world: { number: number; year: number; era: number };
  regions: Region[];
  /** Places nobody has found yet. A count, and nothing about them. */
  hidden_count: number;
}
