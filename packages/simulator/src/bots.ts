import { type Rng, type Ruleset, type SkillDef, type YearCharacter, skillUsable } from "@civ/rules";

/**
 * The scripted players.
 *
 * Each bot chooses one action a year from what the Dashboard shows everyone:
 * last year's totals, never anyone's choice for this year. Four kinds:
 *
 * - prepared: reads the Dashboard. Takes up the next era's gateway skill while
 *   the civilization is short of it, otherwise a skill with room under its safe
 *   band (protector and producer skills first), leaves a skill that is over its
 *   band, works when food is short, eases off when the store is far too full,
 *   and rests when a risk indicator reads high.
 * - follower: copies the crowd. Takes up whatever most people hold, and the new
 *   era's skill most of all. Notices hunger and a glut less often.
 * - unprepared: always Work, never Learn.
 * - lazy: an unprepared bot that also misses many of its turns.
 */

export const BOT_TYPES = ["prepared", "follower", "unprepared", "lazy"] as const;
export type BotType = (typeof BOT_TYPES)[number];

export interface BotMix {
  /** How many people play in each world. */
  population: number;
  /** The chance any bot misses any one turn. */
  missedTurns: number;
  /** The chance a lazy bot misses a turn. */
  lazyMissedTurns: number;
  /** The share of each kind. They are scaled to add up to 1. */
  shares: Record<BotType, number>;
}

export class BotMixError extends Error {
  constructor(message: string) {
    super(`Invalid bot mix: ${message}`);
    this.name = "BotMixError";
  }
}

/** Checks a bots.json file, naming what is wrong with it. */
export function parseBotMix(candidate: unknown): BotMix {
  const input = (candidate ?? {}) as Partial<BotMix>;
  const number = (name: string, value: unknown, min: number, max: number): number => {
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      throw new BotMixError(`${name} must be a number from ${min} to ${max}`);
    }
    return value;
  };
  const population = number("population", input.population, 1, 100_000);
  if (!Number.isInteger(population)) throw new BotMixError("population must be a whole number");
  const shares = {} as Record<BotType, number>;
  const given = (input.shares ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(given)) {
    if (!BOT_TYPES.includes(key as BotType)) throw new BotMixError(`unknown bot type "${key}"`);
  }
  for (const type of BOT_TYPES)
    shares[type] = number(`shares.${type}`, given[type] ?? 0, 0, 1_000_000);
  const total = BOT_TYPES.reduce((sum, type) => sum + shares[type], 0);
  if (total <= 0) throw new BotMixError("shares must add up to more than 0");
  for (const type of BOT_TYPES) shares[type] /= total;
  return {
    population,
    missedTurns: number("missedTurns", input.missedTurns ?? 0, 0, 1),
    lazyMissedTurns: number("lazyMissedTurns", input.lazyMissedTurns ?? 0.5, 0, 1),
    shares,
  };
}

/** The mix used when no bots.json is given. */
export const DEFAULT_MIX: BotMix = {
  population: 400,
  missedTurns: 0.08,
  lazyMissedTurns: 0.5,
  shares: { prepared: 0.4, follower: 0.4, unprepared: 0.15, lazy: 0.05 },
};

/** What anyone can see before choosing. */
export interface Seen {
  year: number;
  era: number;
  /** Years of food in store for those now living. */
  reserveYears: number;
  share: (skillId: string) => number;
  /** A skill's safe band as judged this era. */
  bandMax: (skill: SkillDef) => number;
  /** The next era's gateway skill and the share it needs. */
  gateway: { skill: SkillDef; required: number } | null;
  knowledgeShort: boolean;
  /** Years until the present era has lasted its minimum. 0 once it has. */
  yearsToGo: number;
  /** True when one of last year's warning signs read high. */
  riskHigh: boolean;
}

/** How many years before an era can end a prepared bot starts moving to the next gateway skill. */
const GATEWAY_LEAD_YEARS = 20;

const pick = <T>(rng: Rng, entries: readonly (readonly [T, number])[]): T | null => {
  const total = entries.reduce((sum, [, weight]) => sum + Math.max(weight, 0), 0);
  if (total <= 0) return null;
  let at = rng.next() * total;
  for (const [value, weight] of entries) {
    at -= Math.max(weight, 0);
    if (at <= 0) return value;
  }
  return entries[entries.length - 1]![0];
};

/** The skill a bot would like to hold, or null to keep what it has. */
function wantedSkill(
  character: YearCharacter,
  type: "prepared" | "follower",
  seen: Seen,
  skills: readonly SkillDef[],
  rng: Rng,
): SkillDef | null {
  const held = skills.find((skill) => skill.id === character.skillId);
  const gateway = seen.gateway;
  // What can be learned now: this era's skills, and the next era's gateway.
  const open = skills.filter(
    (skill) =>
      !skill.isStarting &&
      skill.id !== character.skillId &&
      (skill.era === seen.era || skill.id === gateway?.skill.id),
  );
  if (open.length === 0) return null;
  const heldIsCurrent = !!held && (held.era === seen.era || held.id === gateway?.skill.id);
  const holdsGateway = !!gateway && held?.id === gateway.skill.id;

  if (type === "prepared") {
    const crowded = !!held && seen.share(held.id) > seen.bandMax(held);
    const gap = gateway ? gateway.required + 0.04 - seen.share(gateway.skill.id) : 0;
    // The next era is waiting on its gateway skill: the further short, the more who
    // move. Not while the era has decades still to run: its own skills keep it going
    // until then, and a prepared player does not abandon them early.
    const soon = Math.max(1 - seen.yearsToGo / GATEWAY_LEAD_YEARS, 0);
    if (gateway && !holdsGateway && gap > 0 && rng.chance(Math.min(gap * 4, 1) * soon)) {
      return gateway.skill;
    }
    // Otherwise stay put with a skill that still fits.
    if (heldIsCurrent && !(crowded && rng.chance(0.3))) return null;
    return pick(
      rng,
      open.map((skill) => {
        if (skill.id === gateway?.skill.id) return [skill, Math.max(gap, 0) * soon] as const;
        // Room left under its band: a skill near or over its limit is left alone.
        const room = seen.bandMax(skill) * 0.8 - seen.share(skill.id);
        const useful = skill.role === "protector" || skill.role === "producer" ? 1.5 : 1;
        const fed = skill.role === "producer" && seen.reserveYears < 1.5 ? 2 : 1;
        return [skill, Math.max(room, 0) * useful * fed] as const;
      }),
    );
  }
  // A follower moves on from an old skill sooner or later, is drawn to the new
  // thing while it does not have it, and otherwise rarely changes.
  const drawn = !!gateway && !holdsGateway && rng.chance(0.1);
  if (heldIsCurrent && !drawn && !rng.chance(0.02)) return null;
  if (held && !heldIsCurrent && !drawn && !rng.chance(0.3)) return null;
  return pick(
    rng,
    open.map((skill) => {
      const novelty = skill.id === gateway?.skill.id ? 2 : 1;
      return [skill, (seen.share(skill.id) + 0.03) * novelty] as const;
    }),
  );
}

/** One bot's turn. */
export function chooseTurn(
  character: YearCharacter,
  type: BotType,
  seen: Seen,
  skills: readonly SkillDef[],
  mix: BotMix,
  ruleset: Ruleset,
  rng: Rng,
): YearCharacter {
  const base = { ...character, learn: null, targetRegionId: null, targetProjectId: null };
  const missing = type === "lazy" ? mix.lazyMissedTurns : mix.missedTurns;
  if (rng.chance(missing)) return { ...base, action: ruleset.turn.defaultAction, submitted: false };
  const turn = (action: YearCharacter["action"]): YearCharacter => ({
    ...base,
    action,
    submitted: true,
  });
  if (type === "unprepared" || type === "lazy") return turn("work");

  const prepared = type === "prepared";
  // Hunger comes first for those who look; the others notice less often.
  if (seen.reserveYears < 1 && rng.chance(prepared ? 0.95 : 0.6)) return turn("work");
  // A die-off is brewing: resting lowers a bot's own risk.
  if (prepared && seen.riskHigh && rng.chance(0.35)) return turn("rest");

  if (seen.year >= (character.learnFromYear ?? 0)) {
    const wanted = wantedSkill(character, type, seen, skills, rng);
    if (wanted && character.gold >= wanted.cost && skillUsable(wanted, seen.era)) {
      return { ...turn("learn"), learn: { skillId: wanted.id, mode: "learn" } };
    }
    // With gold to spare and a skill worth keeping, get better at it.
    const held = skills.find((skill) => skill.id === character.skillId);
    const price = held?.upgradeCosts[(character.skillLevel ?? 1) - 1];
    if (!wanted && held && !held.isStarting && price !== undefined && character.gold >= price) {
      if (rng.chance(0.5))
        return { ...turn("learn"), learn: { skillId: held.id, mode: "upgrade" } };
    }
  }
  // A store far beyond need is a warning on the Dashboard too: ease off the fields.
  if (seen.reserveYears > 3 && rng.chance(prepared ? 0.75 : 0.3)) {
    return turn(rng.chance(0.6) ? "explore" : "rest");
  }
  const exploring = prepared ? (seen.knowledgeShort ? 0.25 : 0.08) : 0.12;
  if (rng.chance(exploring)) return turn("explore");
  if (rng.chance(0.03)) return turn("rest");
  return turn("work");
}
