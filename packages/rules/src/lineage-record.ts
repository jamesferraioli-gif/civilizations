import { hadDieOff } from "./goals/engine";
import type { Ruleset } from "./ruleset/schema";
import type { YearState } from "./year/state";

/**
 * The permanent record a lineage keeps across lives and worlds. It is only a
 * record: nothing in it gives any advantage in play.
 */

export const RECORD_FIELDS = [
  "lives",
  "longestLife",
  "erasWitnessed",
  "dieOffsSurvived",
  "goalsCompleted",
  "discoveries",
  "projectsContributed",
] as const;
export type RecordField = (typeof RECORD_FIELDS)[number];
export type LineageRecord = Record<RecordField, number>;

/** What one year adds to one lineage's record. */
export interface RecordIncrement {
  lineageId: number;
  /** The length of a life that ended this year. The record keeps the longest. */
  lifeEnded: number | null;
  erasWitnessed: number;
  dieOffsSurvived: number;
  goalsCompleted: number;
  discoveries: number;
  projectsContributed: number;
}

/**
 * What a resolved year adds to each lineage's record. Pure.
 *
 * Only those alive when the year began are here, so a newborn of this year is
 * never credited with a die-off or an era change they did not live through.
 * Lives are counted at birth, by the births step, not here.
 */
export function updateLineageRecord(
  before: Pick<YearState, "world">,
  after: YearState,
): RecordIncrement[] {
  const eraChanged = after.world.era > before.world.era;
  const dieOff = hadDieOff(after);
  const year = after.world.year;
  const tally = (ids: Iterable<number>) => {
    const counts = new Map<number, number>();
    for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts;
  };
  const discoveries = tally((after.discoveries ?? []).map((entry) => entry.characterId));
  const goals = tally(
    (after.goalUpdates ?? []).filter((update) => update.completed).map((u) => u.characterId),
  );
  const contributors = new Set(after.projectContributors ?? []);

  return after.characters
    .map((character): RecordIncrement => {
      const lived = character.alive;
      return {
        lineageId: character.lineageId,
        lifeEnded: lived ? null : year - character.bornYear,
        erasWitnessed: lived && eraChanged ? 1 : 0,
        dieOffsSurvived: lived && dieOff ? 1 : 0,
        goalsCompleted: lived ? (goals.get(character.id) ?? 0) : 0,
        // A discovery is credited even to someone the year then killed: it was made.
        discoveries: discoveries.get(character.id) ?? 0,
        projectsContributed: contributors.has(character.id) ? 1 : 0,
      };
    })
    .filter(
      (increment) =>
        increment.lifeEnded !== null ||
        increment.erasWitnessed +
          increment.dieOffsSurvived +
          increment.goalsCompleted +
          increment.discoveries +
          increment.projectsContributed >
          0,
    );
}

/** The titles a record has earned and does not yet hold. */
export function evaluateTitles(
  record: LineageRecord,
  held: readonly string[],
  ruleset: Ruleset,
): string[] {
  return ruleset.titles
    .filter((rule) => record[rule.field] >= rule.threshold && !held.includes(rule.title))
    .map((rule) => rule.title);
}
