/** The shapes of the skill, adoption and lineage endpoints. The API is the source of truth. */

export type SkillRole = "producer" | "builder" | "organiser" | "protector";

/** One skill of GET /api/skills. Public. */
export interface Skill {
  id: string;
  name: string;
  era: number;
  role: SkillRole;
  cost: number;
  upgrade_costs: number[];
  output: { food: number; labour: number; discovery: number; per_level: number };
  resilience: { base: number; per_level: number };
  risk_tags: string[];
  safe_band_min: number;
  safe_band_max: number;
  is_gateway: boolean;
  is_starting: boolean;
  /** False for a skill from an era the civilization does not hold: it does nothing until then. */
  active?: boolean;
}

/** GET /api/world/adoption. Public. */
export interface Adoption {
  year: number | null;
  era: number;
  skills: {
    skill_id: string;
    name: string;
    role: SkillRole;
    era: number;
    share: number;
    band_min: number;
    band_max: number;
    status: "below" | "inside" | "above";
    judged: boolean;
    indicator: string;
  }[];
}

/** What anyone may see of a lineage. It has no gold, action or dilemma answer, by construction. */
export interface PublicLineage {
  name: string;
  record: {
    lives: number;
    longest_life: number;
    eras_witnessed: number;
    die_offs_survived: number;
    goals_completed: number;
    discoveries: number;
    projects_contributed: number;
  };
  titles: { title: string; earned_year: number }[];
  character: {
    region: string;
    skill: { name: string; role: string } | null;
    skill_level: number;
    born_year: number;
    years_lived: number;
  } | null;
}

/** GET /api/me/lineage. */
export interface LineageProfile {
  card: PublicLineage;
  private: { gold: number | null };
  records: { longest_life_ever: { name: string; years: number } | null };
}

export const ROLE_LABELS: Record<SkillRole, string> = {
  producer: "Producer",
  builder: "Builder",
  organiser: "Organiser",
  protector: "Protector",
};

export const ROLE_NOTES: Record<SkillRole, string> = {
  producer: "Feeds people. Too many of one kind and a single failure starves everyone.",
  builder: "Builds and maintains. Too many and too few are producing.",
  organiser: "Holds the civilization together. Too many and it turns to bureaucracy and bubbles.",
  protector: "Reduces losses when things go wrong. It costs output.",
};

export const gold = (amount: number) => (amount === 0 ? "Free" : `${amount} gold`);
export const percent = (share: number) => `${Math.round(share * 100)}%`;

const GOLD_REASONS: Record<string, string> = {
  daily: "for the year survived",
  discovery: "for a discovery",
  goal: "for a goal completed",
  deficit_work: "for working through a food shortage",
  common_good: "for choosing the common good",
  rich_find: "from a rich find",
  golden_age: "for working in a golden age",
  learn_spend: "spent on learning",
  donation: "given to a project",
  destroyed: "lost at death",
};

/** "+1 for the year survived", "-5 spent on learning". */
export function goldLine(entry: { reason: string; amount: number }): string {
  const sign = entry.amount > 0 ? "+" : "−";
  return `${sign}${Math.abs(entry.amount)} ${GOLD_REASONS[entry.reason] ?? entry.reason.replace(/_/g, " ")}`;
}
