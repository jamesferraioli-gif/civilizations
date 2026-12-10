/** Shapes of the world endpoints. The API is the single source of truth for all of it. */

export interface YearTotals {
  year: number;
  resolved_at: string;
  population_start: number;
  births: number;
  deaths: number;
  population_end: number;
  deaths_by_cause: Record<string, number>;
}

/** GET /api/world/dashboard. Public: totals only. */
export interface Dashboard {
  server_now: string;
  world: { number: number; year: number; era: number };
  deadline_at: string;
  resolving: boolean;
  population: { living: number; cap: number };
  queue: { length: number };
  regions: { id: number; name: string; terrain: string; capacity: number; population: number }[];
  last_year: YearTotals | null;
  history: { year: number; population_end: number; births: number; deaths: number }[];
}

/** GET /api/me/queue. */
export interface QueueStanding {
  server_now: string;
  world: { number: number; year: number; era: number };
  deadline_at: string;
  resolving: boolean;
  lineage: { name: string };
  queue: {
    position: number;
    length: number;
    joined_at: string;
    projected_birth_year: number | null;
    years_to_wait: number | null;
    is_estimate: true;
  };
  population: { living: number; cap: number };
  last_life: {
    born_year: number;
    died_year: number;
    cause_of_death: string;
    years_lived: number;
  } | null;
}

/** GET /api/me/review. */
export interface YearReview {
  year: number;
  world: { number: number; current_year: number };
  you:
    | {
        outcome: "lived" | "died";
        action: { action_type: string; label: string };
        submitted: boolean;
        missed_turn: boolean;
        gold_earned: number;
        cause_of_death: string | null;
        age: number;
      }
    | { outcome: "born" | "waiting" | "not_playing" };
  world_year: YearTotals;
  previous_year: number | null;
  next_year: number | null;
}

/** "famine" -> "Famine", "old_age" -> "Old age". */
export function causeLabel(cause: string): string {
  const words = cause.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

/** "2 of famine, 1 of sickness", largest first. Empty when nobody died. */
export function deathsByCauseText(causes: Record<string, number>): string {
  return Object.entries(causes)
    .sort(([, a], [, b]) => b - a)
    .map(([cause, count]) => `${count} of ${cause.replace(/_/g, " ")}`)
    .join(", ");
}
