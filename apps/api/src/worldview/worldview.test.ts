import { yearDeadline } from "@civ/config";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS } from "@civ/rules";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app";

const databaseUrl = process.env.DATABASE_URL;
const YEAR = 10;
/** Words that must never appear in any public response from the world view. */
const PRIVATE = /action|dilemma|gold|email|missed|default/i;

describe.skipIf(!isLocalDatabase(databaseUrl))("the world view's public data", () => {
  let database: TestDatabase;
  let app: FastifyInstance;
  let worldId: number;
  let homelandId: number;
  let hiddenId: number;

  async function lineage(name: string, record: { lives?: number; discoveries?: number } = {}) {
    const [user] = await database.sql`
      insert into users (email) values (${`${name}@example.com`}) returning id
    `;
    const [row] = await database.sql`
      insert into lineages (user_id, name, lives, discoveries)
      values (${user!.id}, ${name}, ${record.lives ?? 1}, ${record.discoveries ?? 0}) returning id
    `;
    return Number(row!.id);
  }

  async function life(
    lineageId: number,
    bornYear: number,
    died: { year: number; cause: string } | null = null,
    regionId = homelandId,
  ) {
    const [row] = await database.sql`
      insert into characters
        (lineage_id, world_id, region_id, born_year, died_year, cause_of_death, gold)
      values (${lineageId}, ${worldId}, ${regionId}, ${bornYear},
        ${died?.year ?? null}, ${died?.cause ?? null}, 7)
      returning id
    `;
    return Number(row!.id);
  }

  const result = (year: number, summary: object) =>
    database.sql`
      insert into year_results (world_id, year, summary)
      values (${worldId}, ${year}, ${JSON.stringify(summary)}::jsonb)
    `;

  const get = async (url: string) => {
    const response = await app.inject({ url });
    return { status: response.statusCode, body: response.json(), text: response.body };
  };

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "api_worldview");
  });

  beforeEach(async () => {
    await database.truncateAll();
    const [world] = await database.sql`
      insert into worlds (number, seed, current_year) values (3, 42, ${YEAR}) returning id
    `;
    worldId = Number(world!.id);
    const [home] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered)
      values (${worldId}, 'Homeland', 'river_valley', 150, true) returning id
    `;
    homelandId = Number(home!.id);
    const [hidden] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered)
      values (${worldId}, 'Far Shore', 'coast', 100, false) returning id
    `;
    hiddenId = Number(hidden!.id);

    app = buildApp({
      commit: "test",
      checkDatabase: async () => true,
      rulesetVersion: async () => 1,
      auth: {
        db: database.db,
        appUrl: "https://play.example.com",
        mailer: null,
        google: null,
        now: () => new Date("2026-12-11T12:00:00Z"),
      },
      world: {
        ruleset: async () => RULESET_DEFAULTS,
        yearDeadline: (started) =>
          yearDeadline(started, { appEnv: "production", yearIntervalMinutes: null }),
      },
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(async () => {
    await database.destroy();
  });

  describe("GET /api/regions", () => {
    it("needs no sign-in and gives each discovered region its population and cap", async () => {
      await life(await lineage("oak"), 1);
      await life(await lineage("ash"), 4);
      await life(await lineage("elm"), 2, { year: 6, cause: "famine" });

      const { status, body } = await get("/api/regions");
      expect(status).toBe(200);
      expect(body.world).toMatchObject({ number: 3, current_year: YEAR, status: "active" });
      expect(body).toMatchObject({ year: YEAR, live: true });
      expect(body.regions[0]).toEqual({
        id: homelandId,
        discovered: true,
        name: "Homeland",
        terrain: "river_valley",
        kind: "land",
        population: 2,
        cap: 150,
      });
      expect(body.mapping.settlementByEra[0]).toBe("campfire");
    });

    it("says nothing about an undiscovered region but that it is there", async () => {
      const { body } = await get("/api/regions");
      expect(body.regions[1]).toEqual({
        id: hiddenId,
        discovered: false,
        name: null,
        terrain: null,
        kind: "land",
        population: 0,
        cap: 0,
      });
    });

    it("shows a second region once it is discovered", async () => {
      await database.sql`update regions set discovered = true where id = ${hiddenId}`;
      const { body } = await get("/api/regions");
      expect(body.regions.filter((r: { discovered: boolean }) => r.discovered)).toHaveLength(2);
      expect(body.regions[1]).toMatchObject({ name: "Far Shore", terrain: "coast" });
    });

    it("answers 404 when there has never been a world", async () => {
      await database.truncateAll();
      expect((await get("/api/regions")).status).toBe(404);
    });
  });

  describe("GET /api/world/year/:n", () => {
    beforeEach(async () => {
      for (let year = 1; year < YEAR; year += 1) {
        await result(year, {
          population: { start: 10, deaths: year === 6 ? 4 : 0, end: 10 },
          deathsByCause: year === 6 ? { flood: 3, sickness: 1 } : {},
        });
      }
      await database.sql`
        insert into cataclysms (world_id, year, tier, type, toll_pct, region_ids, effect_years)
        values (${worldId}, 6, 'major', 'great_flood', 0.3, ${[homelandId]}, 2)
      `;
    });

    it("counts who was alive at the end of that year", async () => {
      await life(await lineage("oak"), 1);
      await life(await lineage("ash"), 4);
      await life(await lineage("elm"), 2, { year: 6, cause: "flood" });

      expect((await get("/api/world/year/3")).body.regions[0].population).toBe(2);
      expect((await get("/api/world/year/5")).body.regions[0].population).toBe(3);
      expect((await get("/api/world/year/6")).body.regions[0].population).toBe(2);
      expect((await get("/api/world/year/3")).body).toMatchObject({ year: 3, live: false });
    });

    it("shows a cataclysm only while its effect lasts", async () => {
      expect((await get("/api/world/year/5")).body.cataclysms).toEqual([]);
      expect((await get("/api/world/year/6")).body.cataclysms[0]).toMatchObject({
        type: "great_flood",
        tier: "major",
        region_ids: [homelandId],
        effect_years: 2,
        ends_year: 8,
      });
      expect((await get("/api/world/year/8")).body.cataclysms).toHaveLength(1);
      expect((await get("/api/world/year/9")).body.cataclysms).toEqual([]);
      expect((await get("/api/world/year/9")).body.cataclysm_years).toEqual([6]);
    });

    it("raises a monument only from the year of a die-off of more than a quarter", async () => {
      expect((await get("/api/world/year/5")).body.monuments).toEqual([]);
      expect((await get("/api/world/year/7")).body.monuments).toEqual([
        { id: 6, year: 6, region_id: homelandId, cause: "great_flood", deaths: 4, toll: 0.4 },
      ]);
    });

    it("leaves no monument for a year that lost a quarter or less", async () => {
      await database.sql`
        update year_results set summary = '{"population":{"start":12,"deaths":3}}'::jsonb
        where year = 6
      `;
      expect((await get("/api/world/year/7")).body.monuments).toEqual([]);
    });

    it("answers 404 for a year that has not happened, and says the last one", async () => {
      const { status, body } = await get(`/api/world/year/${YEAR + 1}`);
      expect(status).toBe(404);
      expect(body).toMatchObject({ code: "NO_SUCH_YEAR", last_year: YEAR });
    });

    it("replays an ended world by id, up to its final year", async () => {
      await database.sql`
        update worlds set status = 'ended', ended_at = now(), current_year = 9 where id = ${worldId}
      `;
      await database.sql`insert into worlds (number, seed) values (4, 7)`;
      expect((await get(`/api/world/year/9?world=${worldId}`)).body).toMatchObject({
        year: 9,
        live: false,
        world: { number: 3, status: "ended" },
      });
      expect((await get(`/api/world/year/10?world=${worldId}`)).status).toBe(404);
      const { body } = await get("/api/worlds");
      expect(body.worlds.map((w: { number: number }) => w.number)).toEqual([4, 3]);
    });
  });

  describe("GET /api/regions/:id/figures", () => {
    it("returns exactly id, lineage name, skill, a fixed seed and last year's action", async () => {
      const oak = await lineage("oak");
      await life(oak, 1);
      await life(await lineage("elm"), 2, { year: 6, cause: "famine" });
      // Last year (resolved) oak built. This year (still open) oak has chosen to explore.
      await database.sql`
        insert into actions (character_id, year, action_type, dilemma_answer)
        select id, ${YEAR - 1}, 'build', 'b' from characters where died_year is null
      `;
      await database.sql`
        insert into actions (character_id, year, action_type, dilemma_answer)
        select id, ${YEAR}, 'explore', 'a' from characters where died_year is null
      `;

      const first = await get(`/api/regions/${homelandId}/figures`);
      expect(first.status).toBe(200);
      expect(first.body.figures).toHaveLength(1);
      expect(Object.keys(first.body.figures[0]).sort()).toEqual([
        "id",
        "last_action",
        "lineage_name",
        "seed",
        "skill_id",
      ]);
      expect(first.body.figures[0]).toMatchObject({
        id: oak,
        lineage_name: "oak",
        last_action: "build",
      });
      // Today's choice, the dilemma vote and gold never appear.
      expect(first.text).not.toMatch(/explore|dilemma|gold|"a"|"b"|email|missed/i);
      expect((await get(`/api/regions/${homelandId}/figures`)).body).toEqual(first.body);
    });

    it("shows the default action for a missed turn, and nothing for someone too new to have had one", async () => {
      await life(await lineage("idle"), 1);
      await life(await lineage("newborn"), YEAR);
      const { body } = await get(`/api/regions/${homelandId}/figures`);
      const byName = Object.fromEntries(
        body.figures.map((f: { lineage_name: string; last_action: string | null }) => [
          f.lineage_name,
          f.last_action,
        ]),
      );
      expect(byName).toEqual({ idle: "work", newborn: null });
    });

    it("puts a lineage asked for by id first, so a crowded region cannot leave it out", async () => {
      await life(await lineage("early"), 1);
      const late = await lineage("late");
      await life(late, 2);
      const names = async (query: string) =>
        (await get(`/api/regions/${homelandId}/figures${query}`)).body.figures.map(
          (f: { lineage_name: string }) => f.lineage_name,
        );
      expect(await names("")).toEqual(["early", "late"]);
      expect(await names(`?include=${late}`)).toEqual(["late", "early"]);
      // Someone who does not live here changes nothing.
      expect(await names("?include=999999")).toEqual(["early", "late"]);
      expect((await get(`/api/regions/${homelandId}/figures?include=x`)).status).toBe(400);
    });

    it("looking back at a year, shows what each person did in that year", async () => {
      await life(await lineage("oak"), 1);
      await database.sql`
        insert into actions (character_id, year, action_type)
        select id, 5, 'rest' from characters
      `;
      const { body } = await get(`/api/regions/${homelandId}/figures?year=5`);
      expect(body.figures[0].last_action).toBe("rest");
      expect(
        (await get(`/api/regions/${homelandId}/figures?year=6`)).body.figures[0].last_action,
      ).toBe("work");
    });

    it("matches the region's population, and can look back to a past year", async () => {
      for (let n = 0; n < 40; n += 1) await life(await lineage(`crowd${n}`), 1);
      await life(await lineage("late"), 8);
      const now = await get(`/api/regions/${homelandId}/figures`);
      const regions = await get("/api/regions");
      expect(now.body.figures).toHaveLength(41);
      expect(regions.body.regions[0].population).toBe(41);
      expect((await get(`/api/regions/${homelandId}/figures?year=5`)).body.figures).toHaveLength(
        40,
      );
    });

    it("answers 404 for an undiscovered region", async () => {
      expect((await get(`/api/regions/${hiddenId}/figures`)).status).toBe(404);
      expect((await get(`/api/regions/${hiddenId}/burial`)).status).toBe(404);
    });
  });

  describe("GET /api/lineages/:id", () => {
    it("shows the public card of a living lineage and nothing private", async () => {
      const oak = await lineage("oak", { lives: 2, discoveries: 3 });
      await life(oak, 1, { year: 3, cause: "famine" });
      await life(oak, 4);

      const { status, body, text } = await get(`/api/lineages/${oak}`);
      expect(status).toBe(200);
      expect(body).toMatchObject({
        name: "oak",
        status: "living",
        life: { born_year: 4, years: 6, region_name: "Homeland", skill: null, skill_level: null },
        lives: 2,
        discoveries: 3,
        projects_contributed: 0,
        past_lives: [{ born_year: 1, died_year: 3, cause: "famine" }],
      });
      expect(text).not.toMatch(PRIVATE);
    });

    it("shows a queued lineage's place in the line", async () => {
      const first = await lineage("first");
      const second = await lineage("second");
      await life(second, 1, { year: 5, cause: "sickness" });
      await database.sql`
        insert into queue_entries (lineage_id, world_id, joined_at) values
        (${first}, ${worldId}, '2026-12-01T00:00:00Z'),
        (${second}, ${worldId}, '2026-12-02T00:00:00Z')
      `;
      expect((await get(`/api/lineages/${second}`)).body).toMatchObject({
        status: "queued",
        life: null,
        queue_position: 2,
      });
      expect((await get(`/api/lineages/${first}`)).body.queue_position).toBe(1);
    });

    it("shows the lineage as it was in a past year", async () => {
      const oak = await lineage("oak");
      await life(oak, 1, { year: 3, cause: "famine" });
      await life(oak, 6);
      const then = await get(`/api/lineages/${oak}?world=${worldId}&year=2`);
      expect(then.body).toMatchObject({ status: "living", life: { born_year: 1, years: 1 } });
      expect(then.body.past_lives).toEqual([]);
      const between = await get(`/api/lineages/${oak}?world=${worldId}&year=4`);
      expect(between.body.life).toBeNull();
      expect(between.body.past_lives).toHaveLength(1);
    });

    it("answers 404 for a lineage that does not exist", async () => {
      expect((await get("/api/lineages/999999")).status).toBe(404);
    });
  });

  it("lists a region's dead, newest first, leaving out anyone living again", async () => {
    const gone = await lineage("gone");
    await life(gone, 1, { year: 4, cause: "famine" });
    const waiting = await lineage("waiting");
    await life(waiting, 1, { year: 7, cause: "sickness" });
    await database.sql`insert into queue_entries (lineage_id, world_id) values (${waiting}, ${worldId})`;
    const back = await lineage("back");
    await life(back, 1, { year: 2, cause: "famine" });
    await life(back, 5);

    const { body, text } = await get(`/api/regions/${homelandId}/burial`);
    expect(body.dead).toEqual([
      {
        lineage_id: waiting,
        lineage_name: "waiting",
        died_year: 7,
        cause: "sickness",
        queued: true,
      },
      { lineage_id: gone, lineage_name: "gone", died_year: 4, cause: "famine", queued: false },
    ]);
    expect(body.more).toBe(0);
    expect(text).not.toMatch(PRIVATE);
  });

  it("ranks the living, oldest first", async () => {
    const elder = await lineage("elder");
    await life(elder, 1);
    await life(await lineage("young"), 8);
    await life(await lineage("gone"), 1, { year: 2, cause: "famine" });

    const { body, text } = await get("/api/rankings?kind=oldest_living");
    expect(body.entries).toHaveLength(2);
    expect(body.entries[0]).toEqual({
      lineage_id: elder,
      lineage_name: "elder",
      value: 9,
      region_id: homelandId,
      world_number: expect.any(Number),
    });
    expect(text).not.toMatch(PRIVATE);
    expect((await get("/api/rankings?kind=richest")).status).toBe(400);
  });

  it("finds a lineage by name, treating % and _ as plain letters", async () => {
    const oak = await lineage("Oakwood");
    await life(oak, 1);
    await lineage("Broken_oak");

    const { body } = await get("/api/search?q=oak");
    expect(body.results).toEqual([
      {
        kind: "lineage",
        id: oak,
        name: "Oakwood",
        region_id: homelandId,
        link: `/lineages/${oak}`,
      },
      {
        kind: "lineage",
        id: expect.any(Number),
        name: "Broken_oak",
        region_id: null,
        link: expect.stringMatching(/^\/lineages\/\d+$/),
      },
    ]);
    expect((await get("/api/search?q=%25%25")).body.results).toEqual([]);
    expect((await get("/api/search?q=_oak")).body.results).toHaveLength(1);
    expect((await get("/api/search?q=")).status).toBe(400);
  });
});
