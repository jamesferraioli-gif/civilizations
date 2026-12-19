import { ACTION_TYPES, type ActionType, type TurnContext } from "@civ/db";
import { type Ruleset, effortFoodCost, foodProduced } from "@civ/rules";

/**
 * Which of the six base actions a character may take this year, and what each
 * one is for.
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

/** What each action does, and what it risks, in words. The numbers live in the ruleset. */
const ACTION_TEXT: Record<ActionType, { effect: string; risk_note: string }> = {
  work: {
    effect: "Gather food for everyone.",
    risk_note: "No extra risk.",
  },
  explore: {
    effect: "Search for new lands and discoveries.",
    risk_note: "Riskier than staying close to home.",
  },
  build: {
    effect: "Put a year of labour into a shared project.",
    risk_note: "No extra risk.",
  },
  rest: {
    effect: "Recover. You produce very little this year.",
    risk_note: "Lowers your own risk this year. Earns no gold.",
  },
  learn: {
    effect: "Spend the year learning a skill.",
    risk_note: "No extra risk.",
  },
  migrate: {
    effect: "Move to another region. You produce nothing this year.",
    risk_note: "You face the risks of the region you move to.",
  },
};

export interface ActionAvailability {
  action_type: ActionType;
  label: string;
  effect: string;
  risk_note: string;
  /** What the action does to the food store, in words. Everyone eats whatever they do. */
  food_note: string;
  enabled: boolean;
  /** Why the action is disabled. Null when it is enabled. */
  reason: string | null;
}

export interface AvailabilityInput {
  /** The world's current year. */
  worldYear: number;
  /** The first year the character may learn. */
  learnFromYear: number;
  /** Length of the newborn lock, for the message: the ruleset's `births.childhoodYears`. */
  childhoodYears: number;
  /** How many discovered regions exist besides the one the character lives in. */
  otherRegionCount: number;
  /** The world's era. 1 is the Stone Age. */
  era: number;
  /** How many shared projects are being built in the character's region. Missing: not known, so not checked. */
  openProjectCount?: number;
  /** Food a year of each action gathers and uses up, beyond what everyone eats. */
  food: Record<ActionType, { gathered: number; extraUsed: number; eaten: number }>;
}

/** The first era in which anything can be built. */
const FIRST_BUILDING_ERA = 2;

const years = (count: number) => `${count} ${count === 1 ? "year" : "years"}`;

function disabledReason(action: ActionType, input: AvailabilityInput): string | null {
  switch (action) {
    case "learn":
      return input.worldYear < input.learnFromYear
        ? `Newborns cannot learn for ${years(input.childhoodYears)}`
        : null;
    case "migrate":
      return input.otherRegionCount === 0
        ? "There is nowhere to migrate to yet. Only one region has been discovered"
        : null;
    // Nothing is built in the Stone Age. From the next era on, Build needs a
    // project being built in the character's own region.
    case "build":
      if (input.era < FIRST_BUILDING_ERA) return "Nothing can be built in the Stone Age";
      return input.openProjectCount === 0 ? "Nothing is being built in your region just now" : null;
    case "work":
    case "explore":
    case "rest":
      return null;
  }
}

/**
 * What an action does to the food store. Whole numbers only: how many people a
 * year of it feeds.
 */
function foodNote(food: { gathered: number; extraUsed: number; eaten: number }): string {
  const fed = food.eaten > 0 ? Math.round(food.gathered / food.eaten) : 0;
  if (fed >= 1) {
    return `Food: gathers enough for ${fed} ${fed === 1 ? "person" : "people"}. A food skill gathers more.`;
  }
  if (food.gathered > 0) return "Food: gathers very little, less than you eat.";
  return food.extraUsed > 0
    ? "Food: gathers none, and uses extra on top of what you eat."
    : "Food: gathers none.";
}

/** All six actions, in their fixed order, each enabled or disabled with a reason. */
export function actionAvailability(input: AvailabilityInput): ActionAvailability[] {
  return ACTION_TYPES.map((action) => {
    const reason = disabledReason(action, input);
    return {
      action_type: action,
      label: ACTION_LABELS[action],
      ...ACTION_TEXT[action],
      food_note: foodNote(input.food[action]),
      enabled: reason === null,
      reason,
    };
  });
}

/** What a year of each action gathers and uses, before any skill, from the ruleset. */
function actionFood(era: number, ruleset: Ruleset): AvailabilityInput["food"] {
  return Object.fromEntries(
    ACTION_TYPES.map((action) => [
      action,
      {
        gathered: foodProduced(action, era, ruleset),
        extraUsed: effortFoodCost(action, ruleset),
        eaten: ruleset.stoneAge.foodPerPerson,
      },
    ]),
  ) as AvailabilityInput["food"];
}

/** The six actions for one player's turn, each enabled or disabled with a reason. */
export function turnAvailability(
  turn: Pick<TurnContext, "world" | "character" | "otherRegions"> &
    Partial<Pick<TurnContext, "openProjects">>,
  childhoodYears: number,
  ruleset: Ruleset,
): ActionAvailability[] {
  return actionAvailability({
    food: actionFood(turn.world.era, ruleset),
    worldYear: turn.world.year,
    learnFromYear: turn.character.learnFromYear ?? turn.character.bornYear + childhoodYears,
    childhoodYears,
    otherRegionCount: turn.otherRegions.length,
    era: turn.world.era,
    ...(turn.openProjects ? { openProjectCount: turn.openProjects.length } : {}),
  });
}
