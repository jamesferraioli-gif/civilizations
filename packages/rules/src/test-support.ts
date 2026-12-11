/* eslint-disable civ/no-numeric-literals -- Fixtures for tests, not game rules. */
import type { YearActionType, YearCharacter, YearRegion, YearState } from "./year";

/** Builders for test worlds. Not part of the rules. */

export const person = (id: number, overrides: Partial<YearCharacter> = {}): YearCharacter => ({
  id,
  lineageId: id,
  regionId: 1,
  bornYear: 1,
  gold: 0,
  missedTurns: 0,
  action: "work",
  submitted: true,
  dilemmaAnswer: null,
  targetRegionId: null,
  targetProjectId: null,
  alive: true,
  causeOfDeath: null,
  ...overrides,
});

/** `count` characters with ids from `firstId`, each shaped by `overrides`. */
export const crowd = (
  count: number,
  overrides: (index: number) => Partial<YearCharacter> = () => ({}),
  firstId = 1,
): YearCharacter[] =>
  Array.from({ length: count }, (_, index) => person(firstId + index, overrides(index)));

export const doing = (count: number, action: YearActionType, firstId = 1, regionId = 1) =>
  crowd(count, () => ({ action, regionId }), firstId);

export const region = (id: number, foodReserve = 0): YearRegion => ({
  id,
  name: id === 1 ? "Homeland" : `Region ${id}`,
  terrain: "river_valley",
  capacity: 150,
  discovered: true,
  foodReserve,
});

export const world = (
  characters: YearCharacter[],
  overrides: Partial<YearState["world"]> = {},
  reserves: number[] = [0],
): YearState => ({
  world: {
    id: 1,
    year: 50,
    era: 1,
    seed: 777,
    knowledge: 0,
    stability: 100,
    lastCataclysmYear: null,
    outputMultiplier: 1,
    outputPenaltyUntilYear: null,
    ...overrides,
  },
  regions: reserves.map((reserve, index) => region(index + 1, reserve)),
  characters,
  queue: [],
  births: [],
  summary: {},
});
