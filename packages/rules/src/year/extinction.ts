import { type YearState, livingCharacters } from "./state";

/**
 * Extinction: when a world ends.
 *
 * There is no rule protecting a small world. The same toll, by the same code,
 * applies to five people as to five thousand, and one bad year can take them all.
 */

/**
 * True when the year has left nobody alive: there were people when it began and
 * every one of them is dead. Only the living count. People waiting in the queue
 * are not population, and a new world that nobody has been born into yet is
 * empty, not extinct.
 */
export function checkExtinction(state: YearState): boolean {
  return state.characters.length > 0 && livingCharacters(state).length === 0;
}

/** What is written on a world when it ends. */
export interface FinalRecord {
  years_lasted: number;
  furthest_era: number;
  /**
   * What finished it: the cause of the final year's deaths that took the most,
   * such as a cataclysm's type, an attrition trigger, or sickness.
   */
  cause: string;
  /** How many were alive at the start of the final year. */
  last_population: number;
  knowledge: number;
}

export function buildFinalRecord(input: {
  /** The world's last year. */
  year: number;
  /** The highest era the world ever reached, which may be above the one it ended in. */
  furthestEra: number;
  /** The final year's deaths, counted by cause. */
  deathsByCause: Readonly<Record<string, number>>;
  lastPopulation: number;
  knowledge: number;
}): FinalRecord {
  const [cause] = Object.entries(input.deathsByCause).sort(
    ([nameA, countA], [nameB, countB]) => countB - countA || nameA.localeCompare(nameB),
  );
  return {
    years_lasted: input.year,
    furthest_era: input.furthestEra,
    cause: cause?.[0] ?? "unknown",
    last_population: input.lastPopulation,
    knowledge: input.knowledge,
  };
}
