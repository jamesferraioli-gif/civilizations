/* eslint-disable civ/no-numeric-literals -- A test harness, not game rules. */
import { STRUCTURES } from "./politics/catalogue";
import type { PoliticsState, Scales, SnapOutcome } from "./politics/schema";
import { SIGNAL_TARGETS, type SignalReading } from "./politics/scales";
import { type SeverityFactors, rollSnap } from "./politics/snap";
import { advanceScales, decideChange, scalesAfterSnap, settleInto } from "./politics/steps";
import { initialPolitics, snapLanding, structureOf } from "./politics/structures";
import { type Rng, rngFor } from "./rng";
import { POLITICAL_SIGNALS, type PoliticalSignalId, type Ruleset } from "./ruleset/schema";

/**
 * A politics-only simulation, for balance tests.
 *
 * It plays many worlds through the eras with made-up societies whose leanings
 * wander at random, and runs only the political rules each year. It says
 * nothing about food or survival; it exists to show whether the political
 * numbers lean toward any structure. The full balance simulator (part 40)
 * replaces it when the rest of the game can be played end to end.
 *
 * The societies are even-handed by construction: every leaning is drawn evenly
 * between the two ends of its scale, so any lean in the results comes from the
 * rules, not from the societies.
 */

/** A society's leanings: one for each scale, from -1 to 1, and how many turn up. */
export interface Leanings extends Scales {
  turnout: number;
}

export function randomLeanings(rng: Rng): Leanings {
  const lean = () => rng.next() * 2 - 1;
  return { power: lean(), economy: lean(), rule: lean(), turnout: 0.5 + 0.5 * rng.next() };
}

/** The leanings a year later: each wanders a little. */
export function wander(leanings: Leanings, rng: Rng, step = 0.06): Leanings {
  const move = (value: number, low: number) =>
    Math.min(Math.max(value + (rng.next() * 2 - 1) * step, low), 1);
  return {
    power: move(leanings.power, -1),
    economy: move(leanings.economy, -1),
    rule: move(leanings.rule, -1),
    turnout: move(leanings.turnout, 0.3),
  };
}

/** The first era in which each signal can be read. */
const SIGNAL_FROM_ERA: Record<PoliticalSignalId, number> = {
  goldTopShare: 2,
  skillGap: 1,
  learning: 1,
  building: 2,
  commonGood: 2,
  resting: 1,
  hoarding: 2,
  orderSkills: 3,
  roaming: 1,
  variety: 1,
};

/**
 * The readings a society with these leanings gives. A society's habits hang
 * together: each signal follows the leaning of its scale, with noise of its own.
 */
export function readingsOf(
  leanings: Leanings,
  era: number,
  rng: Rng,
  noise = 0.3,
): SignalReading[] {
  return POLITICAL_SIGNALS.filter((id) => SIGNAL_FROM_ERA[id] <= era).map((id) => {
    const lean = leanings[SIGNAL_TARGETS[id].scale];
    const push = Math.min(Math.max(lean + (rng.next() * 2 - 1) * noise, -1), 1);
    return { id, value: 0, push };
  });
}

export interface SimulatedChange {
  kind: "drift" | "snap";
  from: string;
  to: string;
  outcome?: SnapOutcome;
}

export interface SimulatedYear {
  year: number;
  era: number;
  structureId: string;
  scales: Scales;
  change: SimulatedChange | null;
}

export interface SimulationInput {
  seed: number;
  years: number;
  people?: number;
  /** Years in each era. The world starts in the Stone Age. */
  yearsPerEra?: number;
  maxEra?: number;
  /** Turns every leaning round, for testing that the rules are even-handed. */
  mirror?: boolean;
  ruleset: Ruleset;
}

/** Plays one world's politics. The same seed always plays the same world. */
export function simulatePolitics(input: SimulationInput): SimulatedYear[] {
  const { seed, years, ruleset } = input;
  const people = input.people ?? 120;
  const yearsPerEra = input.yearsPerEra ?? 40;
  const maxEra = input.maxEra ?? 11;
  const rng = rngFor(seed, 0, "politics-sim");
  let leanings = randomLeanings(rng);
  let politics: PoliticsState = initialPolitics(1, 1);
  // The world around the politics.
  let instability = 0;
  let weapons = rng.next();
  let institutions = rng.next();
  let troubledUntil = 0;
  const history: SimulatedYear[] = [];

  for (let year = 1; year <= years; year++) {
    const era = Math.min(1 + Math.floor((year - 1) / yearsPerEra), maxEra);
    leanings = wander(leanings, rng);
    instability = Math.min(Math.max(instability + (rng.next() * 2 - 1) * 0.12 - 0.01, 0), 1);
    weapons = Math.min(Math.max(weapons + (rng.next() * 2 - 1) * 0.05, 0), 1);
    institutions = Math.min(Math.max(institutions + (rng.next() * 2 - 1) * 0.05, 0), 1);
    if (rng.chance(0.008)) troubledUntil = year + 10;
    const hunger = rng.chance(0.1) ? rng.next() : 0;
    const facing = input.mirror
      ? { ...leanings, power: -leanings.power, economy: -leanings.economy, rule: -leanings.rule }
      : leanings;

    const scaled = advanceScales(
      politics,
      {
        readings: readingsOf(facing, era, rng),
        turnout: leanings.turnout,
        living: people,
        era,
        year,
        rulerDraw: rng.next(),
      },
      ruleset,
    );
    politics = scaled.politics;

    let change: SimulatedChange | null = null;
    const decision = decideChange(politics, { era, breaksDraw: rng.next() }, ruleset);
    const from = structureOf(politics);
    // Drawn every year, so a break never shifts what the next year rolls.
    const draws = { luck: rng.next(), toll: rng.next() };
    if (decision.kind === "drift") {
      change = { kind: "drift", from: from.id, to: decision.to.id };
      politics = settleInto(
        politics,
        decision.to,
        politics.scales,
        { era, year },
        ruleset,
      ).politics;
      instability = Math.min(instability + 0.1, 1);
    } else if (decision.kind === "snap") {
      const factors: SeverityFactors = {
        hunger,
        pressure:
          politics.strain *
          Math.min(politics.strainYears / ruleset.politics.severity.pressureYearsFull, 1),
        instability,
        weapons: era >= 4 ? weapons : 0,
        timing: year <= troubledUntil || (era > 1 && (year - 1) % yearsPerEra < 10) ? 1 : 0,
        institutions: era >= 4 ? institutions : 0,
        turnout: leanings.turnout,
      };
      const roll = rollSnap(factors, ruleset, (key) => ({
        next: () => (key === "snap-luck" ? draws.luck : draws.toll),
        chance: () => false,
        int: (low) => low,
      }));
      const landing = snapLanding(from, politics.scales, era, roll.outcome === "collapse");
      change = { kind: "snap", from: from.id, to: landing.id, outcome: roll.outcome };
      politics = settleInto(
        politics,
        landing,
        scalesAfterSnap(politics.scales, landing, ruleset),
        { era, year },
        ruleset,
      ).politics;
      instability = Math.min(
        instability + ruleset.politics.outcomes[roll.outcome].stabilityCost / ruleset.stability.max,
        1,
      );
    }
    history.push({ year, era, structureId: politics.structureId, scales: politics.scales, change });
  }
  return history;
}

export interface PoliticsTotals {
  /** Years spent in each structure. */
  years: Record<string, number>;
  /** Years in which each structure was allowed to exist. */
  possibleYears: Record<string, number>;
  /** How each structure was left, by drift and by break together, and where to. */
  leftTo: Record<string, Record<string, number>>;
  /** How breaks ended, by the structure that broke. */
  outcomes: Record<string, Record<SnapOutcome, number>>;
  drifts: number;
  snaps: number;
}

/** Adds up many simulated worlds. */
export function totalPolitics(worlds: readonly SimulatedYear[][]): PoliticsTotals {
  const totals: PoliticsTotals = {
    years: {},
    possibleYears: {},
    leftTo: {},
    outcomes: {},
    drifts: 0,
    snaps: 0,
  };
  for (const structure of STRUCTURES) {
    totals.years[structure.id] = 0;
    totals.possibleYears[structure.id] = 0;
    totals.leftTo[structure.id] = {};
    totals.outcomes[structure.id] = { peaceful: 0, unrest: 0, civil_war: 0, collapse: 0 };
  }
  for (const history of worlds) {
    for (const entry of history) {
      totals.years[entry.structureId]! += 1;
      for (const structure of STRUCTURES) {
        if (structure.fromEra <= entry.era) totals.possibleYears[structure.id]! += 1;
      }
      const change = entry.change;
      if (!change) continue;
      const left = totals.leftTo[change.from]!;
      left[change.to] = (left[change.to] ?? 0) + 1;
      if (change.kind === "drift") totals.drifts++;
      else {
        totals.snaps++;
        totals.outcomes[change.from]![change.outcome!]++;
      }
    }
  }
  return totals;
}
