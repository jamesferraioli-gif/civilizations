import {
  type EraRiskLevel,
  type Ruleset,
  advancementFor,
  collapseFor,
  eraOf,
  floorFor,
  indexSkills,
} from "@civ/rules";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { loadEraTable, loadSkillCatalogue } from "./catalogue";
import type { Database } from "./client";
import { characters, worlds, yearResults } from "./schema";
import { loadRecentLiving } from "./world";

/**
 * The era, as anyone may see it: how far the civilization is toward the next
 * one, whether a transition is under way and how risky it looks, and how far
 * above its upkeep floor it stands.
 *
 * Totals and shares only. Nothing here is about a player: no action, dilemma
 * answer, gold or character. And nothing says when a transition's die-off will
 * come: the risk is a word, never a date, a countdown or a chance.
 */
export interface EraProgress {
  year: number;
  era: { number: number; name: string };
  /** The furthest era this world has held, and how many times it has fallen back. */
  highestEra: number;
  regressions: number;
  /** What the next era needs. Null in the last era. */
  next: {
    number: number;
    name: string;
    /** True when this world has held that era before. */
    held: boolean;
    knowledge: { have: number; need: number; percent: number; met: boolean };
    gateway: { skillId: string; skill: string; share: number; required: number; met: boolean };
    years: { inEra: number; minimum: number; met: boolean };
  } | null;
  transition:
    | { state: "none" }
    | {
        state: "in_progress";
        /** What this era's transition puts at risk, in words. */
        atRisk: string;
        level: EraRiskLevel;
        gateway: { skill: string; share: number } | null;
      };
  /** What entering the next era would put at risk, and how risky it looks today. */
  prospect: { atRisk: string; level: EraRiskLevel } | null;
  /** Null in the first era, which has no floor. */
  upkeep: {
    status: "above" | "below";
    population: { have: number; need: number; margin: number };
    /** Shares from 0 to 1. `margin` is in percentage points. */
    coreSkills: { share: number; required: number; margin: number };
    yearsBelow: number;
    yearsToFall: number;
    /** The era fallen back to if the count runs out. */
    fallsTo: string;
  } | null;
  /**
   * The collapse line: the fewest people who can keep the civilization going.
   * Below it at the end of a year, the world ends. Null where there is none.
   */
  collapse: { line: number; living: number; recentPeak: number; margin: number } | null;
  /** One line for the top of the section. */
  summary: string;
}

const PERCENT = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 0 });
const LEVELS: readonly EraRiskLevel[] = ["low", "elevated", "high", "severe"];
const levelOf = (value: unknown): EraRiskLevel | null =>
  LEVELS.includes(value as EraRiskLevel) ? (value as EraRiskLevel) : null;

/** The active world's era progress, or null when there is no world. */
export async function loadEraProgress(db: Database, ruleset: Ruleset): Promise<EraProgress | null> {
  const [world] = await db
    .select({
      id: worlds.id,
      year: worlds.currentYear,
      era: worlds.era,
      knowledge: worlds.knowledge,
      sizedFor: worlds.sizedFor,
      eraStartedYear: worlds.eraStartedYear,
      transitionStartYear: worlds.transitionStartYear,
      transitionEra: worlds.transitionEra,
      yearsBelowFloor: worlds.yearsBelowFloor,
      regressionCount: worlds.regressionCount,
      highestEraReached: worlds.highestEraReached,
    })
    .from(worlds)
    .where(eq(worlds.status, "active"))
    .limit(1);
  if (!world) return null;

  const [eras, catalogue, held, [latest]] = [
    await loadEraTable(db),
    await loadSkillCatalogue(db),
    // How many of the living hold each skill: counts, never who.
    await db
      .select({ skillId: characters.skillId, count: sql<number>`count(*)::int` })
      .from(characters)
      .where(and(eq(characters.worldId, world.id), isNull(characters.diedYear)))
      .groupBy(characters.skillId),
    await db
      .select({ summary: yearResults.summary })
      .from(yearResults)
      .where(eq(yearResults.worldId, world.id))
      .orderBy(desc(yearResults.year))
      .limit(1),
  ];
  const bySkill = new Map(held.map((row) => [row.skillId ?? "", row.count]));
  const counts = {
    population: held.reduce((total, row) => total + row.count, 0),
    holders: (skillId: string) => bySkill.get(skillId) ?? 0,
  };
  const source = { eras, skills: catalogue };
  const names = indexSkills(catalogue);
  const skillName = (id: string | null) => names.get(id ?? "")?.name ?? id ?? "";
  const share = (id: string | null) =>
    id && counts.population > 0 ? counts.holders(id) / counts.population : 0;

  const highestEra = Math.max(world.highestEraReached, world.era);
  const state = {
    id: world.id,
    year: world.year,
    era: world.era,
    knowledge: world.knowledge,
    sizedFor: world.sizedFor,
    eraStartedYear: world.eraStartedYear,
    highestEra,
  } as Parameters<typeof advancementFor>[0];
  const current = eraOf(source, world.era);
  const check = advancementFor(state, source, counts, ruleset);
  const last = (latest?.summary ?? {}) as {
    eraProgress?: { number?: number; prospect?: unknown };
    attrition?: { transitionNow?: { level?: unknown } };
  };

  const inTransition = world.transitionStartYear !== null && world.transitionEra === world.era;
  const transition: EraProgress["transition"] = inTransition
    ? {
        state: "in_progress",
        atRisk: current.transitionRisk,
        level: levelOf(last.attrition?.transitionNow?.level) ?? "low",
        gateway: current.gatewaySkillId
          ? { skill: skillName(current.gatewaySkillId), share: share(current.gatewaySkillId) }
          : null,
      }
    : { state: "none" };

  const next = check.next;
  // The outlook was worked out for the era the last year ended in: after a
  // change of era it is about the wrong one, so it is left out until next year.
  const prospectLevel =
    last.eraProgress?.number === world.era ? levelOf(last.eraProgress?.prospect) : null;

  const floor = world.era > 1 ? floorFor(state, source, counts, ruleset) : null;
  const ending = collapseFor(
    { era: world.era, recentLiving: await loadRecentLiving(db, world.id) },
    counts.population,
    ruleset,
  );
  const need = Math.ceil(floor?.population.need ?? 0);

  let summary: string;
  if (transition.state === "in_progress") {
    summary = transition.gateway
      ? `${transition.gateway.skill} adoption at ${PERCENT.format(transition.gateway.share)}, transition risk ${transition.level}`
      : `Transition risk ${transition.level}`;
  } else if (next) {
    const gateway = check.conditions.gateway;
    summary = `${skillName(next.gatewaySkillId)} adoption at ${PERCENT.format(gateway.have)} of the ${PERCENT.format(gateway.need)} the next era needs`;
  } else {
    summary = `${current.name} is the last era`;
  }

  return {
    year: world.year,
    era: { number: current.number, name: current.name },
    highestEra,
    regressions: world.regressionCount,
    next: next
      ? {
          number: next.number,
          name: next.name,
          held: check.reclimb,
          knowledge: {
            have: check.conditions.knowledge.have,
            need: Math.ceil(check.conditions.knowledge.need),
            percent:
              check.conditions.knowledge.need > 0
                ? Math.min(
                    Math.floor(
                      (check.conditions.knowledge.have /
                        Math.ceil(check.conditions.knowledge.need)) *
                        100,
                    ),
                    100,
                  )
                : 100,
            met: check.conditions.knowledge.met,
          },
          gateway: {
            skillId: next.gatewaySkillId ?? "",
            skill: skillName(next.gatewaySkillId),
            share: check.conditions.gateway.have,
            required: check.conditions.gateway.need,
            met: check.conditions.gateway.met,
          },
          years: {
            inEra: check.conditions.years.have,
            minimum: check.conditions.years.need,
            met: check.conditions.years.met,
          },
        }
      : null,
    transition,
    prospect:
      next && transition.state === "none" && prospectLevel
        ? { atRisk: next.transitionRisk, level: prospectLevel }
        : null,
    upkeep: floor
      ? {
          status: floor.below ? "below" : "above",
          population: {
            have: floor.population.have,
            need,
            margin: floor.population.have - need,
          },
          coreSkills: {
            share: floor.coreShare.have,
            required: floor.coreShare.need,
            margin: Math.round((floor.coreShare.have - floor.coreShare.need) * 100),
          },
          // Counted when a year closes: the years already spent below.
          yearsBelow: world.yearsBelowFloor,
          yearsToFall: ruleset.eras.regression.yearsBelowFloor,
          fallsTo: eraOf(source, world.era - 1).name,
        }
      : null,
    collapse:
      ending.line > 0
        ? {
            line: ending.line,
            living: ending.living,
            recentPeak: ending.recentPeak,
            margin: ending.living - ending.line,
          }
        : null,
    summary,
  };
}
