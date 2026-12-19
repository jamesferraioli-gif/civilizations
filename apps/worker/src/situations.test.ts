import {
  clearRulesetCache,
  loadPublicSituation,
  publishRuleset,
  revealSituation,
  seedSituations,
} from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import {
  RULESET_DEFAULTS,
  type Ruleset,
  SITUATION_DECK,
  STRANGERS_AT_THE_BORDER,
  WINDFALL_TYPES,
} from "@civ/rules";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildRegistry } from "./registry";
import { type ResolveYearDeps, resolveYear } from "./resolve-year";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const YEAR = 10;

const NO_TRIGGER = { baseChance: 0, growth: 0, maxChance: 0 };
/** Nothing kills and nothing random strikes: a year goes exactly as a test sets it up. */
const CALM: Ruleset = {
  ...RULESET_DEFAULTS,
  risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0 },
  cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 0, strangeLightsChance: 0 },
  windfall: { ...RULESET_DEFAULTS.windfall, dailyChance: 0 },
  attrition: {
    ...RULESET_DEFAULTS.attrition,
    starvationShare: 0,
    triggers: {
      era_transition: NO_TRIGGER,
      skill_out_of_band: NO_TRIGGER,
      food_shortage_or_surplus: NO_TRIGGER,
      density: NO_TRIGGER,
      low_stability: NO_TRIGGER,
    },
  },
};
const only = (kind: "quiet" | "condition" | "dilemma", base: Ruleset = CALM): Ruleset => ({
  ...base,
  situation: {
    ...base.situation,
    weights: { quiet: 0, condition: 0, dilemma: 0, [kind]: 1 },
  },
});

describe.skipIf(!isLocalDatabase(databaseUrl))("situations, through the worker", () => {
  let database: TestDatabase;
  let worldId: number;
  let homelandId: number;
  const clock = new Date("2026-12-10T00:00:00Z");
  const logs: Record<string, unknown>[] = [];

  const deps = (overrides: Partial<ResolveYearDeps> = {}): ResolveYearDeps => ({
    db: database.db,
    registry: buildRegistry(),
    now: () => clock,
    situations: true,
    log: (entry) => logs.push(entry),
    ...overrides,
  });

  async function setup(
    ruleset: Ruleset,
    world: { seed?: number; era?: number; deck?: boolean; reserve?: number } = {},
  ) {
    await database.truncateAll();
    logs.length = 0;
    clearRulesetCache();
    await publishRuleset(database.db, ruleset, { notes: "test" });
    if (world.deck !== false) await seedSituations(database.db);
    const [row] = await database.sql`
      insert into worlds (number, seed, current_year, era, era_started_year, knowledge, stability)
      values (1, ${world.seed ?? 42}, ${YEAR}, ${world.era ?? 1}, 1, 3, 60) returning id
    `;
    worldId = Number(row!.id);
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered, food_reserve)
      values (${worldId}, 'Homeland', 'river_valley', 150, true, ${world.reserve ?? 10_000})
      returning id
    `;
    homelandId = Number(region!.id);
  }

  /** `count` living characters who submitted `action`, with a dilemma answer if given. */
  async function people(count: number, action: string, answer: "a" | "b" | null = null) {
    const tag = `${action}-${answer ?? "none"}-${Math.random().toString(36).slice(2, 8)}`;
    const rows = await database.sql`
      with new_users as (
        insert into users (email)
        select ${tag} || n || '@example.com' from generate_series(1, ${count}) as n returning id
      ), new_lineages as (
        insert into lineages (user_id, name) select id, 'Line ' || id from new_users returning id
      )
      insert into characters (lineage_id, world_id, region_id, born_year)
      select id, ${worldId}, ${homelandId}, 1 from new_lineages
      returning id
    `;
    const ids = rows.map((row) => Number(row.id));
    await database.sql`
      insert into actions (character_id, year, action_type, dilemma_answer)
      select id, ${YEAR}, ${action}, ${answer} from unnest(${ids}::bigint[]) as id
    `;
    return ids;
  }

  const cardFor = async (year: number) =>
    (
      await database.sql`
        select s.key, s.kind, s.era, ws.dilemma_split, ws.situation_id
        from world_situations ws left join situations s on s.id = ws.situation_id
        where ws.world_id = ${worldId} and ws.year = ${year}
      `
    )[0];
  /** Puts a named card on a year, as if it had been drawn. */
  const deal = async (year: number, key: string) =>
    database.sql`
      insert into world_situations (world_id, year, situation_id)
      select ${worldId}, ${year}, id from situations where key = ${key}
    `;
  const summaryOf = async (year = YEAR) =>
    (
      await database.sql`select summary from year_results where world_id = ${worldId} and year = ${year}`
    )[0]!.summary;

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "worker_situations");
  });
  afterAll(async () => {
    await database.destroy();
  });

  describe("the deck in the database", () => {
    it("seeds every card, and seeding again changes nothing", async () => {
      await setup(CALM);
      const count = async () =>
        Number((await database.sql`select count(*) from situations where not retired`)[0]!.count);
      expect(await count()).toBe(SITUATION_DECK.length);
      const before = await database.sql`select id, key from situations order by id`;
      await seedSituations(database.db);
      expect(await database.sql`select id, key from situations order by id`).toEqual(before);
    });

    it("retires a card dropped from the deck, keeps its row, and never draws it again", async () => {
      await setup(only("quiet"));
      const kept = SITUATION_DECK.filter((card) => card.key !== "e1-quiet-year");
      await seedSituations(database.db, kept);
      const [gone] = await database.sql`select retired from situations where key = 'e1-quiet-year'`;
      expect(gone!.retired).toBe(true);
      for (let year = 1; year <= 60; year++) {
        await revealSituation(database.db as never, {
          worldId,
          year: 100 + year,
          seed: 7,
          era: 1,
          ruleset: only("quiet"),
        });
      }
      const drawn = await database.sql`
        select distinct s.key from world_situations ws join situations s on s.id = ws.situation_id
      `;
      expect(drawn.map((row) => row.key)).not.toContain("e1-quiet-year");
      expect(drawn.length).toBe(3);
    });
  });

  describe("the draw at the end of a year", () => {
    it("stores the next year's situation when the year resolves, and records it in the year's result", async () => {
      await setup(CALM);
      await people(5, "work");
      expect(await cardFor(YEAR + 1)).toBeUndefined();

      const result = await resolveYear(deps(), worldId, YEAR);
      expect(result).toMatchObject({ status: "resolved", nextYear: YEAR + 1 });
      const card = await cardFor(YEAR + 1);
      expect(card).toBeTruthy();
      expect(card!.era).toBe(1);
      expect((await summaryOf()).nextSituation).toEqual({
        id: Number(card!.situation_id),
        kind: card!.kind,
      });
    });

    it("draws from the deck of the era the world is in, in all 15 eras", async () => {
      for (let era = 1; era <= 15; era++) {
        await setup(CALM, { era });
        for (let year = 1; year <= 12; year++) {
          await revealSituation(database.db as never, {
            worldId,
            year: YEAR + year,
            seed: 42,
            era,
            ruleset: CALM,
          });
        }
        const eras = await database.sql`
          select distinct s.era from world_situations ws join situations s on s.id = ws.situation_id
        `;
        expect(
          eras.map((row) => row.era),
          `era ${era}`,
        ).toEqual([era]);
      }
    });

    it("picks the same situation for the same seed and year, however often it is run", async () => {
      const drawn: string[] = [];
      for (let run = 0; run < 2; run++) {
        await setup(CALM, { seed: 31 });
        await people(5, "work");
        await resolveYear(deps(), worldId, YEAR);
        drawn.push((await cardFor(YEAR + 1))!.key);
      }
      expect(drawn[0]).toBe(drawn[1]);
    });

    it("does not create a second row when the tick is run again", async () => {
      await setup(CALM);
      await people(5, "work");
      await resolveYear(deps(), worldId, YEAR);
      const again = await resolveYear(deps(), worldId, YEAR);
      expect(again.status).toBe("already_finished");
      const rows =
        await database.sql`select year from world_situations where world_id = ${worldId}`;
      expect(rows.map((row) => row.year)).toEqual([YEAR + 1]);

      // And asked directly for a year that has a card, the draw leaves it alone.
      const before = await cardFor(YEAR + 1);
      await database.db.transaction((tx) =>
        revealSituation(tx, { worldId, year: YEAR + 1, seed: 999, era: 1, ruleset: CALM }),
      );
      expect(await cardFor(YEAR + 1)).toEqual(before);
    });

    it("falls back to a quiet year, logs an alert and still resolves when the era has no deck", async () => {
      await setup(CALM, { deck: false });
      await people(5, "work");
      const result = await resolveYear(deps(), worldId, YEAR);
      expect(result.status).toBe("resolved");
      expect(await cardFor(YEAR + 1)).toMatchObject({ situation_id: null });
      expect(logs.some((entry) => entry.event === "situation.deck_missing")).toBe(true);
      const shown = await loadPublicSituation(database.db, null);
      expect(shown).toMatchObject({ status: "ok", situation: { kind: "quiet", title: null } });
    });

    it("draws nothing without the switch: a worker that is not asked for situations leaves years bare", async () => {
      await setup(CALM);
      await people(5, "work");
      await resolveYear(deps({ situations: false }), worldId, YEAR);
      expect(await cardFor(YEAR + 1)).toBeUndefined();
    });
  });

  describe("a condition, applied to its own year", () => {
    const foodGrown = async (key: string | null, action = "work") => {
      await setup(CALM);
      await people(40, action);
      if (key) await deal(YEAR, key);
      await resolveYear(deps(), worldId, YEAR);
      return (await summaryOf()).tally.food as { produced: number; workMultiplier: number };
    };

    it("harsh winter: the same people grow less than in a quiet year", async () => {
      const quiet = await foodGrown("e1-quiet-year");
      const winter = await foodGrown("e1-harsh-winter");
      expect(winter.produced).toBeCloseTo(quiet.produced * 0.75, 6);
    });

    it("herd migration: Work brings in more", async () => {
      const quiet = await foodGrown(null);
      const herds = await foodGrown("e1-herd-migration");
      expect(herds.workMultiplier).toBe(1.3);
      expect(herds.produced).toBeCloseTo(quiet.produced * 1.3, 6);
    });

    it("affects the year it was drawn for, not the year that drew it", async () => {
      // Year 10 has no card. Whatever is drawn for year 11 must not touch year 10.
      await setup(only("condition"));
      await people(40, "work");
      await resolveYear(deps(), worldId, YEAR);
      const tally = (await summaryOf()).tally.food;
      expect(tally.outputMultiplier).toBe(1);
      expect(tally.workMultiplier).toBe(1);
      expect((await cardFor(YEAR + 1))!.kind).toBe("condition");
    });

    it("names the condition and what it did in the year's result", async () => {
      await foodGrown("e1-harsh-winter");
      expect((await summaryOf()).situation).toEqual({
        id: expect.any(Number),
        kind: "condition",
        title: "Harsh winter",
        effects: [
          "All food grown is down 25%.",
          "Resting protects more than usual in a die-off: risk down 30%.",
        ],
      });
    });
  });

  describe("a dilemma, resolved with its year", () => {
    it("writes the split when the year resolves: counts and shares that add up to those who answered", async () => {
      await setup(CALM, { era: 3 });
      await people(7, "work", "a");
      await people(3, "work", "b");
      await people(5, "work", null);
      await deal(YEAR, STRANGERS_AT_THE_BORDER);
      expect((await cardFor(YEAR))!.dilemma_split).toBeNull();

      await resolveYear(deps(), worldId, YEAR);
      const split = (await cardFor(YEAR))!.dilemma_split;
      expect(split).toEqual({
        counts: { a: 7, b: 3 },
        shares: { a: 0.7, b: 0.3 },
        carried: "a",
        commonGood: "a",
        commonGoodCarried: true,
        goldPaid: true,
      });
      expect(split.counts.a + split.counts.b).toBe(10);
      // Nothing that could name a voter.
      expect(JSON.stringify(split)).not.toMatch(/character|lineage|user/);
    });

    it("keeps the cap and the plague risk for the years that follow, at the share who welcomed", async () => {
      await setup(CALM, { era: 3 });
      await people(7, "work", "a");
      await people(3, "work", "b");
      await deal(YEAR, STRANGERS_AT_THE_BORDER);
      await resolveYear(deps(), worldId, YEAR);

      const [modifier] =
        await database.sql`select * from world_modifiers where world_id = ${worldId}`;
      expect(modifier).toMatchObject({
        year: YEAR,
        source: "dilemma",
        type: STRANGERS_AT_THE_BORDER,
        ends_year: YEAR + CALM.dilemma.effectYears,
      });
      expect(modifier!.values.populationCap).toBeCloseTo(1.07, 10);
      expect(modifier!.values.plagueRisk).toBeCloseTo(0.28, 10);

      // Next year the cap is higher, and the risk of disease shows on the dashboard's triggers.
      await database.sql`
        insert into actions (character_id, year, action_type)
        select id, ${YEAR + 1}, 'work' from characters where world_id = ${worldId}
      `;
      await resolveYear(deps(), worldId, YEAR + 1);
      const next = await summaryOf(YEAR + 1);
      const era3Cap = Math.round(1000 * 1.07);
      expect(next.births.populationCap).toBe(era3Cap);
      const disease = next.attrition.risks.find(
        (risk: { trigger: string }) => risk.trigger === "density",
      );
      expect(disease.reason).toMatch(/[Ss]ickness/);
    });

    it("leaves nothing behind when nobody welcomes them", async () => {
      await setup(CALM, { era: 3 });
      await people(10, "work", "b");
      await deal(YEAR, STRANGERS_AT_THE_BORDER);
      await resolveYear(deps(), worldId, YEAR);
      expect(await database.sql`select 1 from world_modifiers`).toHaveLength(0);
      expect((await cardFor(YEAR))!.dilemma_split).toMatchObject({
        carried: "b",
        shares: { a: 0, b: 1 },
      });
    });

    it("pays 1 extra gold to each who chose the common good when it carries, and never twice", async () => {
      await setup(CALM, { era: 3 });
      const welcomed = await people(7, "work", "a");
      await people(3, "work", "b");
      await people(2, "work", null);
      await deal(YEAR, STRANGERS_AT_THE_BORDER);
      await resolveYear(deps(), worldId, YEAR);
      const paid = async () =>
        database.sql`select character_id, amount from gold_entries where reason = 'common_good' order by character_id`;
      const first = await paid();
      expect(first.map((row) => Number(row.character_id))).toEqual(welcomed);
      expect(first.every((row) => row.amount === 1)).toBe(true);
      expect((await cardFor(YEAR))!.dilemma_split).toMatchObject({ goldPaid: true });

      // The tick again: nothing more is paid.
      await resolveYear(deps(), worldId, YEAR);
      expect(await paid()).toEqual(first);
    });

    it("pays no gold in an era before gold, and the published split says so", async () => {
      await setup(CALM, { era: 1 });
      await people(7, "work", "a");
      await people(3, "work", "b");
      await deal(YEAR, STRANGERS_AT_THE_BORDER);
      await resolveYear(deps(), worldId, YEAR);
      expect(
        await database.sql`select 1 from gold_entries where reason = 'common_good'`,
      ).toHaveLength(0);
      expect((await cardFor(YEAR))!.dilemma_split).toMatchObject({
        carried: "a",
        commonGoodCarried: true,
        goldPaid: false,
      });
    });

    it("pays nobody on a tie, and records that neither side carried", async () => {
      await setup(CALM, { era: 3 });
      await people(4, "work", "a");
      await people(4, "work", "b");
      await deal(YEAR, STRANGERS_AT_THE_BORDER);
      await resolveYear(deps(), worldId, YEAR);
      expect(
        await database.sql`select 1 from gold_entries where reason = 'common_good'`,
      ).toHaveLength(0);
      expect((await cardFor(YEAR))!.dilemma_split).toMatchObject({
        carried: null,
        commonGoodCarried: false,
      });
    });

    it("explains the outcome in the year's result, in shares and never names", async () => {
      await setup(CALM, { era: 3 });
      await people(7, "work", "a");
      await people(3, "work", "b");
      await deal(YEAR, STRANGERS_AT_THE_BORDER);
      await resolveYear(deps(), worldId, YEAR);
      const { loadDashboard } = await import("@civ/db");
      const dashboard = await loadDashboard(database.db, CALM, 3);
      const reasons = dashboard!.history.at(-1)!.reasons.join(" ");
      expect(reasons).toMatch(
        /Strangers at the border: 70% chose "Welcome them" and 30% chose "Turn them away"/,
      );
      expect(reasons).toMatch(/"Welcome them" carried/);
    });
  });

  describe("windfalls and warnings, saved with the year", () => {
    const always = (type: (typeof WINDFALL_TYPES)[number]): Ruleset => ({
      ...CALM,
      windfall: {
        ...CALM.windfall,
        dailyChance: 1,
        weights: Object.fromEntries(
          WINDFALL_TYPES.map((t) => [t, t === type ? 1 : 0]),
        ) as Ruleset["windfall"]["weights"],
      },
    });

    it("records a windfall once, with the year it ends, and its effect for the years that follow", async () => {
      await setup(always("mild_decade"));
      await people(10, "work");
      await resolveYear(deps(), worldId, YEAR);
      expect(await database.sql`select year, type, ends_year from windfalls`).toEqual([
        { year: YEAR, type: "mild_decade", ends_year: YEAR + 10 },
      ]);
      const [modifier] =
        await database.sql`select source, type, ends_year, "values" from world_modifiers`;
      expect(modifier).toEqual({
        source: "windfall",
        type: "mild_decade",
        ends_year: YEAR + 10,
        values: { attritionToll: CALM.windfall.mildDecade.attritionMultiplier },
      });
      expect((await summaryOf()).windfall).toMatchObject({
        type: "mild_decade",
        name: "Mild decade",
      });

      await resolveYear(deps(), worldId, YEAR);
      expect(await database.sql`select 1 from windfalls`).toHaveLength(1);
    });

    it("pays a rich find through the ledger, once each", async () => {
      await setup(always("rich_find"), { era: 3 });
      const ids = await people(6, "work");
      await resolveYear(deps(), worldId, YEAR);
      const rows = await database.sql`
        select character_id, amount from gold_entries where reason = 'rich_find' order by character_id
      `;
      expect(rows.map((row) => Number(row.character_id))).toEqual(ids);
      expect(rows.every((row) => row.amount === CALM.windfall.richFind.gold)).toBe(true);
      // The balance is the ledger's sum.
      const [balance] = await database.sql`
        select c.gold, (select sum(amount)::int from gold_entries g where g.character_id = c.id) as ledger
        from characters c where c.id = ${ids[0]!}
      `;
      expect(balance!.gold).toBe(balance!.ledger);
    });

    it("a bumper harvest raises the next year's food by half, and only the next year's", async () => {
      await setup(always("bumper_harvest"));
      await people(20, "work");
      await resolveYear(deps(), worldId, YEAR);
      const act = async (year: number) => {
        await database.sql`
          insert into actions (character_id, year, action_type)
          select id, ${year}, 'work' from characters where world_id = ${worldId} and died_year is null
            and born_year < ${year}
        `;
        // No new windfalls from here: the first is the one being measured.
        clearRulesetCache();
        await publishRuleset(database.db, CALM, { notes: "calm" });
        await resolveYear(deps(), worldId, year);
        return (await summaryOf(year)).tally.food.outputMultiplier as number;
      };
      expect((await summaryOf()).tally.food.outputMultiplier).toBe(1);
      expect(await act(YEAR + 1)).toBe(1.5);
      expect(await act(YEAR + 2)).toBe(1);
    });

    it("keeps the forecast of cataclysms with the world, and out of the year's public result", async () => {
      await setup({
        ...CALM,
        cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 1, lockoutDays: 2 },
      });
      await people(30, "work");
      await resolveYear(deps(), worldId, YEAR);
      const [world] = await database.sql`select warned_events from worlds where id = ${worldId}`;
      expect(world!.warned_events.length).toBeGreaterThan(0);
      expect(world!.warned_events[0]).toMatchObject({
        year: expect.any(Number),
        type: expect.any(String),
      });
      expect(world!.warned_events.every((event: { year: number }) => event.year > YEAR)).toBe(true);
      // What is coming is nowhere in the public result: only what struck this year.
      const summary = await summaryOf();
      expect(JSON.stringify(summary)).not.toMatch(/warnedEvents|warned_events|forecast/i);
      const coming = world!.warned_events.map((event: { year: number }) => event.year);
      for (const year of coming) expect(JSON.stringify(summary)).not.toContain(`"year":${year}`);
    });
  });
});
