import {
  ERA_TABLE,
  type EraDef,
  type Ruleset,
  SKILL_CATALOGUE,
  type SkillDef,
  type YearCharacter,
  type YearRegion,
  type YearState,
  type YearStepRegistry,
  type ActiveModifier,
  type DrawnBefore,
  SITUATION_DECK,
  SITUATION_STEP,
  applyConditionEffects,
  deployedRegistry,
  drawSituation,
  initialPolitics,
  rngFor,
  runYearSteps,
} from "@civ/rules";
import { BOT_TYPES, type BotMix, type BotType, type Seen, chooseTurn } from "./bots";

/**
 * The in-memory world driver.
 *
 * It plays one world year by year through the rules engine's own step
 * handlers, in the deployed order, keeping characters, the queue and the land
 * in plain objects. It holds no rule of its own: who dies, who is born, when an
 * era begins and when a world ends are all decided by @civ/rules.
 *
 * The only things it does itself are what the database layer does for a real
 * world between years: turn births into characters, send the dead to the back
 * of the queue, and let a founding band straight in.
 */

export interface WorldOptions {
  seed: number;
  ruleset: Ruleset;
  mix: BotMix;
  /** The last year played. */
  years: number;
  /** The skill catalogue. Left out: the one in the rules engine. */
  skills?: readonly SkillDef[];
  /** The era table. Left out: the one in the rules engine. */
  eras?: readonly EraDef[];
  registry?: YearStepRegistry;
  /** Called with each year as it resolved, for looking closely at one world. */
  onYear?: (after: YearState, living: number) => void;
}

/** What one world did, kept small enough to send between threads. */
export interface WorldRecord {
  seed: number;
  /** The last year played. */
  years: number;
  ended: "extinct" | "horizon";
  /** What took the most in the final year of a world that died out. */
  cause: string | null;
  highestEra: number;
  finalEra: number;
  /** The first year each era was reached, by era number. Era 1 is year 1. */
  reached: Record<number, number>;
  regressions: number;
  peakLiving: number;
  /** Each die-off's toll, by the trigger that brought it. */
  tolls: Record<string, number[]>;
  /** Each cataclysm's toll, by tier. */
  cataclysms: Record<string, number[]>;
  /**
   * Die-off years only: how many of each kind of bot were alive when the year
   * began, and how many of them the die-off or cataclysm took.
   */
  exposure: Record<BotType, { alive: number; died: number }>;
}

const HALF = 0.5;

/** Causes that are not a die-off: they are left out of the prepared-to-unprepared ratio. */
const NOT_A_DIE_OFF = new Set(["starvation", "sickness", "wipe_out"]);

/** Plays one world. The same options always play the same world. */
export function playWorld(options: WorldOptions): WorldRecord {
  const { seed, ruleset, mix } = options;
  const skills = options.skills ?? SKILL_CATALOGUE;
  const eras = options.eras ?? ERA_TABLE;
  const registry = options.registry ?? deployedRegistry();
  const setup = rngFor(seed, 0, "simulator.setup");

  // Who plays, and how: drawn once, in lineage order.
  const types = new Map<number, BotType>();
  for (let lineageId = 1; lineageId <= mix.population; lineageId++) {
    let roll = setup.next();
    let type: BotType = BOT_TYPES[BOT_TYPES.length - 1]!;
    for (const candidate of BOT_TYPES) {
      roll -= mix.shares[candidate];
      if (roll < 0) {
        type = candidate;
        break;
      }
    }
    types.set(lineageId, type);
  }

  let nextCharacterId = 1;
  const newborn = (lineageId: number, regionId: number, year: number): YearCharacter => ({
    id: nextCharacterId++,
    lineageId,
    regionId,
    bornYear: year,
    gold: 0,
    missedTurns: 0,
    action: ruleset.turn.defaultAction,
    submitted: false,
    dilemmaAnswer: null,
    targetRegionId: null,
    targetProjectId: null,
    skillId: null,
    skillLevel: 0,
    skillSinceYear: null,
    learnFromYear: year + ruleset.births.childhoodYears,
    learn: null,
    alive: true,
    causeOfDeath: null,
  });

  let world: YearState["world"] = {
    id: 1,
    year: 1,
    era: 1,
    seed,
    knowledge: 0,
    stability: ruleset.stability.max,
    lastCataclysmYear: null,
    outputMultiplier: 1,
    outputPenaltyUntilYear: null,
    eraStartedYear: 1,
    politics: initialPolitics(1, 1),
    peakLiving: 0,
    highestEra: 1,
    yearsBelowFloor: 0,
    regressionCount: 0,
    accumulatedIndustry: 0,
  };
  const regionLinks: [number, number][] = [];
  let regions: YearRegion[] = [
    {
      id: 1,
      name: "Homeland",
      terrain: ruleset.world.homelandTerrain,
      capacity: ruleset.world.homelandCapacity,
      discovered: true,
      foodReserve: 0,
    },
  ];
  let living: YearCharacter[] = [];
  let queue: number[] = [...types.keys()];
  // The situation each year faces, drawn at the end of the year before as the
  // worker does; and whatever lasting effects past years have left behind.
  const deck = SITUATION_DECK.map((card, index) => ({ ...card, id: index + 1 }));
  const drawn: DrawnBefore[] = [];
  let card: (typeof deck)[number] | null = null;
  let modifiers: ActiveModifier[] = [];
  // How many were alive at the start of each recent year, newest first.
  const recent: number[] = [];
  let riskHigh = false;

  const record: WorldRecord = {
    seed,
    years: 0,
    ended: "horizon",
    cause: null,
    highestEra: 1,
    finalEra: 1,
    reached: { 1: 1 },
    regressions: 0,
    peakLiving: 0,
    tolls: {},
    cataclysms: {},
    exposure: {
      prepared: { alive: 0, died: 0 },
      follower: { alive: 0, died: 0 },
      unprepared: { alive: 0, died: 0 },
      lazy: { alive: 0, died: 0 },
    },
  };

  for (let year = 1; year <= options.years; year++) {
    // A young world lets everyone straight in until its founding band is full.
    const peak = Math.max(world.peakLiving ?? 0, living.length);
    if (peak < ruleset.births.openBelow) {
      const joining = queue.slice(0, Math.max(ruleset.births.openBelow - living.length, 0));
      queue = queue.slice(joining.length);
      living = [...living, ...joining.map((lineageId) => newborn(lineageId, 1, year))];
    }
    if (living.length === 0) break;
    recent.unshift(living.length);
    if (recent.length > ruleset.collapse.windowYears) recent.pop();
    world = {
      ...world,
      year,
      peakLiving: Math.max(peak, living.length),
      recentLiving: [...recent],
    };

    // What anyone can see before choosing: last year's totals, never this year's choices.
    const held = new Map<string, number>();
    for (const character of living) {
      if (character.skillId) held.set(character.skillId, (held.get(character.skillId) ?? 0) + 1);
    }
    const here = eras.find((era) => era.number === world.era) ?? eras[0]!;
    const next = eras.find((era) => era.number === world.era + 1);
    const gatewaySkill = skills.find((skill) => skill.id === next?.gatewaySkillId);
    const reserve = regions.reduce((total, region) => total + region.foodReserve, 0);
    const count = living.length;
    const seen: Seen = {
      year,
      era: world.era,
      reserveYears: reserve / Math.max(count * ruleset.stoneAge.foodPerPerson, 1),
      share: (skillId) => (held.get(skillId) ?? 0) / count,
      bandMax: (skill) => skill.safeBandMax * here.bandNarrowing,
      gateway: next && gatewaySkill ? { skill: gatewaySkill, required: next.gatewayShare } : null,
      knowledgeShort: !!next && world.knowledge < next.knowledgeTarget,
      yearsToGo: Math.max(here.minYears - (year - (world.eraStartedYear ?? 1) + 1), 0),
      riskHigh,
    };
    const choices = rngFor(seed, year, "simulator.turns");
    const sides = card?.kind === "dilemma" ? card.effect.dilemmaEffect : undefined;
    const answers = rngFor(seed, year, "simulator.answers");
    const characters = living.map((character) => {
      const type = types.get(character.lineageId)!;
      const turn = chooseTurn(character, type, seen, skills, mix, ruleset, choices);
      if (!sides) return { ...turn, dilemmaAnswer: null };
      // The careful answer for the common good, the careless for themselves,
      // the rest either way; and nobody who missed the turn answers at all.
      const coin = answers.chance(HALF);
      const other = sides.commonGood === "a" ? "b" : "a";
      const answer = !turn.submitted
        ? null
        : type === "prepared"
          ? sides.commonGood
          : type === "unprepared"
            ? other
            : coin
              ? sides.commonGood
              : other;
      return { ...turn, dilemmaAnswer: answer };
    });
    const condition = applyConditionEffects(card?.kind === "condition" ? card.effect : null);

    const after = runYearSteps(
      {
        world,
        skills,
        eras,
        regions,
        regionLinks,
        characters,
        conditions: {
          foodMultiplier: condition.foodOutput,
          workMultiplier: condition.workOutput,
          discoveryMultiplier: condition.exploreChance,
          restRiskMultiplier: condition.restRisk,
        },
        situation: card
          ? {
              id: card.id,
              key: card.key,
              kind: card.kind,
              ...(sides ? { dilemmaEffect: sides } : {}),
            }
          : null,
        dilemma: sides ? { commonGood: sides.commonGood, carried: null } : null,
        modifiers,
        queue: queue.map((lineageId) => ({ lineageId })),
        births: [],
        summary: {},
      },
      registry,
      ruleset,
    );

    // What the year did, for the report.
    const dead = after.characters.filter((character) => !character.alive);
    const struck = after.cataclysm ?? null;
    if (struck) (record.cataclysms[struck.tier] ??= []).push(struck.tollPct);
    const dieOff = after.attrition ?? null;
    if (dieOff) {
      for (const factor of dieOff.factors.triggers) {
        const toll = Math.min(factor.expectedToll * dieOff.luck, ruleset.attrition.stackingCap);
        (record.tolls[factor.trigger] ??= []).push(toll);
      }
    }
    if (struck || dieOff) {
      for (const character of after.characters) {
        const exposed = record.exposure[types.get(character.lineageId)!];
        exposed.alive++;
        if (!character.alive && !NOT_A_DIE_OFF.has(character.causeOfDeath ?? "")) exposed.died++;
      }
    }
    const risks = (after.summary.attrition as { risks?: { level: string }[] } | undefined)?.risks;
    riskHigh = (risks ?? []).some((risk) => risk.level === "high" || risk.level === "severe");

    // What the database does between years.
    const born = new Set(after.births.map((birth) => birth.lineageId));
    queue = [
      ...queue.filter((lineageId) => !born.has(lineageId)),
      ...dead.map((character) => character.lineageId),
    ];
    living = [
      ...after.characters.filter((character) => character.alive),
      ...after.births.map((birth) => newborn(birth.lineageId, birth.regionId, year)),
    ];
    regions = after.regions.map((region) => ({ ...region }));
    // Regions found this year join the map, as the worker would save them.
    for (const found of after.newRegions ?? []) {
      const id = regions.length + 1;
      regions.push({
        id,
        name: found.name,
        terrain: found.terrain,
        capacity: found.capacity,
        discovered: true,
        foodReserve: 0,
        mapX: found.mapX,
        mapY: found.mapY,
      });
      for (const other of found.linkedRegionIds) regionLinks.push([other, id]);
    }
    world = { ...after.world, knowledge: Math.round(after.world.knowledge) };
    // Effects that have run their course are dropped; next year's card is drawn.
    modifiers = (after.modifiers ?? []).filter((modifier) => modifier.endsYear > year);
    if (card) drawn.unshift({ id: card.id, kind: card.kind });
    const nextId = drawSituation(
      ruleset,
      world.era,
      rngFor(seed, year + 1, SITUATION_STEP),
      drawn,
      deck,
    );
    card = deck.find((candidate) => candidate.id === nextId) ?? null;

    options.onYear?.(after, living.length);
    record.years = year;
    record.finalEra = world.era;
    record.peakLiving = Math.max(record.peakLiving, living.length);
    record.regressions = world.regressionCount ?? 0;
    if (world.era > record.highestEra) {
      record.highestEra = world.era;
      record.reached[world.era] = year;
    }

    // Nobody left: the world is over, whoever is waiting to be born.
    if (after.characters.every((character) => !character.alive)) {
      const causes = new Map<string, number>();
      for (const character of dead) {
        const cause = character.causeOfDeath ?? "unknown";
        causes.set(cause, (causes.get(cause) ?? 0) + 1);
      }
      record.ended = "extinct";
      record.cause =
        [...causes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ??
        "unknown";
      break;
    }
  }
  return record;
}
