/** The shape of GET /api/me/turn. The API is the single source of truth for all of it. */

export type ActionType = "work" | "explore" | "build" | "rest" | "learn" | "migrate";
export type DilemmaAnswer = "a" | "b";

export interface TurnActionOption {
  action_type: ActionType;
  label: string;
  effect: string;
  risk_note: string;
  /** What the action does to the food store, in words. */
  food_note?: string;
  enabled: boolean;
  reason: string | null;
}

export interface SubmittedAction {
  action_type: ActionType;
  label: string;
  dilemma_answer: DilemmaAnswer | null;
  target_project_id: number | null;
  target_region_id: number | null;
  /** For Learn: the skill it is aimed at, and whether it learns or upgrades. */
  target_skill_id?: string | null;
  learn_mode?: LearnMode | null;
  submitted_at: string;
  updated_at: string;
}

export interface TurnSituation {
  id: number;
  kind: "event" | "condition" | "dilemma";
  title?: string;
  description?: string;
  /** Labels of a dilemma's two answers. */
  options?: { a: string; b: string };
}

export type LearnMode = "learn" | "upgrade";

/** One of a life's three personal goals. */
export interface TurnGoal {
  id: string;
  description: string;
  /** survive_years, survive_die_off, make_discovery, contribute_finished_project or gateway_first_n. */
  type: string;
  progress: number;
  target: number;
  completed: boolean;
  completed_year: number | null;
  /** In the year in review: true when that year completed it. */
  completed_this_year?: boolean;
}

/** What Learn could be aimed at: decided by the server, shown as it is. */
export interface LearnOption {
  skill_id: string;
  mode: LearnMode;
  cost: number | null;
  level: number | null;
  enabled: boolean;
  code: string | null;
  reason: string | null;
}

export interface Turn {
  server_now: string;
  world: { year: number; era: number };
  deadline_at: string;
  resolving: boolean;
  lineage: { name: string };
  character: {
    id: number;
    born_year: number;
    age: number;
    region: { id: number; name: string };
    gold: number;
    missed_turns: number;
    can_learn_from_year: number;
    skill?: { id?: string; name: string; role?: string; level: number } | null;
  };
  missed_turn_multiplier: number;
  briefing_seen: boolean;
  goals: TurnGoal[];
  default_action: ActionType;
  default_action_label: string;
  action: SubmittedAction | null;
  situation: TurnSituation | null;
  actions: TurnActionOption[];
  learn_options?: LearnOption[];
  migrate_targets: { id: number; name: string }[];
}

export interface ActionRequest {
  action_type: ActionType;
  target_region_id?: number | null;
  target_project_id?: number | null;
  target_skill_id?: string | null;
  learn_mode?: LearnMode | null;
  dilemma_answer?: DilemmaAnswer | null;
}

const ERA_NAMES: Record<number, string> = {
  1: "Stone Age",
  2: "Agricultural era",
  3: "Bronze Age",
  4: "Iron Age",
  5: "Classical era",
  6: "Medieval era",
  7: "Renaissance",
  8: "Industrial era",
  9: "Modern era",
  10: "Information era",
  11: "Present",
  12: "Near Future",
  13: "Interplanetary era",
  14: "Solar era",
  15: "Interstellar era",
};

export function eraName(era: number): string {
  return ERA_NAMES[era] ?? `Era ${era}`;
}
