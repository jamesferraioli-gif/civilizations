import { createHash } from "node:crypto";
import {
  ERA_TABLE,
  type EraDef,
  type Ruleset,
  SKILL_CATALOGUE,
  type SkillDef,
  parseRuleset,
} from "@civ/rules";
import type { BotMix } from "./bots";

/** Everything a batch of worlds is played with. Plain data, so it can cross threads. */
export interface Setup {
  ruleset: Ruleset;
  mix: BotMix;
  years: number;
  skills: readonly SkillDef[];
  eras: readonly EraDef[];
}

export function defaultSetup(ruleset: Ruleset, mix: BotMix, years: number): Setup {
  return { ruleset, mix, years, skills: SKILL_CATALOGUE, eras: ERA_TABLE };
}

/**
 * Parameters that are not in the ruleset but shape how the game feels, so the
 * sweep can vary them: every die-off's size, and what every skill costs.
 */
export const VIRTUAL_PARAMS = ["sim.dieOffScale", "sim.skillCostScale"] as const;

const clampShare = (value: number) => Math.min(Math.max(value, 0), 1);

/** A copy of the setup with one parameter changed. The original is untouched. */
export function withParam(setup: Setup, path: string, value: number): Setup {
  if (path === "sim.dieOffScale") {
    const a = setup.ruleset.attrition;
    return {
      ...setup,
      ruleset: parseRuleset({
        ...setup.ruleset,
        attrition: {
          ...a,
          transitionTollMin: clampShare(a.transitionTollMin * value),
          transitionTollMax: clampShare(a.transitionTollMax * value),
          otherTollMin: clampShare(a.otherTollMin * value),
          otherTollMax: clampShare(a.otherTollMax * value),
          spaceTransitionTollMin: clampShare(a.spaceTransitionTollMin * value),
          spaceTransitionTollMax: clampShare(a.spaceTransitionTollMax * value),
        },
      }),
      eras: setup.eras.map((era) => ({
        ...era,
        transitionSizeMin: clampShare(era.transitionSizeMin * value),
        transitionSizeMax: clampShare(era.transitionSizeMax * value),
      })),
    };
  }
  if (path === "sim.skillCostScale") {
    return {
      ...setup,
      skills: setup.skills.map((skill) => ({
        ...skill,
        cost: Math.round(skill.cost * value),
        upgradeCosts: skill.upgradeCosts.map((cost) => Math.round(cost * value)),
      })),
    };
  }
  const copy = structuredClone(setup.ruleset) as unknown as Record<string, unknown>;
  const keys = path.split(".");
  const last = keys.pop()!;
  let branch: Record<string, unknown> = copy;
  for (const key of keys) {
    const next = branch[key];
    if (!next || typeof next !== "object") throw new Error(`No ruleset parameter "${path}"`);
    branch = next as Record<string, unknown>;
  }
  if (typeof branch[last] !== "number") throw new Error(`No numeric ruleset parameter "${path}"`);
  branch[last] = value;
  // Validated like any ruleset: a value the game would refuse is refused here.
  return { ...setup, ruleset: parseRuleset(copy) };
}

/**
 * The no-regression control: nothing kills but hunger, nothing strikes, no
 * world can collapse or break, and every bot is prepared. It shows how long the
 * eras take when nothing goes wrong, which is what the era minimums are for.
 */
export function controlSetup(setup: Setup): Setup {
  const none = { baseChance: 0, growth: 0, maxChance: 0 };
  const { ruleset } = setup;
  return {
    ...setup,
    mix: {
      ...setup.mix,
      missedTurns: 0,
      shares: { prepared: 1, follower: 0, unprepared: 0, lazy: 0 },
    },
    ruleset: parseRuleset({
      ...ruleset,
      cataclysm: { ...ruleset.cataclysm, dailyChance: 0 },
      risk: { ...ruleset.risk, sicknessBaseChance: 0 },
      collapse: { ...ruleset.collapse, baseShare: 0, sharePerEra: 0 },
      politics: { ...ruleset.politics, snapsFromEra: ruleset.collapse.windowYears * 1000 },
      attrition: {
        ...ruleset.attrition,
        triggers: {
          era_transition: none,
          skill_out_of_band: none,
          food_shortage_or_surplus: none,
          density: none,
          low_stability: none,
        },
      },
      eras: {
        ...ruleset.eras,
        transition: {
          ...ruleset.eras.transition,
          firstYear: 100_000,
          certainFromYear: 100_001,
        },
      },
    }),
  };
}

/** Sorted keys all the way down, so the same data always hashes the same. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export const hashOf = (value: unknown): string =>
  createHash("sha256").update(canonical(value)).digest("hex").slice(0, 12);

/** The rules the worlds were played by: the era table and skill catalogue in this build. */
export const engineVersion = (setup: Setup): string =>
  hashOf({ eras: setup.eras, skills: setup.skills });
