import type { Ruleset } from "../ruleset/schema";
import { eraOf } from "../eras/table";
import { politicalEffects } from "../politics/structures";
import type { YearStepHandler } from "../year/pipeline";
import { withSummary } from "../year/state";
import type { SkillDef } from "./schema";

/**
 * Adoption: each skill's share of the living, against its public safe band.
 *
 * Inside the band is safe. Outside it, in either direction, adds to attrition
 * risk, by more the further out. The bands are public, so the only unknown is
 * what everyone else chooses.
 */

export type BandStatus = "below" | "inside" | "above";

export interface AdoptionShare {
  skillId: string;
  name: string;
  era: number;
  /** Share of the living who hold it, 0 to 1. */
  share: number;
  bandMin: number;
  bandMax: number;
  /** Where the share sits. The band's own edges count as inside. */
  status: BandStatus;
  /** How far outside the band, in share of the living. 0 inside. */
  distance: number;
  /** False for a skill whose band is not judged in this era. Its status is always inside. */
  judged: boolean;
}

/**
 * True when a skill's band applies in this era. A skill nobody can hold yet is
 * never judged, and nor is next era's gateway while it is still being taken up.
 * The starting skill is judged only in its own era: later, having no skill is
 * simply being new.
 */
export function bandJudged(skill: SkillDef, era: number): boolean {
  return skill.isStarting ? skill.era === era : skill.era <= era;
}

/**
 * Every skill that exists by this era (and the next era's gateway), with its
 * share of the living. Only the living count: the dead and the queued never do.
 * A character with no skill holds the starting skill.
 */
export function computeAdoptionShares(
  characters: readonly { alive: boolean; skillId?: string | null }[],
  skills: readonly SkillDef[],
  era: number,
): AdoptionShare[] {
  const living = characters.filter((character) => character.alive);
  const starting = skills.find((skill) => skill.isStarting)?.id ?? null;
  const holders = new Map<string, number>();
  for (const character of living) {
    const held = character.skillId ?? starting;
    if (held !== null) holders.set(held, (holders.get(held) ?? 0) + 1);
  }

  return skills
    .filter((skill) => skill.era <= era || (skill.isGateway && skill.era === era + 1))
    .map((skill) => {
      const share = living.length > 0 ? (holders.get(skill.id) ?? 0) / living.length : 0;
      const judged = bandJudged(skill, era) && living.length > 0;
      const below = judged && share < skill.safeBandMin;
      const above = judged && share > skill.safeBandMax;
      return {
        skillId: skill.id,
        name: skill.name,
        era: skill.era,
        share,
        bandMin: skill.safeBandMin,
        bandMax: skill.safeBandMax,
        status: below ? "below" : above ? "above" : "inside",
        distance: below ? skill.safeBandMin - share : above ? share - skill.safeBandMax : 0,
        judged,
      };
    });
}

/**
 * The catalogue with every safe band made wider or narrower, as a political
 * structure can do. A wider band has a higher most and a lower least. 1 changes
 * nothing, and returns the catalogue itself.
 */
export function withBandWidth(skills: readonly SkillDef[], width: number): readonly SkillDef[] {
  if (width === 1 || width <= 0) return skills;
  return skills.map((skill) => ({
    ...skill,
    safeBandMin: skill.safeBandMin / width,
    safeBandMax: Math.min(skill.safeBandMax * width, 1),
  }));
}

/** One skill's part of the added risk. */
export interface AdoptionContribution {
  skillId: string;
  name: string;
  share: number;
  status: BandStatus;
  /** Weight times distance outside the band. */
  risk: number;
}

/**
 * The risk added by skills outside their bands: nothing inside, otherwise the
 * distance outside times the weight for that direction, added over all skills
 * and held to a cap. This is the imbalance of the skill_out_of_band trigger.
 */
export function adoptionRiskModifier(
  adoption: readonly AdoptionShare[],
  ruleset: Ruleset,
): { total: number; contributions: AdoptionContribution[] } {
  const { belowWeight, aboveWeight, cap } = ruleset.adoption;
  const contributions = adoption
    .filter((entry) => entry.status !== "inside")
    .map((entry) => ({
      skillId: entry.skillId,
      name: entry.name,
      share: entry.share,
      status: entry.status,
      risk: entry.distance * (entry.status === "below" ? belowWeight : aboveWeight),
    }));
  const sum = contributions.reduce((total, entry) => total + entry.risk, 0);
  return { total: Math.min(sum, cap), contributions };
}

const PERCENT = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 0 });

/** low, elevated or high, by the same thresholds the dashboard's other warnings use. */
export function adoptionLevel(risk: number, ruleset: Ruleset): "low" | "elevated" | "high" {
  const { elevatedFrom, highFrom } = ruleset.attrition;
  return risk >= highFrom ? "high" : risk >= elevatedFrom ? "elevated" : "low";
}

/**
 * The one sentence shown for a skill's adoption, wherever it is shown:
 * "Farming adoption at 68%, transition risk elevated".
 */
export function adoptionIndicator(entry: AdoptionShare, ruleset: Ruleset): string {
  const lead = `${entry.name} adoption at ${PERCENT.format(entry.share)}`;
  // Not judged: next era's gateway still being taken up, or the starting skill after its era.
  if (!entry.judged) return `${lead}, no safe range applies in this era`;
  if (entry.status === "inside") return `${lead}, within its safe range`;
  const weight =
    entry.status === "below" ? ruleset.adoption.belowWeight : ruleset.adoption.aboveWeight;
  return `${lead}, transition risk ${adoptionLevel(entry.distance * weight, ruleset)}`;
}

/**
 * The step: records each skill's share of the living for the year's public
 * result, right after the tally. The dashboard reads this, so it never counts
 * living characters itself and never shows a share that moved during the year.
 */
export const adoption: YearStepHandler = {
  name: "adoption",
  run(state, { ruleset }) {
    // The era narrows every band; a political structure can widen or narrow them further.
    const skills = withBandWidth(
      state.skills ?? [],
      eraOf(state, state.world.era).bandNarrowing * politicalEffects(state, ruleset).bandWidth,
    );
    if (skills.length === 0) return state;
    const shares = computeAdoptionShares(state.characters, skills, state.world.era);
    const risk = adoptionRiskModifier(shares, ruleset);
    return withSummary(state, "adoption", {
      shares: shares.map((entry) => ({
        skillId: entry.skillId,
        share: entry.share,
        bandMin: entry.bandMin,
        bandMax: entry.bandMax,
        status: entry.status,
        distance: entry.distance,
        judged: entry.judged,
        indicator: adoptionIndicator(entry, ruleset),
      })),
      risk: risk.total,
    });
  },
};
