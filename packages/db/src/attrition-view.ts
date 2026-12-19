import { ATTRITION_TRIGGERS, type AttritionSelection, type Ruleset } from "@civ/rules";
import { and, eq } from "drizzle-orm";
import type { Executor } from "./client";
import { attritionEvents, worlds } from "./schema";

/**
 * The published calculation of one die-off: what set it off, how big it was
 * meant to be, what luck did to that, and how each thing a person can do about
 * their own risk weighed.
 *
 * The stored record also holds every character's own risk and roll. None of
 * that is read out here: only totals and averages over everyone. A player's own
 * figures come from ownSurvival, to that player alone.
 */
export interface AttritionCalculation {
  id: number;
  world: { number: number };
  year: number;
  /** All five triggers that year: whether each was active and whether it fired. */
  triggers: {
    trigger: string;
    active: boolean;
    fired: boolean;
    level: string;
    reason: string | null;
    /** This trigger's own share of the expected toll. Null when it did not fire. */
    expectedToll: number | null;
    /** What lay behind a transition's die-off, in the era's own words. */
    label: string | null;
  }[];
  /** The fired triggers' tolls added together, held to the cap. */
  expectedToll: number;
  /** What luck multiplied it by. */
  luck: number;
  /** What a mild decade multiplied it by. 1 when there was none. */
  relief: number;
  /** The share of the living the die-off was sized to take. */
  finalToll: number;
  living: number;
  deaths: number;
  /** How each thing weighed in a person's own chance. The same for everyone. */
  weights: { factor: string; label: string; value: number; unit: "times" | "share" }[];
  /** Everyone's chances together: never any one person's. */
  chances: { average: number; highest: number; lowest: number; atCap: number };
}

interface StoredFactors {
  triggers?: { trigger: string; expectedToll?: number; label?: string }[];
  living?: number;
  deaths?: number;
  relief?: number;
  selections?: AttritionSelection[];
}

interface StoredTrigger {
  trigger: string;
  active?: boolean;
  fired?: boolean;
  level?: string;
  reason?: string | null;
}

/** One die-off's public calculation, or null when there is no such die-off. */
export async function loadAttritionCalculation(
  db: Executor,
  id: number,
  ruleset: Ruleset,
): Promise<AttritionCalculation | null> {
  const [row] = await db
    .select({
      id: attritionEvents.id,
      year: attritionEvents.year,
      triggers: attritionEvents.triggers,
      expectedToll: attritionEvents.expectedToll,
      luck: attritionEvents.luck,
      finalToll: attritionEvents.finalToll,
      factors: attritionEvents.factors,
      worldNumber: worlds.number,
    })
    .from(attritionEvents)
    .innerJoin(worlds, eq(worlds.id, attritionEvents.worldId))
    .where(eq(attritionEvents.id, id));
  if (!row) return null;

  const factors = (row.factors ?? {}) as StoredFactors;
  const stored = (row.triggers ?? []) as StoredTrigger[];
  const sized = new Map((factors.triggers ?? []).map((entry) => [entry.trigger, entry]));
  const risks = (factors.selections ?? []).map((selection) => selection.risk);
  const { risk, survival } = ruleset;

  return {
    id: row.id,
    world: { number: row.worldNumber },
    year: row.year,
    triggers: ATTRITION_TRIGGERS.map((name) => {
      const found = stored.find((entry) => entry.trigger === name);
      const fired = found?.fired === true;
      return {
        trigger: name,
        active: found?.active === true,
        fired,
        level: found?.level ?? "low",
        reason: found?.reason ?? null,
        expectedToll: fired ? (sized.get(name)?.expectedToll ?? null) : null,
        label: sized.get(name)?.label ?? null,
      };
    }),
    expectedToll: row.expectedToll,
    luck: row.luck,
    relief: factors.relief ?? 1,
    finalToll: row.finalToll,
    living: factors.living ?? risks.length,
    deaths: factors.deaths ?? 0,
    weights: [
      { factor: "rest", label: "Resting that year", value: risk.restRiskModifier, unit: "times" },
      {
        factor: "explore",
        label: "Exploring that year",
        value: risk.exploreRiskModifier,
        unit: "times",
      },
      {
        factor: "missed_turn",
        label: "Each missed turn in a row",
        value: risk.missedTurnMultiplier,
        unit: "times",
      },
      {
        factor: "resilience",
        label: "A skill's resilience, at most",
        value: survival.resilienceWeight,
        unit: "share",
      },
      {
        factor: "level",
        label: "A fully upgraded skill, at most",
        value: survival.levelWeight,
        unit: "share",
      },
      {
        factor: "relevance",
        label: "A skill suited to this kind of die-off",
        value: survival.relevanceBonus,
        unit: "share",
      },
      {
        factor: "cap",
        label: "The highest chance anyone can have",
        value: risk.probabilityCap,
        unit: "share",
      },
      {
        factor: "floor",
        label: "The lowest chance anyone can have",
        value: risk.probabilityFloor,
        unit: "share",
      },
    ],
    chances: {
      average: risks.length > 0 ? risks.reduce((sum, value) => sum + value, 0) / risks.length : 0,
      highest: risks.length > 0 ? Math.max(...risks) : 0,
      lowest: risks.length > 0 ? Math.min(...risks) : 0,
      atCap: risks.filter((value) => value >= risk.probabilityCap).length,
    },
  };
}

/** The die-off of a world's year, if there was one: its id, for linking to the calculation. */
export async function findAttritionEvent(
  db: Executor,
  worldId: number,
  year: number,
): Promise<{ id: number } | null> {
  const [row] = await db
    .select({ id: attritionEvents.id })
    .from(attritionEvents)
    .where(and(eq(attritionEvents.worldId, worldId), eq(attritionEvents.year, year)));
  return row ?? null;
}

/**
 * One character's own part in a year's die-off: their chance, their roll, and
 * whether they died. For that character's player only.
 */
export async function ownSurvival(
  db: Executor,
  input: { worldId: number; year: number; characterId: number },
): Promise<{ eventId: number; risk: number; roll: number; died: boolean } | null> {
  const [row] = await db
    .select({ id: attritionEvents.id, factors: attritionEvents.factors })
    .from(attritionEvents)
    .where(and(eq(attritionEvents.worldId, input.worldId), eq(attritionEvents.year, input.year)));
  if (!row) return null;
  const mine = ((row.factors ?? {}) as StoredFactors).selections?.find(
    (selection) => selection.characterId === input.characterId,
  );
  return mine ? { eventId: row.id, risk: mine.risk, roll: mine.roll, died: mine.died } : null;
}
