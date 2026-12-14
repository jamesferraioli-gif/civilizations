import type { Ruleset } from "../ruleset/schema";
import type { YearStepHandler } from "../year/pipeline";
import { type YearState, killCharacters, livingCharacters, withSummary } from "../year/state";

/**
 * Collapse: when too few are left to keep a civilization going.
 *
 * Every era after the first has a collapse line: a share of the most people
 * alive at the end of any recent year. A civilization that ends a year below
 * it is over. Nobody survives, the world ends, and everyone begins again in a
 * new world's Stone Age.
 *
 * The share rises every era. A band of hunters can lose most of its people and
 * carry on; a civilization that depends on thousands of specialists cannot. So
 * the further a civilization has come, the less it can afford to lose.
 *
 * It is measured against the recent peak, not the highest ever, so a
 * civilization that shrinks slowly over generations does not collapse: only one
 * that loses its people quickly does.
 */

/** The cause of death recorded for everyone left when a civilization ends this way. */
export const COLLAPSE_CAUSE = "wipe_out";

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);

/** The share of the recent peak an era needs to keep going. 0 where there is no line. */
export function collapseShare(era: number, ruleset: Ruleset): number {
  const { fromEra, baseShare, sharePerEra } = ruleset.collapse;
  if (era < fromEra) return 0;
  return clamp(baseShare + sharePerEra * (era - fromEra));
}

export interface CollapseCheck {
  /** The fewest people who can keep the civilization going. 0 where there is no line. */
  line: number;
  living: number;
  recentPeak: number;
  share: number;
  collapsed: boolean;
}

/** Measures a population against its era's collapse line. */
export function collapseFor(
  world: Pick<YearState["world"], "era" | "recentLiving">,
  living: number,
  ruleset: Ruleset,
): CollapseCheck {
  const share = collapseShare(world.era, ruleset);
  const recentPeak = Math.max(
    ...(world.recentLiving ?? []).slice(0, ruleset.collapse.windowYears),
    0,
  );
  const counts = share > 0 && recentPeak >= ruleset.collapse.minPeak;
  const line = counts ? Math.ceil(recentPeak * share) : 0;
  return { line, living, recentPeak, share, collapsed: living > 0 && living < line };
}

export function checkCollapse(state: YearState, ruleset: Ruleset): CollapseCheck {
  return collapseFor(state.world, livingCharacters(state).length, ruleset);
}

/** After everything that kills: has the civilization lost too many to go on? */
export const collapse: YearStepHandler = {
  name: "collapse",
  run(state, { ruleset }): YearState {
    const living = livingCharacters(state);
    if (living.length === 0) return state;
    const check = checkCollapse(state, ruleset);
    const after = check.collapsed
      ? killCharacters(
          // Nobody is born into a civilization that has just ended.
          { ...state, births: [] },
          living.map((character) => character.id),
          COLLAPSE_CAUSE,
        )
      : state;
    return withSummary(after, "collapse", check);
  },
};
