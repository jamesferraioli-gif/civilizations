import { ACTION_TYPES, type ActionType } from "@civ/db";

/**
 * Which of the six base actions a character may take this year.
 *
 * Pure: everything it needs is passed in. The turn screen shows the result, and
 * submitting an action is checked against the same function, so the two can
 * never disagree.
 */

export const ACTION_LABELS: Record<ActionType, string> = {
  work: "Work",
  explore: "Explore",
  build: "Build",
  rest: "Rest",
  learn: "Learn",
  migrate: "Migrate",
};

export interface ActionAvailability {
  action_type: ActionType;
  label: string;
  enabled: boolean;
  /** Why the action is disabled. Null when it is enabled. */
  reason: string | null;
}

export interface AvailabilityInput {
  /** The world's current year. */
  worldYear: number;
  /** The year the character was born. */
  bornYear: number;
  /** Years after birth before a character may learn: the ruleset's `births.childhoodYears`. */
  childhoodYears: number;
  /** How many discovered regions exist besides the one the character lives in. */
  otherRegionCount: number;
}

const years = (count: number) => `${count} ${count === 1 ? "year" : "years"}`;

function disabledReason(action: ActionType, input: AvailabilityInput): string | null {
  switch (action) {
    case "learn":
      return input.worldYear - input.bornYear < input.childhoodYears
        ? `Newborns cannot learn for ${years(input.childhoodYears)}`
        : null;
    case "migrate":
      return input.otherRegionCount === 0
        ? "There is nowhere to migrate to yet. Only one region has been discovered"
        : null;
    // Build needs a project to work on. Until shared projects exist it is
    // allowed with no target, and stored as chosen.
    case "build":
    case "work":
    case "explore":
    case "rest":
      return null;
  }
}

/** All six actions, in their fixed order, each enabled or disabled with a reason. */
export function actionAvailability(input: AvailabilityInput): ActionAvailability[] {
  return ACTION_TYPES.map((action) => {
    const reason = disabledReason(action, input);
    return { action_type: action, label: ACTION_LABELS[action], enabled: reason === null, reason };
  });
}
