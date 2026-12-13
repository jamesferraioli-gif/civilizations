import type { Ruleset } from "../ruleset/schema";
import { worldScale } from "../year/births";
import type { YearStepHandler } from "../year/pipeline";
import { type YearState, livingCharacters, withSummary } from "../year/state";
import { applyToll } from "../year/survival";
import {
  type PoliticsState,
  SCALE_IDS,
  type Scales,
  type SnapOutcome,
  type StructureDef,
} from "./schema";
import {
  PUBLIC_SIGNALS,
  type SignalReading,
  moveScales,
  readSignals,
  scaleTargets,
  turnoutOf,
} from "./scales";
import { type SeverityFactors, rollSnap, severityFactors, snapChance, tollWithinCap } from "./snap";
import {
  type Strain,
  type StrainCause,
  type StrainLevel,
  gentleDrift,
  onScale,
  politicalEffects,
  snapLanding,
  strainLevel,
  strainOf,
  structureEffects,
  structureOf,
} from "./structures";

/**
 * The two steps politics takes in a year.
 *
 * politicalScales runs with the tally. It reads this year's signals, moves the
 * three scales, and works out how strained the structure is.
 *
 * politicalChange runs after the year's other die-offs. It changes the
 * structure when the society has drifted into a neighbour, or rolls for a break
 * when the structure is strained.
 *
 * The published summary holds totals and readings only: never a chance, a roll,
 * a date, or anything one player did.
 */

/** Recorded as the cause of death. A peaceful handover kills nobody. */
export const SNAP_CAUSES: Record<Exclude<SnapOutcome, "peaceful">, string> = {
  unrest: "unrest",
  civil_war: "civil_war",
  collapse: "collapse",
};

/** What a break of each kind is, for deciding whose skill is relevant. */
const SNAP_TAGS: readonly string[] = ["conflict", "war"];

export interface PoliticalChange {
  kind: "drift" | "snap";
  from: { id: string; name: string };
  to: { id: string; name: string };
  /** How a break ended. Missing for a drift. */
  outcome?: SnapOutcome;
  /** The share of the living the break was expected to take. */
  toll?: number;
  deaths?: number;
  /** What made the break worse, and what eased it. Names of factors only. */
  worsenedBy?: (keyof SeverityFactors)[];
  easedBy?: (keyof SeverityFactors)[];
  /** The scale that had moved furthest, and which way. */
  cause: StrainCause | null;
  /** Where the scales sat when it happened. */
  scales: Scales;
}

export interface PoliticsSummary {
  structure: { id: string; name: string; sinceYear: number };
  scales: Scales;
  turnout: number;
  strain: { level: StrainLevel; cause: StrainCause | null };
  /** What people hold, as shares. Never a share of who did what: actions are blind. */
  signals: { id: string; value: number }[];
  change: PoliticalChange | null;
}

const named = (structure: StructureDef) => ({ id: structure.id, name: structure.name });

function summarise(
  politics: PoliticsState,
  input: Pick<PoliticsSummary, "signals" | "change"> & { cause: StrainCause | null },
  level: StrainLevel,
): PoliticsSummary {
  const structure = structureOf(politics);
  return {
    structure: { ...named(structure), sinceYear: politics.sinceYear },
    scales: politics.scales,
    turnout: politics.turnout,
    strain: { level, cause: level === "none" ? null : input.cause },
    signals: input.signals,
    change: input.change,
  };
}

/**
 * One year's movement of the scales. Pure: the readings, the turnout and one
 * draw for a new ruler go in, and the world's politics for next year come out.
 */
export function advanceScales(
  politics: PoliticsState,
  input: {
    readings: readonly SignalReading[];
    turnout: number;
    living: number;
    era: number;
    year: number;
    /** A number from 0 to 1, used only when a new ruler takes over. */
    rulerDraw: number;
    /** How many times larger than an ordinary world this one is. Missing: 1. */
    worldScale?: number;
  },
  ruleset: Ruleset,
): { politics: PoliticsState; strain: Strain } {
  const { minPeople, snapsFromEra, ruler: rulerRules } = ruleset.politics;
  const structure = structureOf(politics);

  // Too few people to mean anything: the scales stay where they are.
  const scales =
    input.living >= minPeople
      ? moveScales(
          politics,
          structure,
          scaleTargets(input.readings, structure, ruleset),
          { turnout: input.turnout, living: input.living, worldScale: input.worldScale },
          ruleset,
        )
      : politics.scales;

  // Before the era in which a structure can break, nothing strains.
  const strain: Strain =
    input.era >= snapsFromEra
      ? strainOf(structure, scales, ruleset, input.era)
      : { level: 0, cause: null };

  // A ruler lasts a generation.
  let ruler = politics.ruler;
  if (!structureEffects(structure).ruler) ruler = null;
  else if (!ruler || input.year - ruler.sinceYear >= rulerRules.generationYears) {
    ruler = {
      quality:
        rulerRules.outputMin + input.rulerDraw * (rulerRules.outputMax - rulerRules.outputMin),
      sinceYear: input.year,
    };
  }

  return {
    politics: {
      ...politics,
      scales,
      turnout: input.turnout,
      strain: strain.level,
      strainYears: strain.level > 0 ? politics.strainYears + 1 : 0,
      ruler,
    },
    strain,
  };
}

export const politicalScales: YearStepHandler = {
  name: "politicalScales",
  run(state, { ruleset, stream }): YearState {
    const politics = state.world.politics;
    if (!politics) return state;
    const living = livingCharacters(state).length;
    const readings = living >= ruleset.politics.minPeople ? readSignals(state, ruleset) : [];
    const { politics: next, strain } = advanceScales(
      politics,
      {
        readings,
        turnout: turnoutOf(state),
        living,
        era: state.world.era,
        year: state.world.year,
        // Always drawn, so a replay rolls the same numbers.
        rulerDraw: stream("ruler").next(),
        worldScale: worldScale(ruleset, state.world.sizedFor),
      },
      ruleset,
    );
    return withSummary(
      { ...state, world: { ...state.world, politics: next } },
      "politics",
      summarise(
        next,
        {
          // Never a share of who did what: actions are blind.
          signals: readings
            .filter((reading) => PUBLIC_SIGNALS.includes(reading.id))
            .map(({ id, value }) => ({ id, value })),
          change: null,
          cause: strain.cause,
        },
        strainLevel(strain.level, ruleset),
      ),
    );
  },
};

/** What happens to a structure this year, before anything is rolled for a break. */
export type ChangeDecision =
  | { kind: "none" }
  /** The society has grown into another structure. Nobody dies. */
  | { kind: "drift"; to: StructureDef; strain: Strain }
  /** The structure breaks. */
  | { kind: "snap"; strain: Strain };

/**
 * Decides whether the structure changes this year. Pure. `breaksDraw` is a
 * number from 0 to 1: the structure breaks when it falls below the chance.
 */
export function decideChange(
  politics: PoliticsState,
  input: { era: number; breaksDraw: number },
  ruleset: Ruleset,
): ChangeDecision {
  if (input.era < ruleset.politics.snapsFromEra) return { kind: "none" };
  const structure = structureOf(politics);
  const strain = strainOf(structure, politics.scales, ruleset, input.era);
  const neighbour = gentleDrift(structure, politics.scales, input.era, ruleset);
  if (neighbour) return { kind: "drift", to: neighbour, strain };
  if (input.breaksDraw < snapChance(strain.level, ruleset)) return { kind: "snap", strain };
  return { kind: "none" };
}

/** The scales after a break: most of the way to the new structure's own position. */
export function scalesAfterSnap(scales: Scales, landing: StructureDef, ruleset: Ruleset): Scales {
  const next = {} as Scales;
  for (const scale of SCALE_IDS) {
    const current = scales[scale];
    next[scale] = onScale(
      current + ruleset.politics.snap.resetShare * (landing.centre[scale] - current),
    );
  }
  return next;
}

/** The world's politics once a new structure has taken over. */
export function settleInto(
  politics: PoliticsState,
  to: StructureDef,
  scales: Scales,
  input: { era: number; year: number },
  ruleset: Ruleset,
): { politics: PoliticsState; strain: Strain } {
  const strain: Strain =
    input.era >= ruleset.politics.snapsFromEra
      ? strainOf(to, scales, ruleset, input.era)
      : { level: 0, cause: null };
  return {
    politics: {
      structureId: to.id,
      scales,
      sinceYear: input.year,
      strain: strain.level,
      strainYears: 0,
      turnout: politics.turnout,
      // The next year's scales step rolls a ruler, where the new structure has one.
      ruler: null,
    },
    strain,
  };
}

/** The factors at least half in play, for the year's explanation. */
function inPlay(
  factors: SeverityFactors,
  keys: readonly (keyof SeverityFactors)[],
  from: number,
): (keyof SeverityFactors)[] {
  return keys.filter((key) => factors[key] >= from);
}

const WORSENING = ["hunger", "pressure", "instability", "weapons", "timing"] as const;
const EASING = ["institutions", "turnout"] as const;

export const politicalChange: YearStepHandler = {
  name: "politicalChange",
  run(state, { ruleset, stream }): YearState {
    const politics = state.world.politics;
    // Always drawn, so a replay rolls the same numbers whatever happens.
    const breaksDraw = stream("snap").next();
    if (!politics || livingCharacters(state).length === 0) return state;
    const rules = ruleset.politics;
    const { era, year } = state.world;
    const decision = decideChange(politics, { era, breaksDraw }, ruleset);
    if (decision.kind === "none") return state;

    const structure = structureOf(politics);
    const signals = (state.summary.politics as PoliticsSummary | undefined)?.signals ?? [];
    const settle = (
      current: YearState,
      to: StructureDef,
      scales: Scales,
      change: PoliticalChange,
    ): YearState => {
      const settled = settleInto(politics, to, scales, { era, year }, ruleset);
      return withSummary(
        { ...current, world: { ...current.world, politics: settled.politics } },
        "politics",
        summarise(
          settled.politics,
          { signals, change, cause: settled.strain.cause },
          strainLevel(settled.strain.level, ruleset),
        ),
      );
    };

    if (decision.kind === "drift") {
      const calmer = Math.max(state.world.stability - rules.gentleStabilityCost, 0);
      return settle(
        { ...state, world: { ...state.world, stability: calmer } },
        decision.to,
        politics.scales,
        {
          kind: "drift",
          from: named(structure),
          to: named(decision.to),
          cause: decision.strain.cause,
          scales: politics.scales,
        },
      );
    }

    // The structure breaks. How it ends depends on the society, never the structure.
    const factors = severityFactors(state, politics, ruleset);
    const roll = rollSnap(factors, ruleset, stream);
    const outcome = rules.outcomes[roll.outcome];
    const landing = snapLanding(structure, politics.scales, era, roll.outcome === "collapse");

    let after = state;
    let deaths = 0;
    const toll = tollWithinCap(roll.toll, state, ruleset);
    if (roll.outcome !== "peaceful" && toll > 0) {
      const applied = applyToll(state, {
        toll,
        cause: "attrition",
        causeOfDeath: SNAP_CAUSES[roll.outcome],
        causeTags: SNAP_TAGS,
        evenness: politicalEffects(state, ruleset).evenDieOff,
        ruleset,
        stream: (key) => stream(`snap-toll.${key}`),
      });
      after = applied.state;
      deaths = applied.record.deaths;
    }

    // Output suffers afterwards. Where a cataclysm's effect is still running,
    // the worse multiplier and the later end both stand.
    const { outputMultiplier, outputPenaltyUntilYear } = after.world;
    const running = outputPenaltyUntilYear !== null && year <= outputPenaltyUntilYear;
    const world = {
      ...after.world,
      stability: Math.max(after.world.stability - outcome.stabilityCost, 0),
      ...(outcome.outputMultiplier < 1
        ? {
            outputMultiplier: running
              ? Math.min(outputMultiplier, outcome.outputMultiplier)
              : outcome.outputMultiplier,
            outputPenaltyUntilYear: running
              ? Math.max(outputPenaltyUntilYear, year + outcome.effectYears)
              : year + outcome.effectYears,
          }
        : {}),
    };

    return settle(
      { ...after, world },
      landing,
      scalesAfterSnap(politics.scales, landing, ruleset),
      {
        kind: "snap",
        from: named(structure),
        to: named(landing),
        outcome: roll.outcome,
        toll,
        deaths,
        worsenedBy: inPlay(factors, WORSENING, rules.highFrom),
        easedBy: inPlay(factors, EASING, rules.highFrom),
        cause: decision.strain.cause,
        scales: politics.scales,
      },
    );
  },
};
