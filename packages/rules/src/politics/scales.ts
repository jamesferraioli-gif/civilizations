import type { PoliticalSignalId, Ruleset } from "../ruleset/schema";
import { indexSkills, skillUsable } from "../skills/effects";
import { type YearState, livingCharacters } from "../year/state";
import { ORDER_ROLES } from "./catalogue";
import {
  type PoliticsState,
  SCALE_IDS,
  type ScaleId,
  type Scales,
  type StructureDef,
} from "./schema";
import { onScale } from "./structures";

/**
 * The three scales, and what moves them.
 *
 * Each year a set of signals is read from what everyone did, all of them totals:
 * nothing here can show what one player chose. Every signal is a share from 0
 * to 1 with a neutral value. Above neutral it pushes its scale one way, below
 * it the other, so no signal can only ever push in one direction.
 *
 * A signal that cannot be read this year (no gold exists yet, no project is
 * open, nobody submitted) is simply absent, and pushes nowhere.
 */

/** Which scale each signal moves, and which end a high value pushes toward. */
export const SIGNAL_TARGETS: Record<PoliticalSignalId, { scale: ScaleId; side: 1 | -1 }> = {
  // Power: 1 concentrated, -1 dispersed.
  goldTopShare: { scale: "power", side: 1 },
  skillGap: { scale: "power", side: 1 },
  learning: { scale: "power", side: -1 },
  // Economy: 1 collective, -1 individual.
  building: { scale: "economy", side: 1 },
  commonGood: { scale: "economy", side: 1 },
  resting: { scale: "economy", side: -1 },
  hoarding: { scale: "economy", side: -1 },
  // Rule: 1 ordered, -1 free.
  orderSkills: { scale: "rule", side: 1 },
  roaming: { scale: "rule", side: -1 },
  variety: { scale: "rule", side: -1 },
};

/**
 * The signals whose shares may be published. Actions are blind: how many
 * rested, explored, learned or built is never shown, even as a share. What
 * people hold is public in total, so those readings can be.
 */
export const PUBLIC_SIGNALS: readonly PoliticalSignalId[] = [
  "goldTopShare",
  "hoarding",
  "skillGap",
  "orderSkills",
  "variety",
];

export interface SignalReading {
  id: PoliticalSignalId;
  /** The share measured, 0 to 1. */
  value: number;
  /** Where it points on its scale, -1 to 1, before weighting. */
  push: number;
}

/** A share against its neutral value: -1 at nothing, 0 at neutral, 1 at everything. */
export function signalPush(value: number, neutral: number): number {
  const share = Math.min(Math.max(value, 0), 1);
  return share < neutral ? (share - neutral) / neutral : (share - neutral) / (1 - neutral);
}

/** Share of the living who submitted a turn. 1 in an empty world. */
export function turnoutOf(state: YearState): number {
  const living = livingCharacters(state);
  if (living.length === 0) return 1;
  return living.filter((character) => character.submitted).length / living.length;
}

/**
 * This year's signals. Only those that can be read are returned.
 *
 * Actions are counted among those who submitted: a default played for a missed
 * turn is nobody's choice, so it steers nothing. Holdings are counted among
 * everyone living.
 */
export function readSignals(state: YearState, ruleset: Ruleset): SignalReading[] {
  const { signals, topShareOf, hoardGold } = ruleset.politics;
  const living = livingCharacters(state);
  const readings: SignalReading[] = [];
  if (living.length === 0) return readings;
  const add = (id: PoliticalSignalId, value: number) => {
    const sided = signalPush(value, signals[id].neutral) * SIGNAL_TARGETS[id].side;
    readings.push({ id, value, push: sided === 0 ? 0 : sided });
  };
  const shareOf = (group: readonly unknown[], whole: readonly unknown[]) =>
    whole.length > 0 ? group.length / whole.length : 0;

  const era = state.world.era;
  const catalogue = (state.skills ?? []).filter((skill) => skillUsable(skill, era));
  const skills = indexSkills(catalogue);
  const starting = catalogue.find((skill) => skill.isStarting)?.id ?? null;
  const learnable = catalogue.filter((skill) => !skill.isStarting);

  // Power: who holds the gold, how far apart the skilled and unskilled are, and
  // how many are learning.
  const gold = living.map((character) => Math.max(character.gold, 0)).sort((a, b) => b - a);
  const totalGold = gold.reduce((total, amount) => total + amount, 0);
  if (totalGold > 0) {
    const few = Math.max(Math.round(living.length * topShareOf), 1);
    const held = gold.slice(0, few).reduce((total, amount) => total + amount, 0);
    add("goldTopShare", held / totalGold);
  }
  if (learnable.length > 0) {
    const top = ruleset.skills.maxUpgradeLevel + 1;
    const masters = living.filter(
      (character) => !!character.skillId && (character.skillLevel ?? 0) >= top,
    );
    const unskilled = living.filter((character) => !character.skillId);
    // Largest when the living are split between masters and the unskilled.
    add("skillGap", shareOf(masters, living) * shareOf(unskilled, living));
  }

  const submitted = living.filter((character) => character.submitted);
  if (submitted.length > 0) {
    const did = (...actions: string[]) =>
      shareOf(
        submitted.filter((character) => actions.includes(character.action)),
        submitted,
      );
    if (learnable.length > 0) add("learning", did("learn"));
    if ((state.projects?.open ?? 0) > 0) add("building", did("build"));
    add("resting", did("rest"));
    add("roaming", did("explore", "learn", "migrate"));
  }

  // Economy: how a dilemma was answered, and gold kept unspent.
  if (state.dilemma) {
    const answered = living.filter((character) => character.dilemmaAnswer !== null);
    if (answered.length > 0) {
      const { commonGood } = state.dilemma;
      add(
        "commonGood",
        shareOf(
          answered.filter((character) => character.dilemmaAnswer === commonGood),
          answered,
        ),
      );
    }
  }
  if (era >= ruleset.gold.paidFromEra) {
    add(
      "hoarding",
      shareOf(
        living.filter((character) => character.gold >= hoardGold),
        living,
      ),
    );
  }

  // Rule: how many keep order, and how many different things people do.
  if (catalogue.some((skill) => ORDER_ROLES.includes(skill.role))) {
    add(
      "orderSkills",
      shareOf(
        living.filter((character) =>
          ORDER_ROLES.includes(skills.get(character.skillId ?? "")?.role ?? ""),
        ),
        living,
      ),
    );
  }
  if (catalogue.length > 1) {
    const holders = new Map<string, number>();
    for (const character of living) {
      const held = character.skillId ?? starting ?? "";
      holders.set(held, (holders.get(held) ?? 0) + 1);
    }
    add("variety", 1 - concentration(holders, living.length));
  }
  return readings;
}

/** The chance two of the living, picked at random, hold the same skill. */
function concentration(holders: ReadonlyMap<string, number>, people: number): number {
  let total = 0;
  for (const count of holders.values()) total += (count / people) * (count / people);
  return total;
}

/**
 * Where this year's behaviour points on each scale: the weighted average of the
 * signals for that scale and the structure's own position, which pulls with the
 * ruleset's centre weight. Institutions shape what people do, so a structure
 * holds its society near itself until behaviour clearly points elsewhere.
 */
export function scaleTargets(
  readings: readonly SignalReading[],
  structure: StructureDef,
  ruleset: Ruleset,
): Scales {
  const { signals, centreWeight } = ruleset.politics;
  const targets = {} as Scales;
  for (const scale of SCALE_IDS) {
    let total = structure.centre[scale] * centreWeight;
    let weight = centreWeight;
    for (const reading of readings) {
      if (SIGNAL_TARGETS[reading.id].scale !== scale) continue;
      total += reading.push * signals[reading.id].weight;
      weight += signals[reading.id].weight;
    }
    targets[scale] = weight > 0 ? onScale(total / weight) : structure.centre[scale];
  }
  return targets;
}

/**
 * The scales after one year: each moves a share of the way toward its target,
 * then the structure's own drift is added. The drift is larger the fewer turn
 * up, and for a structure that strains with size, the larger the population.
 */
export function moveScales(
  politics: Pick<PoliticsState, "scales">,
  structure: StructureDef,
  targets: Scales,
  input: {
    turnout: number;
    living: number;
    /** How many times larger than an ordinary world this one is. Missing: 1. */
    worldScale?: number;
  },
  ruleset: Ruleset,
): Scales {
  const { inertia, driftPerYear, turnoutDriftWeight, sizeDriftMax } = ruleset.politics;
  const comfortSize = ruleset.politics.comfortSize * (input.worldScale ?? 1);
  const absent = 1 - Math.min(Math.max(input.turnout, 0), 1);
  const size = structure.driftGrowsWithSize
    ? Math.min(input.living / comfortSize, sizeDriftMax)
    : 1;
  const drift = driftPerYear * (1 + turnoutDriftWeight * absent) * size;
  const next = {} as Scales;
  for (const scale of SCALE_IDS) {
    const current = politics.scales[scale];
    next[scale] = onScale(
      current + inertia * (targets[scale] - current) + drift * (structure.drift[scale] ?? 0),
    );
  }
  return next;
}
