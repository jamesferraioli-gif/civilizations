import type { Ruleset } from "../ruleset/schema";
import { roundFood } from "../year/tally";
import { withModifier } from "../year/modifiers";
import type { YearStepHandler } from "../year/pipeline";
import { type YearState, livingCharacters, withSummary } from "../year/state";
import type { DilemmaEffect, DilemmaSide, DilemmaSideEffect } from "./schema";

/**
 * Resolving a dilemma.
 *
 * Everyone alive may answer, blind, alongside their action. When the year
 * resolves the answers are counted, and each side's effect happens in
 * proportion to the share who chose it: if seven in ten welcome the strangers,
 * seven tenths of what welcoming does comes to pass, and three tenths of what
 * turning them away does.
 *
 * Only answers count. Someone who gave none is not counted for either side.
 * The larger side has carried; a tie, or a year nobody answered, carries
 * nothing. Only counts are ever read here: never who answered what.
 */

export interface DilemmaResolution {
  /** How many chose each answer. */
  counts: Record<DilemmaSide, number>;
  /** Each answer's share of those who answered. Both 0 when nobody did. */
  shares: Record<DilemmaSide, number>;
  /** The side more chose. Null for a tie or no answers. */
  carried: DilemmaSide | null;
  /** True when the side that carried was the one for the common good. */
  commonGoodCarried: boolean;
  /** Both sides' effects, each scaled by its share and added together. */
  effects: Required<DilemmaSideEffect>;
  /** How many years the lasting effects last. */
  years: number;
}

const scaled = (effect: DilemmaSideEffect, share: number): Required<DilemmaSideEffect> => ({
  popCapDelta: (effect.popCapDelta ?? 0) * share,
  plagueRiskDelta: (effect.plagueRiskDelta ?? 0) * share,
  foodDelta: (effect.foodDelta ?? 0) * share,
  stabilityDelta: (effect.stabilityDelta ?? 0) * share,
});

/**
 * The outcome of a dilemma from its two counts. Pure.
 *
 * Scaling is linear in the share: an effect at full strength when everyone who
 * answers chooses its side, at none when nobody does.
 */
export function resolveDilemma(
  effect: DilemmaEffect,
  countsA: number,
  countsB: number,
  ruleset: Ruleset,
): DilemmaResolution {
  const a = Math.max(countsA, 0);
  const b = Math.max(countsB, 0);
  const answered = a + b;
  const shares = { a: answered > 0 ? a / answered : 0, b: answered > 0 ? b / answered : 0 };
  const carried: DilemmaSide | null = a > b ? "a" : b > a ? "b" : null;
  const fromA = scaled(effect.a, shares.a);
  const fromB = scaled(effect.b, shares.b);
  return {
    counts: { a, b },
    shares,
    carried,
    commonGoodCarried: carried !== null && carried === effect.commonGood,
    effects: {
      popCapDelta: fromA.popCapDelta + fromB.popCapDelta,
      plagueRiskDelta: fromA.plagueRiskDelta + fromB.plagueRiskDelta,
      foodDelta: fromA.foodDelta + fromB.foodDelta,
      stabilityDelta: fromA.stabilityDelta + fromB.stabilityDelta,
    },
    years: effect.years ?? ruleset.dilemma.effectYears,
  };
}

/** What is published about a resolved dilemma: counts and shares, never who. */
export interface DilemmaSplit {
  counts: Record<DilemmaSide, number>;
  shares: Record<DilemmaSide, number>;
  carried: DilemmaSide | null;
  commonGood: DilemmaSide;
  commonGoodCarried: boolean;
  /** True when those who chose the common good were paid for it: it carried, in an era that has gold. */
  goldPaid?: boolean;
}

/**
 * The step: counts this year's answers and applies the outcome.
 *
 * It runs straight after the tally. Food and stability change at once. A
 * change to the population cap or to the risk of disease is kept as a lasting
 * effect, from next year, for as long as the card says.
 */
export const dilemma: YearStepHandler = {
  name: "dilemma",
  run(state, { ruleset }): YearState {
    const effect = state.situation?.kind === "dilemma" ? state.situation.dilemmaEffect : undefined;
    if (!state.situation || !effect) return state;

    const living = livingCharacters(state);
    const count = (side: DilemmaSide) =>
      living.filter((character) => character.dilemmaAnswer === side).length;
    const outcome = resolveDilemma(effect, count("a"), count("b"), ruleset);
    const { year, stability } = state.world;

    // Food at once: years of eating, shared out by where people live.
    const perPerson = outcome.effects.foodDelta * ruleset.stoneAge.foodPerPerson;
    const people = new Map<number, number>();
    for (const character of living) {
      people.set(character.regionId, (people.get(character.regionId) ?? 0) + 1);
    }
    const regions = state.regions.map((region) => ({
      ...region,
      foodReserve: Math.max(
        roundFood(region.foodReserve + perPerson * (people.get(region.id) ?? 0)),
        0,
      ),
    }));

    let next: YearState = {
      ...state,
      regions,
      world: {
        ...state.world,
        stability: Math.min(
          Math.max(stability + outcome.effects.stabilityDelta, 0),
          ruleset.stability.max,
        ),
      },
      dilemma: { commonGood: effect.commonGood, carried: outcome.carried },
    };
    if (outcome.effects.popCapDelta !== 0 || outcome.effects.plagueRiskDelta !== 0) {
      next = withModifier(next, {
        source: "dilemma",
        type: state.situation.key,
        fromYear: year,
        endsYear: year + outcome.years,
        values: {
          populationCap: 1 + outcome.effects.popCapDelta,
          plagueRisk: outcome.effects.plagueRiskDelta,
        },
      });
    }
    const split: DilemmaSplit = {
      counts: outcome.counts,
      shares: outcome.shares,
      carried: outcome.carried,
      commonGood: effect.commonGood,
      commonGoodCarried: outcome.commonGoodCarried,
      goldPaid: outcome.commonGoodCarried && state.world.era >= ruleset.gold.paidFromEra,
    };
    return withSummary(next, "dilemma", {
      situationId: state.situation.id,
      ...(state.situation.title ? { title: state.situation.title } : {}),
      ...(state.situation.answers ? { answers: state.situation.answers } : {}),
      ...split,
      effects: outcome.effects,
      years: outcome.years,
    });
  },
};
