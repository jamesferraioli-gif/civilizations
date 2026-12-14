/* eslint-disable civ/no-numeric-literals -- A test harness, not game rules. */
import { checkAdvancement, eraCheck } from "./eras/advance";
import { upkeepFloor } from "./eras/regression";
import { getEra } from "./eras/table";
import type { Ruleset } from "./ruleset/schema";
import { SKILL_CATALOGUE } from "./skills/catalogue";
import { attrition } from "./year/attrition";
import { stepContext } from "./year/pipeline";
import type { YearCharacter, YearState } from "./year/state";
import { tally } from "./year/tally";

/**
 * A seeded world runner for the era rules.
 *
 * It plays a world year by year through the real steps (tally, era check,
 * attrition, upkeep floor) with a made-up population that behaves sensibly: a
 * share explore, the rest work, and people take up the next era's gateway skill
 * a few at a time. The population is kept the same size: whoever a die-off takes
 * is replaced, so the runner measures the era rules and not survival.
 *
 * The same seed always plays the same world.
 */

export interface RunnerOptions {
  seed: number;
  ruleset: Ruleset;
  /** Stop after this many years. */
  years: number;
  /** Stop on reaching this era. */
  untilEra?: number;
  people?: number;
  /** Share exploring each year. */
  explorers?: number;
  /** Share of the population taking up the next gateway skill each year. */
  adoptPerYear?: number;
  /** How far past the required share adoption goes before it stops. */
  overshoot?: number;
  /** Carried into the first year: an era, knowledge, and so on. */
  start?: Partial<YearState["world"]>;
  /** The skill each person starts with, by their place in line. Nobody has one by default. */
  startSkill?: (index: number) => string | null;
}

export interface RunnerYear {
  year: number;
  /** The era the year ended in. */
  era: number;
  knowledge: number;
  living: number;
  /** True in the year an era began. */
  advanced: boolean;
  /** True in the year the transition's die-off came. */
  transitionResolved: boolean;
  /** The share the year's die-off took, 0 when there was none. */
  toll: number;
  /** True in a year the civilization fell back an era. */
  fell: boolean;
}

/** A ruleset in which nothing but an era's transition can kill, and food never runs short. */
export function quietRuleset(base: Ruleset, transitions: boolean): Ruleset {
  const none = { baseChance: 0, growth: 0, maxChance: 0 };
  return {
    ...base,
    attrition: {
      ...base.attrition,
      triggers: {
        era_transition: base.attrition.triggers.era_transition,
        skill_out_of_band: none,
        food_shortage_or_surplus: none,
        density: none,
        low_stability: none,
      },
    },
    eras: transitions
      ? base.eras
      : {
          ...base.eras,
          // The die-off never comes: a world that is never knocked back.
          transition: {
            ...base.eras.transition,
            firstYear: 100_000,
            certainFromYear: 100_001,
          },
        },
  };
}

export function runWorld(options: RunnerOptions): RunnerYear[] {
  const { seed, ruleset } = options;
  const people = options.people ?? 300;
  const explorers = options.explorers ?? 0.15;
  const adoptPerYear = options.adoptPerYear ?? 0.05;
  const overshoot = options.overshoot ?? 0.05;

  let characters: YearCharacter[] = Array.from({ length: people }, (_, index) => ({
    id: index + 1,
    lineageId: index + 1,
    regionId: 1,
    bornYear: 1,
    gold: 0,
    missedTurns: 0,
    action: "work",
    submitted: true,
    dilemmaAnswer: null,
    targetRegionId: null,
    targetProjectId: null,
    skillId: options.startSkill?.(index) ?? null,
    skillLevel: options.startSkill?.(index) ? 1 : 0,
    skillSinceYear: null,
    alive: true,
    causeOfDeath: null,
  }));
  let world: YearState["world"] = {
    id: 1,
    year: 1,
    era: 1,
    seed,
    knowledge: 0,
    stability: 100,
    lastCataclysmYear: null,
    outputMultiplier: 1,
    outputPenaltyUntilYear: null,
    eraStartedYear: 1,
    peakLiving: people,
    highestEra: 1,
    ...options.start,
  };
  const history: RunnerYear[] = [];

  for (let step = 0; step < options.years; step++) {
    const year = world.year;
    // People take up the next era's gateway skill, a few each year, until
    // comfortably past the share the era needs.
    const next = getEra(null, world.era + 1);
    if (next?.gatewaySkillId) {
      const holders = characters.filter((entry) => entry.skillId === next.gatewaySkillId).length;
      const wanted = Math.ceil(people * (next.gatewayShare + overshoot));
      const toAdopt = Math.min(Math.ceil(people * adoptPerYear), Math.max(wanted - holders, 0));
      // Those with no skill go first, then those whose skill is oldest, so the
      // present era keeps the people it needs.
      const eraOfSkill = (entry: YearCharacter) =>
        SKILL_CATALOGUE.find((skill) => skill.id === entry.skillId)?.era ?? 0;
      const switching = new Set(
        characters
          .filter((entry) => entry.skillId !== next.gatewaySkillId)
          .sort((a, b) => eraOfSkill(a) - eraOfSkill(b) || a.id - b.id)
          .slice(0, toAdopt)
          .map((entry) => entry.id),
      );
      characters = characters.map((entry) =>
        switching.has(entry.id)
          ? { ...entry, skillId: next.gatewaySkillId, skillLevel: 1, skillSinceYear: year }
          : entry,
      );
    }
    // The last in line explore; everyone else works.
    const exploring = Math.round(people * explorers);
    characters = characters.map((entry, index) => ({
      ...entry,
      alive: true,
      causeOfDeath: null,
      action: index >= people - exploring ? "explore" : "work",
    }));

    let state: YearState = {
      world: { ...world, year },
      skills: SKILL_CATALOGUE,
      regions: [
        {
          id: 1,
          name: "Homeland",
          terrain: "river_valley",
          capacity: 100_000,
          discovered: true,
          // Always two years in store: neither hunger nor glut.
          foodReserve: people * 2,
        },
      ],
      characters,
      queue: [],
      births: [],
      summary: {},
    };
    const run = (handler: typeof tally) =>
      handler.run(state, stepContext(state.world, handler.name, ruleset));
    const eraBefore = state.world.era;
    state = run(tally);
    const tallied = state.summary.tally as { knowledge: { total: number } };
    state = { ...state, world: { ...state.world, knowledge: tallied.knowledge.total } };
    state = run(eraCheck);
    const advanced = state.world.era > eraBefore;
    const hadTransition = !!state.world.transition;
    state = run(attrition);
    const transitionResolved = hadTransition && !state.world.transition;
    const died = state.characters.filter((entry) => !entry.alive).length;
    const eraAfterDeaths = state.world.era;
    state = run(upkeepFloor);

    history.push({
      year,
      era: state.world.era,
      knowledge: state.world.knowledge,
      living: people - died,
      advanced,
      transitionResolved,
      toll: died / people,
      fell: state.world.era < eraAfterDeaths,
    });
    // Whoever died is replaced by someone with no skill.
    characters = state.characters.map((entry) =>
      entry.alive ? entry : { ...entry, skillId: null, skillLevel: 0, skillSinceYear: null },
    );
    world = { ...state.world, year: year + 1 };
    if (options.untilEra !== undefined && world.era >= options.untilEra) break;
  }
  return history;
}

/** What a world's check says this year, for tests that want the reasons. */
export function advancementOf(state: YearState, ruleset: Ruleset) {
  return checkAdvancement(state, ruleset);
}
