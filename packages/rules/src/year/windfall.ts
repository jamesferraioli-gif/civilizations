import { eraOf, lastEra } from "../eras/table";
import type { GoldEntry } from "../gold";
import type { Rng } from "../rng";
import { type Ruleset, WINDFALL_TYPES } from "../ruleset/schema";
import { worldScale } from "./births";
import { type ModifierValues, withModifier } from "./modifiers";
import type { YearStepHandler } from "./pipeline";
import { type YearState, livingCharacters, withSummary } from "./state";

/**
 * Windfalls: strokes of good fortune no player can cause.
 *
 * Every year there is a small chance of one, rolled on its own, apart from the
 * cataclysm roll: a year can bring both, either or neither, and adding
 * windfalls to the game changed no cataclysm that was ever going to strike.
 *
 *   Bumper harvest   all food grown up by half, for one year
 *   Mild decade      attrition die-offs smaller, for ten years
 *   Great discovery  knowledge jumps once toward the next era
 *   Baby boom        births doubled for three years
 *   Rich find        gold for everyone alive, once
 *   Golden age       five years of double knowledge and extra gold for workers
 *
 * A lasting windfall starts the year after it comes: this year's food, births
 * and die-offs were already decided when it was rolled. Good fortune is not
 * always good: a bumper harvest or a baby boom can push a civilization past
 * what it can keep up, which is one of the things attrition looks for.
 */

export type WindfallType = (typeof WINDFALL_TYPES)[number];

export const WINDFALL_NAMES: Record<WindfallType, string> = {
  bumper_harvest: "Bumper harvest",
  mild_decade: "Mild decade",
  great_discovery: "Great discovery",
  baby_boom: "Baby boom",
  rich_find: "Rich find",
  golden_age: "Golden age",
};

/** The name of the step, and so of its random streams: "windfall.roll", "windfall.type". */
export const WINDFALL_STEP = "windfall";

/** The daily roll: true when a windfall comes this year. */
export function rollWindfall(rng: Rng, ruleset: Ruleset): boolean {
  return rng.chance(ruleset.windfall.dailyChance);
}

/**
 * Which windfall, by the ruleset's weights. One number is always drawn. A
 * type left out of `allowed` cannot come (a rich find, before gold exists).
 */
export function pickWindfallType(
  rng: Rng,
  ruleset: Ruleset,
  allowed: readonly WindfallType[] = WINDFALL_TYPES,
): WindfallType | null {
  const pick = rng.next();
  const { weights } = ruleset.windfall;
  const possible = WINDFALL_TYPES.filter((type) => allowed.includes(type) && weights[type] > 0);
  const total = possible.reduce((sum, type) => sum + weights[type], 0);
  if (possible.length === 0 || total <= 0) return null;
  let left = pick * total;
  for (const type of possible) {
    left -= weights[type];
    if (left < 0) return type;
  }
  return possible[possible.length - 1]!;
}

/** How long a windfall lasts, in years after the one it comes in. 0: it happens once, at once. */
export function windfallYears(type: WindfallType, ruleset: Ruleset): number {
  const { bumperHarvest, mildDecade, babyBoom, goldenAge } = ruleset.windfall;
  const years: Partial<Record<WindfallType, number>> = {
    bumper_harvest: bumperHarvest.years,
    mild_decade: mildDecade.years,
    baby_boom: babyBoom.years,
    golden_age: goldenAge.years,
  };
  return years[type] ?? 0;
}

/** What a lasting windfall changes while it lasts. Empty for one that happens once. */
export function windfallValues(type: WindfallType, ruleset: Ruleset): ModifierValues {
  const { bumperHarvest, mildDecade, babyBoom, goldenAge } = ruleset.windfall;
  const values: Partial<Record<WindfallType, ModifierValues>> = {
    bumper_harvest: { foodOutput: bumperHarvest.foodMultiplier },
    mild_decade: { attritionToll: mildDecade.attritionMultiplier },
    baby_boom: { births: babyBoom.birthMultiplier },
    golden_age: { knowledge: goldenAge.knowledgeMultiplier, workGold: goldenAge.workGold },
  };
  return values[type] ?? {};
}

/** The windfalls that can come in an era: those that pay gold wait until gold exists. */
export function windfallsPossible(era: number, ruleset: Ruleset): WindfallType[] {
  const paid = era >= ruleset.gold.paidFromEra;
  return WINDFALL_TYPES.filter((type) => paid || type !== "rich_find");
}

export const windfall: YearStepHandler = {
  name: WINDFALL_STEP,
  run(state, { ruleset, stream }): YearState {
    const { year, era } = state.world;
    // Both streams are drawn every year, so a replay rolls the same either way.
    const comes = rollWindfall(stream("roll"), ruleset);
    const type = pickWindfallType(stream("type"), ruleset, windfallsPossible(era, ruleset));
    const living = livingCharacters(state);
    if (!comes || !type || living.length === 0) return { ...state, windfall: null };

    const years = windfallYears(type, ruleset);
    const endsYear = year + years;
    const published = { type, name: WINDFALL_NAMES[type], year, endsYear };

    if (years > 0) {
      const next = withModifier(state, {
        source: "windfall",
        type,
        fromYear: year,
        endsYear,
        values: windfallValues(type, ruleset),
      });
      // One of the same kind is still running: this one changes nothing.
      if (next === state) return { ...state, windfall: null };
      return withSummary({ ...next, windfall: { type, endsYear } }, "windfall", published);
    }

    if (type === "great_discovery") {
      // A share of what the next era asks for. In the last era, of what this one asked.
      const target = eraOf(state, Math.min(era + 1, lastEra(state))).knowledgeTarget;
      // Never nothing: the least a great discovery is worth is one.
      const jump = Math.max(
        Math.round(
          target *
            worldScale(ruleset, state.world.sizedFor) *
            ruleset.windfall.greatDiscovery.targetShare,
        ),
        1,
      );
      return withSummary(
        {
          ...state,
          windfall: { type, endsYear },
          world: { ...state.world, knowledge: state.world.knowledge + jump },
        },
        "windfall",
        { ...published, knowledge: jump },
      );
    }

    // Rich find: gold for everyone alive, once, through the ledger.
    const { gold } = ruleset.windfall.richFind;
    const entries: GoldEntry[] =
      gold > 0
        ? living.map((character) => ({
            characterId: character.id,
            amount: gold,
            reason: "rich_find",
          }))
        : [];
    return withSummary(
      {
        ...state,
        windfall: { type, endsYear },
        characters: state.characters.map((character) =>
          character.alive && gold > 0 ? { ...character, gold: character.gold + gold } : character,
        ),
        goldEntries: [...(state.goldEntries ?? []), ...entries],
      },
      "windfall",
      { ...published, gold, paid: entries.length },
    );
  },
};
