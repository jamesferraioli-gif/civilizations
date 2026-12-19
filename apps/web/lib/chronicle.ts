/** GET /api/chronicle and GET /api/hall. Public. Order and figures are the server's. */

export const CHRONICLE_KINDS = [
  "era_change",
  "regression",
  "die_off",
  "cataclysm",
  "death",
  "discovery",
  "project_credit",
  "notable_life",
] as const;
export type ChronicleKind = (typeof CHRONICLE_KINDS)[number];

export interface ChronicleEntry {
  id: number;
  year: number;
  kind: ChronicleKind;
  text: string;
  lineages: { id: number; linkable: boolean }[];
  data: {
    // die_off
    factors?: { trigger: string; imbalance: number; expectedToll: number }[];
    expectedToll?: number;
    luck?: number;
    finalToll?: number;
    living?: number;
    deaths?: number;
    // cataclysm
    name?: string;
    tier?: string;
    toll?: number;
    effectYears?: number;
    // death, discovery, notable_life
    lineageName?: string;
    cause?: string;
    age?: number;
    record?: string;
    years?: number;
    // project_credit
    builders?: {
      lineageId: number;
      name: string;
      contribution: number;
      rank: number;
      linkable: boolean;
    }[];
  };
  monument_id: number | null;
}

export interface NotableLife {
  record: "oldest_living" | "longest_life_world" | "longest_life_ever";
  lineage_id: number;
  name: string;
  years: number;
  since_year: number;
}

export interface ChroniclePage {
  world: { id: number; number: number; year: number };
  entries: ChronicleEntry[];
  next_cursor: string | null;
  notable_lives?: NotableLife[];
}

export interface Hall {
  ended: {
    world_id: number;
    number: number;
    furthest_era: number;
    furthest_era_name: string;
    years_lasted: number;
    cause: string;
    planets_settled: number;
    planets_alive: number;
    thousand_year: boolean;
    ended_at: string | null;
  }[];
  records: {
    longest_lived_lineage: {
      lineage_id: number;
      name: string;
      years: number;
      linkable: boolean;
    } | null;
    longest_world: { number: number; years: number } | null;
    furthest_era: { number: number; era: number; era_name: string } | null;
  };
}
