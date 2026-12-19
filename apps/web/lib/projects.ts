/** GET /api/projects. Public. Everything here is decided by the server: nothing is sorted or worked out in the browser. */

export type ProjectState = "open" | "complete" | "decaying" | "ruined" | "destroyed";

export interface BuilderRollEntry {
  rank: number;
  lineage_id: number;
  lineage: string;
  labour: number;
  gold: number;
}

export interface Project {
  id: number;
  type: string;
  name: string;
  benefit: string;
  region: { id: number; name: string };
  era_available: number;
  labour_required: number;
  progress: number;
  progress_percent: number;
  state: ProjectState;
  completed_year: number | null;
  strength: number;
  /** For a finished project. Null while it is being built, and once destroyed. */
  upkeep: {
    status: "healthy" | "decaying" | "ruin";
    required_builder_share: number;
    builder_share: number;
  } | null;
  /** Largest total first, as sent. */
  roll: BuilderRollEntry[];
}

export interface ProjectList {
  world: { number: number; year: number; era: number };
  projects: Project[];
}

export interface DonateResult {
  balance: number;
  project: { id: number; progress: number; labour_required: number; progress_percent: number };
  given_this_year: number;
}
