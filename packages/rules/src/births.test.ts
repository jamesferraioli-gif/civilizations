import { describe, expect, it } from "vitest";
import {
  RULESET_DEFAULTS,
  type Ruleset,
  type YearCharacter,
  type YearState,
  admitFromQueue,
  births,
  birthsAllowed,
  createStepRegistry,
  isNewAge,
  isOpenForBirth,
  isYoungWorld,
  killCharacters,
  populationCap,
  projectBirthYears,
  registerStep,
  runYearSteps,
  stepContext,
} from "./index";

/** The yearly rate on its own, without the queue boost, for the tests of the rate itself. */
const ruleset: Ruleset = {
  ...RULESET_DEFAULTS,
  births: { ...RULESET_DEFAULTS.births, queueShare: 0 },
};
/** The rules as first designed: no queue boost and no open door for small worlds. */
const closed: Ruleset = { ...ruleset, births: { ...ruleset.births, openBelow: 0 } };

const people = (count: number): YearCharacter[] =>
  Array.from({ length: count }, (_, index) => ({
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
    alive: true,
    causeOfDeath: null,
  }));

const state = (living: number, queued: number): YearState => ({
  world: {
    id: 1,
    year: 5,
    era: 1,
    seed: 99,
    knowledge: 0,
    stability: 100,
    lastCataclysmYear: null,
    outputMultiplier: 1,
    outputPenaltyUntilYear: null,
  },
  regions: [
    {
      id: 1,
      name: "Homeland",
      terrain: "river_valley",
      capacity: 150,
      discovered: true,
      foodReserve: 0,
    },
  ],
  characters: people(living),
  queue: Array.from({ length: queued }, (_, index) => ({ lineageId: 1000 + index })),
  births: [],
  summary: {},
});

describe("births", () => {
  it("starts from the design's numbers", () => {
    expect(ruleset.births).toMatchObject({ yearlyRate: 0.05, minBirths: 1, childhoodYears: 3 });
    expect(populationCap(ruleset, 1)).toBe(1000);
  });

  it("admits at most 5 when 100 live and the cap is 1,000, even with 500 waiting", () => {
    expect(birthsAllowed({ living: 100, cap: 1000, queueLength: 500 }, ruleset)).toBe(5);
    expect(admitFromQueue(state(100, 500), ruleset)).toHaveLength(5);
  });

  it("admits the front of the queue, in order", () => {
    const admitted = admitFromQueue(state(100, 500), ruleset);
    expect(admitted.map((entry) => entry.lineageId)).toEqual([1000, 1001, 1002, 1003, 1004]);
  });

  it("is limited by the survivors after a die-off, with the cap unchanged", () => {
    const registry = createStepRegistry();
    registerStep(registry, "births", births);
    registerStep(registry, "attrition", {
      name: "die-off",
      run: (current) =>
        killCharacters(
          current,
          current.characters.slice(0, 60).map((entry) => entry.id),
          "famine",
        ),
    });

    // The year of the die-off: births come first, from the 100 then living.
    const first = runYearSteps(state(100, 500), registry, ruleset);
    expect(first.births).toHaveLength(5);
    expect(first.summary.births).toMatchObject({ populationCap: 1000 });

    // The next year: 40 survivors and 5 newborns, so 45 living. 5% of 45, rounded up, is 3.
    expect(populationCap(ruleset, 1)).toBe(1000);
    expect(birthsAllowed({ living: 45, cap: 1000, queueLength: 495 }, ruleset)).toBe(3);
    expect(birthsAllowed({ living: 40, cap: 1000, queueLength: 495 }, ruleset)).toBe(2);
  });

  it("gives at least the minimum when fewer than 20 live, and is otherwise proportional", () => {
    for (const living of [1, 5, 19]) {
      expect(birthsAllowed({ living, cap: 1000, queueLength: 50 }, closed)).toBe(1);
    }
    expect(birthsAllowed({ living: 20, cap: 1000, queueLength: 50 }, ruleset)).toBe(1);
    expect(birthsAllowed({ living: 21, cap: 1000, queueLength: 50 }, ruleset)).toBe(2);
    expect(birthsAllowed({ living: 200, cap: 1000, queueLength: 50 }, ruleset)).toBe(10);
    expect(birthsAllowed({ living: 400, cap: 1000, queueLength: 50 }, ruleset)).toBe(20);

    // The minimum comes from the ruleset.
    const generous = { ...closed, births: { ...closed.births, minBirths: 3 } };
    expect(birthsAllowed({ living: 5, cap: 1000, queueLength: 50 }, generous)).toBe(3);
    const none = { ...closed, births: { ...closed.births, minBirths: 0 } };
    expect(birthsAllowed({ living: 5, cap: 1000, queueLength: 50 }, none)).toBe(0);
  });

  it("has no waiting in a small world: everyone queued is born, up to 20 living", () => {
    // 5 living and 12 waiting: all 12 are born at once.
    expect(birthsAllowed({ living: 5, cap: 1000, queueLength: 12 }, ruleset)).toBe(12);
    // 5 living and 40 waiting: enough to reach 20, then the yearly rate again.
    expect(birthsAllowed({ living: 5, cap: 1000, queueLength: 40 }, ruleset)).toBe(15);
    expect(birthsAllowed({ living: 19, cap: 1000, queueLength: 40 }, ruleset)).toBe(1);
    // From 20 living, the yearly rate as designed.
    expect(birthsAllowed({ living: 20, cap: 1000, queueLength: 40 }, ruleset)).toBe(1);
    // Never past the cap, even when small.
    expect(birthsAllowed({ living: 5, cap: 8, queueLength: 40 }, ruleset)).toBe(3);
  });

  it("keeps the door open only while the world is young: a grown-up world recovers slowly", () => {
    // Never had 20 alive: everyone waiting is born, up to 20.
    expect(birthsAllowed({ living: 5, cap: 1000, queueLength: 40, peakLiving: 12 }, ruleset)).toBe(
      15,
    );
    // Once had 25 alive and fell to 5: a crisis, so the slow rate as designed.
    expect(birthsAllowed({ living: 5, cap: 1000, queueLength: 40, peakLiving: 25 }, ruleset)).toBe(
      1,
    );
    expect(isOpenForBirth({ living: 5, cap: 1000, peakLiving: 25 }, ruleset)).toBe(false);
    expect(isOpenForBirth({ living: 5, cap: 1000, peakLiving: 19 }, ruleset)).toBe(true);
    // Reaching 20 is what grows it up.
    expect(isYoungWorld(19, 19, 20)).toBe(true);
    expect(isYoungWorld(20, 0, 20)).toBe(false);
    expect(isYoungWorld(3, 20, 20)).toBe(false);
  });

  it("projects a slow recovery for a grown-up world, and a quick one for a young world", () => {
    const young = projectBirthYears(
      { queueLength: 10, living: 5, cap: 1000, nextYear: 11 },
      ruleset,
    );
    expect(young).toEqual(Array(10).fill(11));
    const grown = projectBirthYears(
      { queueLength: 10, living: 5, cap: 1000, nextYear: 11, peakLiving: 30 },
      ruleset,
    );
    expect(grown).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  });

  it("lets someone be born between years only while fewer than 20 live", () => {
    expect(isOpenForBirth({ living: 0, cap: 1000 }, ruleset)).toBe(true);
    expect(isOpenForBirth({ living: 19, cap: 1000 }, ruleset)).toBe(true);
    expect(isOpenForBirth({ living: 20, cap: 1000 }, ruleset)).toBe(false);
    expect(isOpenForBirth({ living: 5, cap: 5 }, ruleset)).toBe(false);
    expect(isOpenForBirth({ living: 5, cap: 1000 }, closed)).toBe(false);
  });

  describe("at scale", () => {
    const rules = RULESET_DEFAULTS;
    const allowed = (living: number, queueLength: number, cap: number, newAge = false) =>
      birthsAllowed({ living, cap, queueLength, newAge }, rules);

    it("adds a share of the queue to the yearly rate, so a long line clears faster", () => {
      // 200 living, 500 waiting: 10 from the rate and 50 from the queue.
      expect(allowed(200, 500, 10_000)).toBe(50);
      // A short queue barely adds anything.
      expect(allowed(200, 5, 10_000)).toBe(5);
    });

    it("never grows the world more than a quarter in a year, but always allows the rate", () => {
      // 100 living, 5,000 waiting: 5 + 500 wanted, at most 25 allowed.
      expect(allowed(100, 5_000, 10_000)).toBe(25);
    });

    it("triples births, and the ceiling, in the first year of a new age", () => {
      expect(allowed(200, 500, 10_000, true)).toBe(150);
      expect(allowed(100, 5_000, 10_000, true)).toBe(75);
    });

    it("handles a million living and three million waiting", () => {
      // Wanted: 50,000 + 300,000. Ceiling: 250,000. Most a year: 100,000.
      expect(allowed(1_000_000, 3_000_000, 2_000_000)).toBe(100_000);
      // Even a new age never passes the most a year.
      expect(allowed(1_000_000, 3_000_000, 2_000_000, true)).toBe(100_000);
      // And never the cap: a full world only replaces its dead.
      expect(allowed(999_990, 3_000_000, 1_000_000)).toBe(10);
      expect(allowed(1_000_000, 3_000_000, 1_000_000)).toBe(0);
    });

    it("gets slower in relative terms, never faster, as the queue grows past what a day can take", () => {
      let last = 0;
      for (const queue of [1_000, 10_000, 100_000, 1_000_000, 10_000_000]) {
        const born = allowed(500_000, queue, 5_000_000);
        expect(born).toBeGreaterThanOrEqual(last);
        expect(born).toBeLessThanOrEqual(100_000);
        last = born;
      }
    });

    it("knows a new age only for its first year, and never for the first era", () => {
      const world = (year: number, era: number, eraStartedYear: number | null) => ({
        year,
        era,
        eraStartedYear,
      });
      // The era began during year 40, after its births: the boom is year 41's.
      expect(isNewAge(world(40, 2, 40), rules)).toBe(false);
      expect(isNewAge(world(41, 2, 40), rules)).toBe(true);
      expect(isNewAge(world(42, 2, 40), rules)).toBe(false);
      expect(isNewAge(world(5, 1, 1), rules)).toBe(false);
      expect(isNewAge(world(40, 2, null), rules)).toBe(false);
      const off = { ...rules, births: { ...rules.births, newAgeYears: 0 } };
      expect(isNewAge(world(41, 2, 40), off)).toBe(false);
    });
  });

  it("admits nobody from an empty queue", () => {
    expect(birthsAllowed({ living: 0, cap: 1000, queueLength: 0 }, ruleset)).toBe(0);
    expect(birthsAllowed({ living: 100, cap: 1000, queueLength: 0 }, ruleset)).toBe(0);
  });

  it("starts an empty world with a founding band, or the minimum when the band is off", () => {
    expect(birthsAllowed({ living: 0, cap: 1000, queueLength: 500 }, ruleset)).toBe(20);
    expect(birthsAllowed({ living: 0, cap: 1000, queueLength: 3 }, ruleset)).toBe(3);
    const noBand = { ...closed, births: { ...closed.births, foundingBand: 0 } };
    expect(birthsAllowed({ living: 0, cap: 1000, queueLength: 500 }, noBand)).toBe(1);
  });

  it("never passes the cap, counting only the living", () => {
    expect(birthsAllowed({ living: 998, cap: 1000, queueLength: 500 }, ruleset)).toBe(2);
    expect(birthsAllowed({ living: 1000, cap: 1000, queueLength: 500 }, ruleset)).toBe(0);
    expect(birthsAllowed({ living: 1200, cap: 1000, queueLength: 500 }, ruleset)).toBe(0);
  });

  it("is not thrown off by floating-point error", () => {
    // 140 x 0.05 is 7.000000000000001 in floating point.
    expect(birthsAllowed({ living: 140, cap: 10_000, queueLength: 500 }, ruleset)).toBe(7);
    for (let living = 20; living <= 2000; living += 20) {
      expect(birthsAllowed({ living, cap: 100_000, queueLength: 10_000 }, ruleset)).toBe(
        living / 20,
      );
    }
  });

  it("uses the nearest earlier era's cap for an era with none of its own", () => {
    const caps = {
      ...ruleset,
      births: { ...ruleset.births, populationCapByEra: { "1": 1000, "3": 5000 } },
    };
    expect([1, 2, 3, 4].map((era) => populationCap(caps, era))).toEqual([1000, 1000, 5000, 5000]);
  });

  it("puts newborns in the homeland, and has none without a discovered region", () => {
    const after = births.run(state(100, 10), stepContext(state(100, 10).world, "births", ruleset));
    expect(after.births).toEqual(
      [1000, 1001, 1002, 1003, 1004].map((lineageId) => ({ lineageId, regionId: 1 })),
    );
    expect(after.summary.births).toEqual({
      born: 5,
      waiting: 5,
      populationCap: 1000,
      newAge: false,
      heldBack: null,
    });

    const lost = { ...state(100, 10), regions: [] };
    expect(births.run(lost, stepContext(state(100, 10).world, "births", ruleset)).births).toEqual(
      [],
    );
  });

  describe("projected birth years", () => {
    const project = (queueLength: number, living: number, cap = 1000) =>
      projectBirthYears({ queueLength, living, cap, nextYear: 11 }, ruleset);

    it("plays births forward: later in line is never earlier", () => {
      // 100 living: 5 next year, then 6 from 105, then 6 from 111.
      const years = project(17, 100);
      expect(years).toEqual([11, 11, 11, 11, 11, 12, 12, 12, 12, 12, 12, 13, 13, 13, 13, 13, 13]);
      const long = project(400, 100);
      for (let index = 1; index < long.length; index++) {
        expect(long[index]!).toBeGreaterThanOrEqual(long[index - 1]!);
      }
    });

    it("moves earlier when more are living, and later when fewer are", () => {
      const last = (living: number) => project(60, living).at(-1)!;
      expect(last(400)).toBeLessThan(last(100));
      expect(last(100)).toBeLessThan(last(10));
    });

    it("is one a year for a tiny population, under the rules as first designed", () => {
      expect(
        projectBirthYears({ queueLength: 4, living: 3, cap: 1000, nextYear: 11 }, closed),
      ).toEqual([11, 12, 13, 14]);
    });

    it("is this year for everyone, while a small world has room", () => {
      expect(project(4, 3)).toEqual([11, 11, 11, 11]);
      // 25 waiting with 3 living: 17 now, to reach 20; then 5% of the living,
      // rounded up: 1 from 20, then 2 a year from 21.
      const years = project(25, 3);
      expect(years.filter((year) => year === 11)).toHaveLength(17);
      expect(years.slice(17)).toEqual([12, 13, 13, 14, 14, 15, 15, 16]);
    });

    it("is null for places the world has no room for", () => {
      expect(project(4, 998)).toEqual([11, 11, null, null]);
      expect(project(2, 1000)).toEqual([null, null]);
    });

    it("is empty for an empty queue", () => {
      expect(project(0, 100)).toEqual([]);
    });
  });
});
