import {
  YEAR_RESOLVED_CHANNEL,
  clearRulesetCache,
  listActiveWorlds,
  publishRuleset,
} from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import {
  RULESET_DEFAULTS,
  type YearState,
  type YearStepHandler,
  type YearStepName,
  createStepRegistry,
  killCharacters,
  livingCharacters,
  registerStep,
  withSummary,
} from "@civ/rules";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type ResolveYearDeps, rerunYear, resolveYear } from "./resolve-year";
import { tick } from "./tick";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const YEAR = 10;

describe.skipIf(!isLocalDatabase(databaseUrl))("resolving a year", () => {
  let database: TestDatabase;
  let worldId: number;
  let homelandId: number;
  let clock: Date;

  const deps = (overrides: Partial<ResolveYearDeps> = {}): ResolveYearDeps => ({
    db: database.db,
    registry: createStepRegistry(),
    now: () => clock,
    ...overrides,
  });

  /** A lineage with a living character, and optionally an action for the year. */
  async function character(
    name: string,
    options: { action?: string; missedTurns?: number; gold?: number; bornYear?: number } = {},
  ) {
    const lineageId = await lineage(name);
    const [row] = await database.sql`
      insert into characters (lineage_id, world_id, region_id, born_year, missed_turns, gold)
      values (${lineageId}, ${worldId}, ${homelandId}, ${options.bornYear ?? 1},
              ${options.missedTurns ?? 0}, ${options.gold ?? 0})
      returning id
    `;
    const id = Number(row!.id);
    if (options.action) {
      await database.sql`
        insert into actions (character_id, year, action_type)
        values (${id}, ${YEAR}, ${options.action})
      `;
    }
    return id;
  }

  async function lineage(name: string) {
    const [user] = await database.sql`
      insert into users (email) values (${`${name.toLowerCase()}@example.com`}) returning id
    `;
    const [row] = await database.sql`
      insert into lineages (user_id, name) values (${user!.id}, ${name}) returning id
    `;
    return Number(row!.id);
  }

  async function queued(name: string, joinedAt: string) {
    const lineageId = await lineage(name);
    await database.sql`
      insert into queue_entries (lineage_id, world_id, joined_at)
      values (${lineageId}, ${worldId}, ${joinedAt})
    `;
    return lineageId;
  }

  const people = () =>
    database.sql`
      select id, died_year, cause_of_death, gold, missed_turns, born_year, default_action
      from characters order by id
    `;
  const world = async () =>
    (await database.sql`select current_year, era from worlds where id = ${worldId}`)[0]!;
  const tickRun = async (year = YEAR) =>
    (await database.sql`select * from tick_runs where world_id = ${worldId} and year = ${year}`)[0];
  const results = () =>
    database.sql`select year, summary, resolved_at from year_results order by year`;

  /** Everything the resolver can change, for comparing two moments. */
  async function snapshot() {
    return {
      characters: await database.sql`select * from characters order by id`,
      worlds: await database.sql`select * from worlds order by id`,
      regions: await database.sql`select * from regions order by id`,
      queue: await database.sql`select * from queue_entries order by id`,
      results: await database.sql`select * from year_results order by id`,
      ticks: await database.sql`select * from tick_runs order by id`,
      actions: await database.sql`select * from actions order by id`,
    };
  }

  const recorder = (log: string[], name: string): YearStepHandler => ({
    name,
    run: (state) => {
      log.push(name);
      return state;
    },
  });

  beforeAll(async () => {
    // Several connections, so two resolvers can truly run at the same time.
    database = await createTestDatabase(databaseUrl!, "worker_resolve", { connections: 4 });
  });

  beforeEach(async () => {
    await database.truncateAll();
    clearRulesetCache();
    clock = new Date("2026-12-10T00:00:05Z");
    // Gold is paid from the first era here, so payment can be seen in a Stone Age world.
    await publishRuleset(
      database.db,
      { ...RULESET_DEFAULTS, gold: { ...RULESET_DEFAULTS.gold, survivorPay: 1, paidFromEra: 1 } },
      { notes: "test" },
    );
    const [row] = await database.sql`
      insert into worlds (number, seed, current_year, started_at)
      values (1, 42, ${YEAR}, '2026-11-30T00:00:00Z') returning id
    `;
    worldId = Number(row!.id);
    await database.sql`
      insert into year_results (world_id, year, resolved_at)
      values (${worldId}, ${YEAR - 1}, '2026-12-09T00:00:30Z')
    `;
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered)
      values (${worldId}, 'Homeland', 'river_valley', 150, true) returning id
    `;
    homelandId = Number(region!.id);
  });

  afterAll(async () => {
    await database.destroy();
  });

  it("marks the tick run running while it works, then finished with an end time", async () => {
    await character("Ash", { action: "work" });
    let statusDuringRun: string | undefined;
    const outside = postgres(database.url, { max: 1 });
    try {
      const result = await resolveYear(
        deps({
          // Called inside the resolving transaction. Looks from another connection.
          revealSituation: async () => {
            const [row] = await outside`
              select status, finished_at from tick_runs where world_id = ${worldId}
            `;
            statusDuringRun = `${row!.status}:${row!.finished_at}`;
            return null;
          },
        }),
        worldId,
        YEAR,
      );
      expect(result.status).toBe("resolved");
    } finally {
      await outside.end();
    }

    expect(statusDuringRun).toBe("running:null");
    const run = await tickRun();
    expect(run).toMatchObject({ status: "finished", year: YEAR, error: null });
    expect(new Date(run!.finished_at).toISOString()).toBe(clock.toISOString());
    expect(await database.sql`select id from tick_runs`).toHaveLength(1);
  });

  it("runs the steps in the fixed order, and records each with its duration", async () => {
    const log: string[] = [];
    const registry = createStepRegistry();
    // Registered out of order on purpose.
    registerStep(registry, "goldAndPublish", recorder(log, "publish"));
    registerStep(registry, "cataclysmAndWindfall", recorder(log, "cataclysm"));
    registerStep(registry, "cataclysmAndWindfall", recorder(log, "windfall"));
    registerStep(registry, "attrition", recorder(log, "attrition"));
    registerStep(registry, "eraCheck", recorder(log, "era check"));
    registerStep(registry, "births", recorder(log, "births"));
    registerStep(registry, "tally", recorder(log, "tally"));

    const result = await resolveYear(deps({ registry }), worldId, YEAR);

    expect(log).toEqual([
      "tally",
      "births",
      "era check",
      "attrition",
      "cataclysm",
      "windfall",
      "publish",
    ]);
    const order: YearStepName[] = [
      "tally",
      "births",
      "eraCheck",
      "attrition",
      "cataclysmAndWindfall",
      "goldAndPublish",
    ];
    if (result.status !== "resolved") throw new Error("expected resolved");
    expect(result.steps.map((entry) => entry.step)).toEqual(order);
    const stored = (await tickRun())!.steps as { step: string; ms: number }[];
    expect(stored.map((entry) => entry.step)).toEqual(order);
    expect(stored.every((entry) => Number.isInteger(entry.ms) && entry.ms >= 0)).toBe(true);
  });

  it("plays the default action for those who submitted nothing, and counts the miss", async () => {
    const acted = await character("Ash", { action: "rest", missedTurns: 0 });
    const missedOnce = await character("Birch", { missedTurns: 0 });
    const missedAgain = await character("Cedar", { missedTurns: 2 });

    let seen: YearState | undefined;
    const registry = createStepRegistry();
    registerStep(registry, "tally", {
      name: "tally",
      run: (state) => {
        seen = state;
        return state;
      },
    });
    await resolveYear(deps({ registry }), worldId, YEAR);

    const byId = new Map(seen!.characters.map((entry) => [entry.id, entry]));
    expect(byId.get(acted)).toMatchObject({ action: "rest", submitted: true, missedTurns: 0 });
    expect(byId.get(missedOnce)).toMatchObject({
      action: "work",
      submitted: false,
      missedTurns: 1,
    });
    expect(byId.get(missedAgain)).toMatchObject({
      action: "work",
      submitted: false,
      missedTurns: 3,
    });

    expect((await people()).map((row) => row.missed_turns)).toEqual([0, 1, 3]);
    // No action row is invented for those who missed.
    expect(await database.sql`select id from actions`).toHaveLength(1);
  });

  it("pays 1 gold to every survivor, and nothing to the dead", async () => {
    const survivor = await character("Ash", { gold: 4 });
    const victim = await character("Birch", { gold: 7 });
    const registry = createStepRegistry();
    registerStep(registry, "attrition", {
      name: "famine",
      run: (state) => killCharacters(state, [victim], "famine"),
    });

    const result = await resolveYear(deps({ registry }), worldId, YEAR);
    expect(result).toMatchObject({ status: "resolved", deaths: 1, births: 0, living: 1 });

    const rows = await people();
    expect(rows.find((row) => Number(row.id) === survivor)).toMatchObject({
      gold: 5,
      died_year: null,
    });
    // The dead keep nothing: their gold is destroyed, and the ledger records it.
    expect(rows.find((row) => Number(row.id) === victim)).toMatchObject({
      gold: 0,
      died_year: YEAR,
      cause_of_death: "famine",
    });
    const ledger = await database.sql`
      select character_id, amount, reason from gold_entries order by character_id
    `;
    expect(ledger.map((row) => [Number(row.character_id), row.amount, row.reason])).toEqual([
      [survivor, 1, "daily"],
      [victim, -7, "destroyed"],
    ]);
  });

  it("applies a cataclysm only to characters who survived attrition", async () => {
    const ids = [
      await character("Ash"),
      await character("Birch"),
      await character("Cedar"),
      await character("Dogwood"),
    ];
    const struck: number[] = [];
    const registry = createStepRegistry();
    registerStep(registry, "attrition", {
      name: "famine",
      run: (state) => killCharacters(state, ids.slice(0, 2), "famine"),
    });
    registerStep(registry, "cataclysmAndWindfall", {
      name: "meteor",
      run: (state) => {
        const living = livingCharacters(state).map((entry) => entry.id);
        struck.push(...living);
        // Takes the first it can see, and tries for the famine dead as well.
        return killCharacters(state, [...ids.slice(0, 2), living[0]!], "meteor");
      },
    });

    await resolveYear(deps({ registry }), worldId, YEAR);

    expect(struck).toEqual(ids.slice(2));
    expect((await people()).map((row) => row.cause_of_death)).toEqual([
      "famine",
      "famine",
      "meteor",
      null,
    ]);
    expect((await results()).at(-1)!.summary).toMatchObject({
      population: { start: 4, deaths: 3, births: 0, end: 1 },
      deathsByCause: { famine: 2, meteor: 1 },
    });
  });

  it("moves the world on a year, stores the next situation and announces the year", async () => {
    await character("Ash", { action: "work" });
    const received: string[] = [];
    const listener = postgres(database.url, { max: 1 });
    try {
      await listener.listen(YEAR_RESOLVED_CHANNEL, (payload) => received.push(payload));

      let asked: unknown;
      const result = await resolveYear(
        deps({
          revealSituation: async (_tx, next) => {
            asked = next;
            return { id: 3, kind: "dilemma" };
          },
        }),
        worldId,
        YEAR,
      );
      expect(result).toMatchObject({ status: "resolved", year: YEAR, nextYear: YEAR + 1 });
      // Asked for the year about to open, with the era and ruleset the draw needs.
      expect(asked).toMatchObject({ worldId, year: YEAR + 1, seed: 42, era: 1 });

      expect(await world()).toMatchObject({ current_year: YEAR + 1 });
      const [row] = await database.sql`select * from year_results where year = ${YEAR}`;
      expect(row!.summary).toMatchObject({
        nextSituation: { id: 3, kind: "dilemma" },
        ruleset: { version: 1 },
        gold: { paidCharacters: 1, perCharacter: 1, total: 1 },
      });
      expect(new Date(row!.resolved_at).toISOString()).toBe(clock.toISOString());
      // The new year's deadline is counted from this moment.
      expect((await listActiveWorlds(database.db))[0]).toMatchObject({
        year: YEAR + 1,
        yearStartedAt: clock,
      });

      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(received.map((payload) => JSON.parse(payload))).toEqual([
        { worldId, year: YEAR, nextYear: YEAR + 1 },
      ]);
    } finally {
      await listener.end();
    }
  });

  it("changes nothing the second time, and reports the year as already finished", async () => {
    await character("Ash", { action: "work", gold: 2 });
    await character("Birch", { missedTurns: 1 });
    const registry = createStepRegistry();
    registerStep(registry, "attrition", {
      name: "sickness",
      run: (state, { rng }) =>
        killCharacters(
          state,
          state.characters.filter(() => rng.next() < 0.5).map((entry) => entry.id),
          "sickness",
        ),
    });

    const first = await resolveYear(deps({ registry }), worldId, YEAR);
    expect(first.status).toBe("resolved");
    const after = await snapshot();

    clock = new Date("2026-12-10T00:03:00Z");
    const second = await resolveYear(deps({ registry }), worldId, YEAR);
    expect(second).toEqual({ status: "already_finished", worldId, year: YEAR });
    expect(await snapshot()).toEqual(after);
    expect(await database.sql`select id from year_results where year = ${YEAR}`).toHaveLength(1);
  });

  it("rolls everything back when a step throws, records the failure, and succeeds when run again", async () => {
    const ash = await character("Ash", { gold: 2 });
    const birch = await character("Birch", { gold: 2 });
    await queued("Cedar", "2026-12-01T00:00:00Z");
    const before = await snapshot();

    let broken = true;
    const registry = createStepRegistry();
    registerStep(registry, "attrition", {
      name: "famine",
      run: (state) => killCharacters(state, [ash], "famine"),
    });
    registerStep(registry, "cataclysmAndWindfall", {
      name: "meteor",
      run: (state) => {
        if (broken) throw new Error("the meteor table is missing");
        return state;
      },
    });

    const failed = await resolveYear(deps({ registry }), worldId, YEAR);
    expect(failed.status).toBe("failed");

    const run = await tickRun();
    expect(run).toMatchObject({ status: "failed" });
    expect(run!.error).toContain("the meteor table is missing");
    expect(run!.finished_at).not.toBeNull();
    // The steps that ran before the failure, and the one that failed, are recorded.
    expect((run!.steps as { step: string }[]).map((entry) => entry.step)).toEqual([
      "tally",
      "births",
      "eraCheck",
      "attrition",
      "cataclysmAndWindfall",
    ]);

    // No partial deaths or gold: everything but the tick run is as it was.
    const afterFailure = await snapshot();
    expect({ ...afterFailure, ticks: [] }).toEqual({ ...before, ticks: [] });
    expect((await world()).current_year).toBe(YEAR);

    broken = false;
    const rerun = await rerunYear(deps({ registry }), worldId, YEAR);
    expect(rerun).toMatchObject({ status: "resolved", deaths: 1 });
    expect(await tickRun()).toMatchObject({ status: "finished", error: null });
    expect(await database.sql`select id from tick_runs`).toHaveLength(1);
    const rows = await people();
    expect(rows.find((row) => Number(row.id) === ash)).toMatchObject({ died_year: YEAR, gold: 0 });
    expect(rows.find((row) => Number(row.id) === birch)).toMatchObject({
      died_year: null,
      gold: 3,
    });
  });

  it("rolls the same numbers when a failed year is run again", async () => {
    await character("Ash");
    const rolls: number[][] = [];
    let broken = true;
    const registry = createStepRegistry();
    registerStep(registry, "tally", {
      name: "tally",
      run: (state, { rng }) => {
        rolls.push([rng.next(), rng.next(), rng.next()]);
        return state;
      },
    });
    registerStep(registry, "goldAndPublish", {
      name: "publish",
      run: (state) => {
        if (broken) throw new Error("not yet");
        return state;
      },
    });

    await resolveYear(deps({ registry }), worldId, YEAR);
    broken = false;
    await resolveYear(deps({ registry }), worldId, YEAR);
    expect(rolls).toHaveLength(2);
    expect(rolls[1]).toEqual(rolls[0]);
  });

  it("lets only one of two resolvers running at once resolve the year", async () => {
    await character("Ash", { gold: 0 });
    await character("Birch", { gold: 0 });
    const registry = createStepRegistry();
    registerStep(registry, "attrition", {
      name: "famine",
      run: (state) => killCharacters(state, [state.characters[0]!.id], "famine"),
    });

    const outcomes = await Promise.all([
      resolveYear(deps({ registry }), worldId, YEAR),
      resolveYear(deps({ registry }), worldId, YEAR),
      resolveYear(deps({ registry }), worldId, YEAR),
    ]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([
      "already_finished",
      "already_finished",
      "resolved",
    ]);
    expect(await database.sql`select id from year_results where year = ${YEAR}`).toHaveLength(1);
    expect(await tickRun()).toMatchObject({ status: "finished" });
    expect((await world()).current_year).toBe(YEAR + 1);
    // Paid once, killed once.
    expect((await people()).map((row) => [row.gold, row.died_year])).toEqual([
      [0, YEAR],
      [1, null],
    ]);
  });

  it("saves births: the character is created and leaves the queue", async () => {
    const first = await queued("Ash", "2026-12-01T00:00:00Z");
    const second = await queued("Birch", "2026-12-02T00:00:00Z");
    const third = await queued("Cedar", "2026-12-03T00:00:00Z");

    let seenQueue: number[] = [];
    const registry = createStepRegistry();
    registerStep(registry, "births", {
      name: "births",
      run: (state) => {
        seenQueue = state.queue.map((entry) => entry.lineageId);
        const born = state.queue.slice(0, 2);
        return withSummary(
          {
            ...state,
            births: born.map((entry) => ({ lineageId: entry.lineageId, regionId: homelandId })),
          },
          "births",
          { count: born.length },
        );
      },
    });

    const result = await resolveYear(deps({ registry }), worldId, YEAR);
    expect(result).toMatchObject({ status: "resolved", births: 2, living: 2 });
    // First in, first out.
    expect(seenQueue).toEqual([first, second, third]);

    const born = await database.sql`
      select lineage_id, born_year, gold, missed_turns, default_action, died_year
      from characters order by lineage_id
    `;
    expect(born.map((row) => Number(row.lineage_id))).toEqual([first, second]);
    for (const row of born) {
      // Not paid for the year they were born in.
      expect(row).toMatchObject({
        born_year: YEAR,
        gold: 0,
        missed_turns: 0,
        default_action: "work",
        died_year: null,
      });
    }
    const waiting = await database.sql`select lineage_id from queue_entries`;
    expect(waiting.map((row) => Number(row.lineage_id))).toEqual([third]);
  });

  it("saves changes a step makes to the world's era and its regions", async () => {
    const registry = createStepRegistry();
    registerStep(registry, "tally", {
      name: "tally",
      run: (state) => ({
        ...state,
        regions: state.regions.map((region) => ({ ...region, foodReserve: 25 })),
      }),
    });
    registerStep(registry, "eraCheck", {
      name: "era",
      run: (state) => ({ ...state, world: { ...state.world, era: 2 } }),
    });
    await resolveYear(deps({ registry }), worldId, YEAR);
    expect(await world()).toMatchObject({ current_year: YEAR + 1, era: 2 });
    expect((await database.sql`select food_reserve from regions`)[0]!.food_reserve).toBe(25);
  });

  it("refuses a year the world has not reached, a missing world and an ended one", async () => {
    expect(await resolveYear(deps(), worldId, YEAR + 1)).toMatchObject({
      status: "not_resolvable",
      reason: `the world is still on year ${YEAR}`,
    });
    expect(await resolveYear(deps(), 999, YEAR)).toMatchObject({ status: "not_resolvable" });
    expect(await resolveYear(deps(), worldId, YEAR - 1)).toMatchObject({
      status: "already_finished",
    });
    expect(await rerunYear(deps(), worldId, YEAR)).toMatchObject({
      status: "not_resolvable",
      reason: "that year has never been run",
    });
    expect(await database.sql`select id from tick_runs`).toHaveLength(0);

    await database.sql`update worlds set status = 'ended', ended_at = now()`;
    expect(await resolveYear(deps(), worldId, YEAR)).toMatchObject({ status: "not_resolvable" });
  });

  it("through the worker: resolves a year missed at midnight once, then waits for the next deadline", async () => {
    await character("Ash");
    const env = {
      appEnv: "production",
      databaseUrl: databaseUrl!,
      redisUrl: "redis://localhost:6379",
      apiPort: 4000,
      gitCommit: "test",
      yearIntervalMinutes: null,
      appUrl: null,
      email: null,
      google: null,
      sentryDsn: null,
      sentryTest: false,
      opsToken: null,
      tickHeartbeatUrl: null,
      adminEmails: [],
    } as const;
    const invoke = (at: string) => {
      clock = new Date(at);
      return tick({
        env,
        now: clock,
        force: false,
        checkDatabase: async () => true,
        loadRulesetVersion: async () => 1,
        listActiveWorlds: () => listActiveWorlds(database.db),
        resolveYear: (id, year) => resolveYear(deps(), id, year),
        sweepExpiredAuth: async () => ({ sessions: 0, magicLinks: 0 }),
        log: () => {},
      });
    };

    // Year 10 began on 9 December and was due at 00:00 on the 10th. The worker was down.
    await invoke("2026-12-10T06:00:00Z");
    expect((await world()).current_year).toBe(YEAR + 1);

    // Later invocations that day do nothing.
    for (const at of ["2026-12-10T06:01:00Z", "2026-12-10T18:00:00Z", "2026-12-10T23:59:00Z"]) {
      await invoke(at);
    }
    expect((await world()).current_year).toBe(YEAR + 1);

    // The following year is resolved at the very next midnight, not skipped.
    await invoke("2026-12-11T00:00:00Z");
    expect((await world()).current_year).toBe(YEAR + 2);
    expect((await results()).map((row) => row.year)).toEqual([YEAR - 1, YEAR, YEAR + 1]);
    expect((await people())[0]).toMatchObject({ gold: 2, missed_turns: 2 });
  });
});
