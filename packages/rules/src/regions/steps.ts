import type { YearStepHandler } from "../year/pipeline";
import type { YearState } from "../year/state";
import { applyMigration } from "./engine";

/**
 * Moves the year's migrants, straight after the tally. They produced nothing
 * this year, and from here on every step sees them in the region they moved
 * to: its crowding, its hunger and its disasters are theirs.
 */
export const migration: YearStepHandler = {
  name: "migration",
  run(state): YearState {
    const characters = applyMigration(state);
    const moved = characters.filter(
      (character, index) => character.regionId !== state.characters[index]!.regionId,
    ).length;
    return moved > 0 ? { ...state, characters } : state;
  },
};
