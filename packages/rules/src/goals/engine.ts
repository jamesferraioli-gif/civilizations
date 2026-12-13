import type { Rng } from "../rng";
import type { YearStepHandler } from "../year/pipeline";
import { type YearState, withSummary } from "../year/state";
import type { GoalDef, GoalUpdate } from "./schema";

/** How many goals a life has. Fixed by the design: three. */
// eslint-disable-next-line civ/no-numeric-literals -- The design's fixed count, not a tunable.
export const GOALS_PER_LIFE = 3;

/**
 * Draws a new life's goals: different from each other, from the goals of the
 * era the character is born into and the general pool, and avoiding the last
 * life's goals where the pool is big enough to.
 *
 * The caller passes a stream keyed by the character, so a replayed birth draws
 * the same three and nobody can reroll by asking again.
 */
export function drawGoals(
  era: number,
  catalogue: readonly GoalDef[],
  rng: Rng,
  previous: readonly string[] = [],
): string[] {
  const pool = catalogue.filter((goal) => goal.era === null || goal.era === era);
  const fresh = pool.filter((goal) => !previous.includes(goal.id));
  const from = (fresh.length >= GOALS_PER_LIFE ? fresh : pool).map((goal) => goal.id).sort();
  const drawn: string[] = [];
  while (drawn.length < GOALS_PER_LIFE && from.length > 0) {
    const pick = Math.min(Math.floor(rng.next() * from.length), from.length - 1);
    drawn.push(...from.splice(pick, 1));
  }
  return drawn;
}

/** True when the year had a die-off: starvation, attrition or a cataclysm that killed. */
export function hadDieOff(state: YearState): boolean {
  const deaths = (key: string) =>
    (state.summary[key] as { deaths?: number } | undefined)?.deaths ?? 0;
  return deaths("starvation") > 0 || deaths("attrition") > 0 || deaths("cataclysm") > 0;
}

/**
 * Each gateway learner's place in line this year, counted on from those who
 * learned the skill in earlier years. Ordered by when the action was submitted,
 * then by character, so a rerun gives the same places.
 */
export function gatewayRanks(state: YearState): Map<number, number> {
  const gateways = new Set(
    (state.skills ?? []).filter((skill) => skill.isGateway).map((skill) => skill.id),
  );
  const submitted = new Map(
    state.characters.map((character) => [character.id, character.submittedAt ?? 0]),
  );
  const ranks = new Map<number, number>();
  const counted = new Map<string, number>();
  const learners = (state.learned ?? [])
    .filter((entry) => entry.mode === "learn" && gateways.has(entry.skillId))
    .slice()
    .sort(
      (a, b) =>
        (submitted.get(a.characterId) ?? 0) - (submitted.get(b.characterId) ?? 0) ||
        a.characterId - b.characterId,
    );
  for (const learner of learners) {
    const before = state.world.learnedBefore?.[learner.skillId] ?? 0;
    const place = before + (counted.get(learner.skillId) ?? 0) + 1;
    counted.set(learner.skillId, (counted.get(learner.skillId) ?? 0) + 1);
    ranks.set(learner.characterId, place);
  }
  return ranks;
}

/**
 * Judges every survivor's unfinished goals against the year. Only the living
 * make progress: a character who died this year completes nothing. A finished
 * goal is never judged again, so it can never pay twice.
 */
export function evaluateGoals(state: YearState): GoalUpdate[] {
  const catalogue = new Map((state.goalCatalogue ?? []).map((goal) => [goal.id, goal]));
  const dieOff = hadDieOff(state);
  const discoverers = new Map<number, number>();
  for (const discovery of state.discoveries ?? []) {
    discoverers.set(discovery.characterId, (discoverers.get(discovery.characterId) ?? 0) + 1);
  }
  const contributors = new Set(state.projectContributors ?? []);
  const ranks = gatewayRanks(state);
  const year = state.world.year;

  const updates: GoalUpdate[] = [];
  for (const character of state.characters) {
    if (!character.alive) continue;
    for (const held of character.goals ?? []) {
      const goal = catalogue.get(held.goalId);
      if (!goal || held.completedYear !== null) continue;
      const { type, target } = goal.condition;

      let progress = held.progress;
      let completed = false;
      if (type === "gateway_first_n") {
        // One chance: learning a gateway skill, early enough.
        const place = ranks.get(character.id);
        if (place !== undefined && place <= target) {
          progress = target;
          completed = true;
        }
      } else {
        const gained =
          type === "survive_years"
            ? 1
            : type === "survive_die_off"
              ? Number(dieOff)
              : type === "make_discovery"
                ? (discoverers.get(character.id) ?? 0)
                : Number(contributors.has(character.id));
        progress = Math.min(held.progress + gained, target);
        completed = progress >= target;
      }

      if (progress !== held.progress || completed) {
        updates.push({
          characterId: character.id,
          lineageId: character.lineageId,
          goalId: goal.id,
          progress,
          completedYear: completed ? year : null,
          completed,
        });
      }
    }
  }
  return updates;
}

/** The step: runs when the year closes, after the last death and before gold is paid. */
export const goals: YearStepHandler = {
  name: "goals",
  run(state) {
    if (!state.goalCatalogue || state.goalCatalogue.length === 0) return state;
    const updates = evaluateGoals(state);
    // Published: how many goals were completed. Never whose.
    return withSummary({ ...state, goalUpdates: updates }, "goals", {
      completed: updates.filter((update) => update.completed).length,
    });
  },
};
