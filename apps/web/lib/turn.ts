/** The shape of GET /api/me/turn. The API is the single source of truth for all of it. */

export type ActionType = "work" | "explore" | "build" | "rest" | "learn" | "migrate";
export type DilemmaAnswer = "a" | "b";

export interface TurnActionOption {
  action_type: ActionType;
  label: string;
  effect: string;
  risk_note: string;
  enabled: boolean;
  reason: string | null;
}

export interface SubmittedAction {
  action_type: ActionType;
  label: string;
  dilemma_answer: DilemmaAnswer | null;
  target_project_id: number | null;
  target_region_id: number | null;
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

export interface TurnGoal {
  id: number;
  title: string;
  progress: number;
  target: number;
  completed?: boolean;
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
    skill?: { name: string; level: number } | null;
  };
  missed_turn_multiplier: number;
  briefing_seen: boolean;
  goals: TurnGoal[];
  default_action: ActionType;
  default_action_label: string;
  action: SubmittedAction | null;
  situation: TurnSituation | null;
  actions: TurnActionOption[];
  migrate_targets: { id: number; name: string }[];
}

export interface ActionRequest {
  action_type: ActionType;
  target_region_id?: number | null;
  target_project_id?: number | null;
  dilemma_answer?: DilemmaAnswer | null;
}

const ERA_NAMES: Record<number, string> = { 1: "Stone Age" };

export function eraName(era: number): string {
  return ERA_NAMES[era] ?? `Era ${era}`;
}
