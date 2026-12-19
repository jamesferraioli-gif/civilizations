import { combinedModifiers } from "./year/modifiers";
import { politicalEffects } from "./politics/structures";
import type { Rng } from "./rng";
import type { Ruleset } from "./ruleset/schema";
import { indexSkills } from "./skills/effects";
import { checkLearn } from "./skills/learn";
import type { YearStepHandler } from "./year/pipeline";
import { type YearCharacter, type YearLearned, type YearState, withSummary } from "./year/state";

/**
 * Gold: every movement is an entry in a ledger, and a character's balance is
 * the sum of their entries.
 *
 * Gold is earned only by those still alive when the year closes, only once the
 * civilization has left the Stone Age, and never in a year spent resting. It
 * cannot be given to anyone. It is destroyed when its owner dies.
 */

export const GOLD_REASONS = [
  /** A year survived. */
  "daily",
  /** A discovery made by exploring. */
  "discovery",
  /** A personal goal completed. */
  "goal",
  /** Worked in a year when less food was grown than was needed. */
  "deficit_work",
  /** Answered a dilemma for the common good, and that side carried. */
  "common_good",
  /** A rich find: paid once to everyone alive. */
  "rich_find",
  /** A golden age: extra for a year of anything but resting or learning. */
  "golden_age",
  /** Spent on learning or upgrading a skill. */
  "learn_spend",
  /** Given to a shared project. */
  "donation",
  /** Lost on death. */
  "destroyed",
] as const;
export type GoldReason = (typeof GOLD_REASONS)[number];

export interface GoldEntry {
  characterId: number;
  /** Positive for gold gained, negative for gold spent or lost. Never 0. */
  amount: number;
  reason: GoldReason;
}

/**
 * True when the year grew less food than it needed. The same test the year in
 * review uses for "Less food was grown than eaten", so a bonus for working
 * through a deficit is only ever paid in a year players could see was short.
 */
export function foodDeficit(state: YearState): boolean {
  const food = (
    state.summary.tally as
      { food?: { produced?: number; consumed?: number; effortCost?: number } } | undefined
  )?.food;
  if (!food) return false;
  return (food.produced ?? 0) < (food.consumed ?? 0) + (food.effortCost ?? 0);
}

/** What a year can pay one character for. */
export interface EarningsContext {
  /** False before the era in which gold begins: nothing is paid at all. */
  earning: boolean;
  deficit: boolean;
  /** Discoveries this character made this year. */
  discoveries: number;
  /** Goals this character completed this year. */
  goalsCompleted: number;
  /** The dilemma's common-good answer, if that side carried. Null otherwise. */
  commonGoodCarried: "a" | "b" | null;
  /** Extra gold for the year's work while a golden age lasts. Missing: none. */
  goldenAgePay?: number;
}

/**
 * What one character earns for the year. Pure. The dead earn nothing. A year
 * spent resting earns nothing for the year and no bonus; a goal completed in it
 * is still paid, because a goal is completed once and could not be paid later.
 * A missed turn's default Work counts as Work.
 */
export function computeEarnings(
  character: Pick<YearCharacter, "id" | "alive" | "action" | "dilemmaAnswer">,
  context: EarningsContext,
  ruleset: Ruleset,
): GoldEntry[] {
  if (!context.earning || !character.alive) return [];
  const { survivorPay, discoveryPay, goalPay, deficitWorkPay, commonGoodPay } = ruleset.gold;
  const rested = character.action === "rest";
  const amounts: [GoldEntry["reason"], number][] = [
    ["daily", rested ? 0 : survivorPay],
    ["discovery", rested ? 0 : context.discoveries * discoveryPay],
    ["goal", context.goalsCompleted * goalPay],
    ["deficit_work", character.action === "work" && context.deficit ? deficitWorkPay : 0],
    [
      "common_good",
      !rested &&
      context.commonGoodCarried !== null &&
      character.dilemmaAnswer === context.commonGoodCarried
        ? commonGoodPay
        : 0,
    ],
    // A golden age pays for work: not for a year of rest, nor one spent learning.
    ["golden_age", rested || character.action === "learn" ? 0 : (context.goldenAgePay ?? 0)],
  ];
  return amounts
    .filter(([, amount]) => amount > 0)
    .map(([reason, amount]) => ({ characterId: character.id, amount, reason }));
}

/**
 * Applies this year's Learn actions, for those still alive when the year
 * closes. The gold is taken now, not when the action was chosen. A learner who
 * no longer qualifies (or who died) learns nothing and pays nothing.
 */
export const learning: YearStepHandler = {
  name: "learning",
  run(state, { ruleset }) {
    const skills = indexSkills(state.skills);
    if (skills.size === 0) return state;
    const { year, era } = state.world;
    const learned: YearLearned[] = [];
    const entries: GoldEntry[] = [];

    const characters = state.characters.map((character) => {
      if (!character.alive || character.action !== "learn" || !character.learn) return character;
      const check = checkLearn(
        {
          learnFromYear: character.learnFromYear ?? 0,
          gold: character.gold,
          skillId: character.skillId ?? null,
          skillLevel: character.skillLevel ?? 0,
        },
        skills.get(character.learn.skillId),
        character.learn.mode,
        { year, era },
        ruleset,
      );
      if (!check.ok) return character;
      learned.push({
        characterId: character.id,
        lineageId: character.lineageId,
        skillId: check.skillId,
        mode: character.learn.mode,
        level: check.level,
        cost: check.cost,
      });
      if (check.cost > 0) {
        entries.push({ characterId: character.id, amount: -check.cost, reason: "learn_spend" });
      }
      return {
        ...character,
        gold: character.gold - check.cost,
        skillId: check.skillId,
        skillLevel: check.level,
        // When a skill is first taken up: how synchronised an era's arrival was is read from it.
        skillSinceYear: check.level === 1 ? state.world.year : character.skillSinceYear,
      };
    });

    // Published: how many learned each skill. Shares of skills are public anyway.
    const bySkill: Record<string, number> = {};
    for (const entry of learned) {
      if (entry.mode === "learn") bySkill[entry.skillId] = (bySkill[entry.skillId] ?? 0) + 1;
    }
    return withSummary(
      {
        ...state,
        characters,
        learned,
        goldEntries: [...(state.goldEntries ?? []), ...entries],
      },
      "learning",
      {
        learned: bySkill,
        upgrades: learned.filter((entry) => entry.mode === "upgrade").length,
      },
    );
  },
};

/**
 * Pays the survivors and destroys the gold of the dead. Runs last, after the
 * final death of the year, so nobody is paid and then killed.
 */
/**
 * The year's pay multiplied by a factor, kept whole: the fraction left over is
 * paid as one coin with that chance. Only the pay for the year survived is
 * scaled; a discovery or a goal is worth what it always is.
 */
export function scalePay(entries: readonly GoldEntry[], factor: number, rng: Rng): GoldEntry[] {
  return entries.flatMap((entry) => {
    if (entry.reason !== "daily") return [entry];
    const exact = Math.max(entry.amount * factor, 0);
    const whole = Math.floor(exact);
    const amount = whole + (rng.chance(exact - whole) ? 1 : 0);
    return amount > 0 ? [{ ...entry, amount }] : [];
  });
}

export const payGold: YearStepHandler = {
  name: "payGold",
  run(state, { ruleset, stream }) {
    const { survivorPay, paidFromEra } = ruleset.gold;
    const politics = politicalEffects(state, ruleset);
    const earning = state.world.era >= paidFromEra;
    const deficit = foodDeficit(state);
    const commonGoodCarried =
      state.dilemma && state.dilemma.carried === state.dilemma.commonGood
        ? state.dilemma.commonGood
        : null;
    const goldenAgePay = combinedModifiers(state).workGold;
    const count = (ids: Iterable<number>) => {
      const counts = new Map<number, number>();
      for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
      return counts;
    };
    const discoveries = count((state.discoveries ?? []).map((entry) => entry.characterId));
    const goalsCompleted = count(
      (state.goalUpdates ?? []).filter((update) => update.completed).map((u) => u.characterId),
    );

    const entries: GoldEntry[] = [];
    const totals: Partial<Record<GoldEntry["reason"], number>> = {};
    let paid = 0;
    const characters = state.characters.map((character) => {
      if (!character.alive) {
        // Everything they had is gone, and the ledger says so.
        if (character.gold <= 0) return character;
        entries.push({ characterId: character.id, amount: -character.gold, reason: "destroyed" });
        return { ...character, gold: 0 };
      }
      const base = computeEarnings(
        character,
        {
          earning,
          deficit,
          discoveries: discoveries.get(character.id) ?? 0,
          goalsCompleted: goalsCompleted.get(character.id) ?? 0,
          commonGoodCarried,
          goldenAgePay,
        },
        ruleset,
      );
      // The political structure can raise or lower the year's pay. Gold is whole,
      // so a part of a coin is settled by the character's own roll.
      const upgrades = Math.max((character.skillLevel ?? 0) - 1, 0);
      const payFactor = politics.goldPay * (1 + politics.goldPerLevel * upgrades);
      const earned =
        payFactor === 1 ? base : scalePay(base, payFactor, stream(`pay.${character.id}`));
      if (earned.length === 0) return character;
      let sum = 0;
      for (const entry of earned) {
        sum += entry.amount;
        totals[entry.reason] = (totals[entry.reason] ?? 0) + entry.amount;
        if (entry.reason === "daily") paid++;
      }
      entries.push(...earned);
      return { ...character, gold: character.gold + sum };
    });

    return withSummary(
      { ...state, characters, goldEntries: [...(state.goldEntries ?? []), ...entries] },
      "gold",
      {
        paidCharacters: paid,
        perCharacter: earning ? survivorPay : 0,
        total: Object.values(totals).reduce((total, amount) => total + (amount ?? 0), 0),
        byReason: totals,
      },
    );
  },
};
