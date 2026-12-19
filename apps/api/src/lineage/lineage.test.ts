import { AUTH } from "@civ/config";
import { createSession, findOrCreateUser } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RULESET_DEFAULTS } from "@civ/rules";
import { buildApp } from "../app";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(!isLocalDatabase(databaseUrl))("naming a lineage", () => {
  let database: TestDatabase;
  let app: FastifyInstance;
  let clock: Date;
  let worldId: number;

  /** Creates an account and returns the cookie of a signed-in session for it. */
  async function signedIn(email: string) {
    const found = await findOrCreateUser(database.db, { email });
    if (found.status !== "ok") throw new Error("could not create user");
    const token = await createSession(database.db, {
      userId: found.user.id,
      now: clock,
      ttlDays: 30,
    });
    return { userId: found.user.id, cookie: `${AUTH.sessionCookie}=${token}` };
  }

  /** Sends exactly this body. */
  const submitRaw = (cookie: string | null, payload: unknown) =>
    app.inject({
      method: "POST",
      url: "/api/lineage",
      headers: cookie ? { cookie } : {},
      payload: payload as object,
    });
  /** Names a lineage as the page does: with the age box ticked. */
  const submit = (cookie: string | null, payload: object) =>
    submitRaw(cookie, { ageConfirmed: true, ...payload });

  const lineages = () => database.sql`select id, user_id, name, lives from lineages order by id`;
  const queue = () =>
    database.sql`select lineage_id, world_id, joined_at from queue_entries order by joined_at, id`;

  beforeAll(async () => {
    // Several connections, so the simultaneous requests below really do overlap.
    database = await createTestDatabase(databaseUrl!, "api_lineage", { connections: 4 });
  });

  beforeEach(async () => {
    await database.truncateAll();
    clock = new Date("2026-12-09T12:00:00Z");
    const [world] = await database.sql`
      insert into worlds (number, seed) values (1, 42) returning id
    `;
    worldId = Number(world!.id);
    // An ended world too, so "the active world" is a real choice.
    await database.sql`
      insert into worlds (number, seed, status, ended_at) values (2, 43, 'ended', now())
    `;
    app = buildApp({
      commit: "test",
      checkDatabase: async () => true,
      rulesetVersion: async () => 1,
      auth: {
        db: database.db,
        appUrl: "https://play.example.com",
        mailer: null,
        google: null,
        adminEmails: ["boss@example.com"],
        now: () => clock,
      },
      blockedLineageNames: async () => ["admin"],
    });
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(async () => {
    await database.destroy();
  });

  it("creates one lineage and one queue entry for the active world, and returns 201", async () => {
    const ash = await signedIn("ash@example.com");
    const response = await submit(ash.cookie, { name: "  Oak   wood " });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({
      lineage: { name: "Oak wood" },
      born: false,
      queue: { position: 1 },
    });

    const rows = await lineages();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "Oak wood", lives: 0 });
    expect(Number(rows[0]!.user_id)).toBe(ash.userId);

    const entries = await queue();
    expect(entries).toHaveLength(1);
    expect(Number(entries[0]!.world_id)).toBe(worldId);
    expect(Number(entries[0]!.lineage_id)).toBe(Number(rows[0]!.id));
    expect(new Date(entries[0]!.joined_at).toISOString()).toBe(clock.toISOString());

    const me = await app.inject({ url: "/api/me", headers: { cookie: ash.cookie } });
    expect(me.json()).toMatchObject({ hasLineage: true, lineage: { name: "Oak wood" } });
  });

  it("puts later players behind earlier ones", async () => {
    const positions: number[] = [];
    for (const [index, name] of ["Ash", "Birch", "Cedar"].entries()) {
      // The second and third join at the same instant: id breaks the tie.
      if (index === 1) clock = new Date(clock.getTime() + 1000);
      const player = await signedIn(`${name}@example.com`);
      positions.push((await submit(player.cookie, { name })).json().queue.position);
    }
    expect(positions).toEqual([1, 2, 3]);
  });

  it("returns 409 'That lineage name is taken' for a name differing only by case or spaces", async () => {
    await submit((await signedIn("ash@example.com")).cookie, { name: "Oakwood" });
    const birch = await signedIn("birch@example.com");

    for (const name of ["oakwood", "OAKWOOD", "  Oakwood  ", "oakWOOD"]) {
      const response = await submit(birch.cookie, { name });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({
        code: "LINEAGE_NAME_TAKEN",
        message: "That lineage name is taken",
      });
    }
    expect(await lineages()).toHaveLength(1);
    expect(await queue()).toHaveLength(1);

    // The refused player can still pick another name.
    expect((await submit(birch.cookie, { name: "Birch" })).statusCode).toBe(201);
  });

  it("returns 400 and names the rule for names that break a rule", async () => {
    const ash = await signedIn("ash@example.com");
    const cases: [string, string, string][] = [
      ["Al", "too_short", "Use at least 3 characters."],
      ["a".repeat(25), "too_long", "Use at most 24 characters."],
      ["Ash!", "invalid_characters", "Use only letters, digits, spaces, apostrophes and hyphens."],
      [
        "Ash_wood",
        "invalid_characters",
        "Use only letters, digits, spaces, apostrophes and hyphens.",
      ],
      ["Åsh", "invalid_characters", "Use only letters, digits, spaces, apostrophes and hyphens."],
      [
        "<b>Ash</b>",
        "invalid_characters",
        "Use only letters, digits, spaces, apostrophes and hyphens.",
      ],
      ["12345", "needs_letter", "Include at least one letter."],
      ["Real Admin", "blocked", "That name is not allowed. Choose another."],
    ];
    for (const [name, rule, message] of cases) {
      const response = await submit(ash.cookie, { name });
      expect(response.statusCode, name).toBe(400);
      expect(response.json()).toEqual({ code: "INVALID_LINEAGE_NAME", message, rule });
    }
    expect(await lineages()).toHaveLength(0);
    expect(await queue()).toHaveLength(0);
  });

  it("accepts names at both length limits, with every allowed kind of character", async () => {
    for (const [index, name] of ["Ash", "a".repeat(24), "O'Neill-Vance 2"].entries()) {
      const player = await signedIn(`player${index}@example.com`);
      expect((await submit(player.cookie, { name })).statusCode, name).toBe(201);
    }
  });

  it("returns 400 for a body with no name, a non-text name, or extra fields", async () => {
    const ash = await signedIn("ash@example.com");
    for (const payload of [{}, { name: 42 }, { name: "Ash", lives: 99 }]) {
      const response = await submit(ash.cookie, payload);
      expect(response.statusCode).toBe(400);
      expect(response.json().code).toBe("INVALID_LINEAGE_NAME");
    }
    expect(await lineages()).toHaveLength(0);
  });

  it("refuses a name that is not fit for all ages, however it is dressed up", async () => {
    const ash = await signedIn("ash@example.com");
    for (const name of ["Shit Lords", "sh1t", "Big Ass"]) {
      const response = await submit(ash.cookie, { name });
      expect(response.statusCode, name).toBe(400);
      expect(response.json()).toMatchObject({ code: "INVALID_LINEAGE_NAME", rule: "offensive" });
    }
    expect((await submit(ash.cookie, { name: "Cassidy" })).statusCode).toBe(201);
  });

  it("names nothing until the player confirms they are old enough, and records when they did", async () => {
    const ash = await signedIn("ash@example.com");
    for (const payload of [{ name: "Oakwood" }, { name: "Oakwood", ageConfirmed: false }]) {
      const response = await submitRaw(ash.cookie, payload);
      expect(response.statusCode).toBe(400);
      expect(response.json().code).toBe("AGE_CONFIRMATION_REQUIRED");
    }
    expect(await lineages()).toHaveLength(0);
    const confirmed = () =>
      database.sql`select age_confirmed_at from users where id = ${ash.userId}`;
    expect((await confirmed())[0]!.age_confirmed_at).toBeNull();

    expect((await submit(ash.cookie, { name: "Oakwood" })).statusCode).toBe(201);
    expect(new Date((await confirmed())[0]!.age_confirmed_at).toISOString()).toBe(
      clock.toISOString(),
    );
  });

  it("returns 409 on a second call and leaves the stored name unchanged", async () => {
    const ash = await signedIn("ash@example.com");
    await submit(ash.cookie, { name: "Oakwood" });

    for (const name of ["Birch", "Oakwood"]) {
      const response = await submit(ash.cookie, { name });
      expect(response.statusCode).toBe(409);
      expect(response.json().code).toBe("LINEAGE_ALREADY_NAMED");
    }
    expect((await lineages()).map((row) => row.name)).toEqual(["Oakwood"]);
    expect(await queue()).toHaveLength(1);
  });

  it("has no route that edits a name", async () => {
    const ash = await signedIn("ash@example.com");
    await submit(ash.cookie, { name: "Oakwood" });
    for (const method of ["PUT", "PATCH", "DELETE"] as const) {
      const response = await app.inject({
        method,
        url: "/api/lineage",
        headers: { cookie: ash.cookie },
        payload: { name: "Birch", ageConfirmed: true },
      });
      expect(response.statusCode).toBe(404);
    }
    expect((await lineages()).map((row) => row.name)).toEqual(["Oakwood"]);
  });

  it("gives one 201 and one 409 when two users ask for the same name at once", async () => {
    for (let round = 0; round < 10; round++) {
      await database.sql`truncate queue_entries, lineages restart identity cascade`;
      const ash = await signedIn(`ash${round}@example.com`);
      const birch = await signedIn(`birch${round}@example.com`);

      const responses = await Promise.all([
        submit(ash.cookie, { name: "Oakwood" }),
        submit(birch.cookie, { name: "oakwood" }),
      ]);

      expect(responses.map((response) => response.statusCode).sort()).toEqual([201, 409]);
      const refused = responses.find((response) => response.statusCode === 409)!;
      expect(refused.json().message).toBe("That lineage name is taken");
      expect(await lineages()).toHaveLength(1);
      expect(await queue()).toHaveLength(1);
    }
  });

  it("gives one 201 and one 409 when one user submits twice at once", async () => {
    const ash = await signedIn("ash@example.com");
    const responses = await Promise.all([
      submit(ash.cookie, { name: "Oakwood" }),
      submit(ash.cookie, { name: "Birch" }),
    ]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([201, 409]);
    expect(await lineages()).toHaveLength(1);
    expect(await queue()).toHaveLength(1);
  });

  it("returns 401 when signed out, and creates nothing", async () => {
    const response = await submit(null, { name: "Oakwood" });
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe("NOT_SIGNED_IN");
    expect(await lineages()).toHaveLength(0);
  });

  it("creates neither row when there is no active world", async () => {
    await database.sql`update worlds set status = 'ended', ended_at = now()`;
    const ash = await signedIn("ash@example.com");

    const response = await submit(ash.cookie, { name: "Oakwood" });
    expect(response.statusCode).toBe(503);
    expect(response.json().code).toBe("NO_ACTIVE_WORLD");
    expect(await lineages()).toHaveLength(0);
    expect(await queue()).toHaveLength(0);
  });

  describe("while the world is small", () => {
    let open: FastifyInstance;

    beforeEach(async () => {
      await database.sql`
        insert into regions (world_id, name, terrain, capacity, discovered)
        values (${worldId}, 'Homeland', 'river_valley', 150, true)
      `;
      open = buildApp({
        commit: "test",
        checkDatabase: async () => true,
        rulesetVersion: async () => 1,
        auth: {
          db: database.db,
          appUrl: "https://play.example.com",
          mailer: null,
          google: null,
          now: () => clock,
        },
        world: { ruleset: async () => RULESET_DEFAULTS, yearDeadline: (start) => start },
      });
    });

    afterEach(async () => {
      await open.close();
    });

    it("starts a new player at once, with no wait in the queue", async () => {
      const ash = await signedIn("ash@example.com");
      const response = await open.inject({
        method: "POST",
        url: "/api/lineage",
        headers: { cookie: ash.cookie },
        payload: { name: "Ash", ageConfirmed: true },
      });
      expect(response.statusCode, response.body).toBe(201);
      expect(response.json()).toEqual({ lineage: { name: "Ash" }, born: true, queue: null });
      expect(await queue()).toHaveLength(0);
      const turn = await open.inject({ url: "/api/me/queue", headers: { cookie: ash.cookie } });
      expect(turn.json()).toMatchObject({ code: "NOT_IN_QUEUE", state: "living" });
    });

    it("lets a player who is waiting start now, and says when they can", async () => {
      const ash = await signedIn("ash@example.com");
      // Named before births were open: waiting in the queue.
      await submit(ash.cookie, { name: "Ash" });
      const status = await open.inject({ url: "/api/me/queue", headers: { cookie: ash.cookie } });
      expect(status.json()).toMatchObject({ can_be_born_now: true });

      const born = await open.inject({
        method: "POST",
        url: "/api/me/born",
        headers: { cookie: ash.cookie },
      });
      expect(born.statusCode).toBe(201);
      expect(born.json()).toMatchObject({ status: "born" });
      // Only once.
      const again = await open.inject({
        method: "POST",
        url: "/api/me/born",
        headers: { cookie: ash.cookie },
      });
      expect(again.json()).toMatchObject({ code: "NOT_IN_QUEUE" });
    });

    it("needs a signed-in player", async () => {
      const response = await open.inject({ method: "POST", url: "/api/me/born" });
      expect(response.statusCode).toBe(401);
    });
  });

  describe("deleting an account", () => {
    const remove = (cookie: string | null, payload: unknown = { confirm: "delete my account" }) =>
      app.inject({
        method: "DELETE",
        url: "/api/me",
        headers: cookie ? { cookie } : {},
        payload: payload as object,
      });
    const user = async (id: number) =>
      (
        await database.sql`select email, google_id, deleted_at, reminder_opt_in from users where id = ${id}`
      )[0]!;

    it("needs a signed-in player and the phrase, and changes nothing without them", async () => {
      const ash = await signedIn("ash@example.com");
      await submit(ash.cookie, { name: "Oakwood" });
      expect((await remove(null)).statusCode).toBe(401);
      for (const payload of [{}, { confirm: "yes" }, { confirm: "delete my account", extra: 1 }]) {
        const response = await remove(ash.cookie, payload);
        expect(response.statusCode).toBe(400);
        expect(response.json().code).toBe("CONFIRMATION_REQUIRED");
      }
      expect((await user(ash.userId)).email).toBe("ash@example.com");
      expect((await lineages()).map((row) => row.name)).toEqual(["Oakwood"]);
    });

    it("erases the email and the name, signs the player out and takes them out of the game", async () => {
      const ash = await signedIn("ash@example.com");
      const birch = await signedIn("birch@example.com");
      await submit(ash.cookie, { name: "Oakwood" });
      await submit(birch.cookie, { name: "Birch" });
      const [mine] = await database.sql`select id from lineages where user_id = ${ash.userId}`;
      const lineageId = Number(mine!.id);
      // A living character, an emailed link and a second session, to see them all go.
      const [region] = await database.sql`
        insert into regions (world_id, name, terrain, capacity, discovered)
        values (${worldId}, 'Homeland', 'river_valley', 150, true)
        returning id
      `;
      await database.sql`delete from queue_entries where lineage_id = ${lineageId}`;
      await database.sql`
        insert into characters (lineage_id, world_id, region_id, born_year)
        values (${lineageId}, ${worldId}, ${region!.id}, 1)
      `;
      await database.sql`
        insert into magic_link_tokens (email, token_hash, expires_at)
        values ('ash@example.com', 'hash-1', now() + interval '1 hour')
      `;
      await signedIn("ash@example.com");

      const response = await remove(ash.cookie);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: "deleted" });
      const cleared = response.cookies.find((entry) => entry.name === AUTH.sessionCookie)!;
      expect(cleared.value).toBe("");

      const gone = await user(ash.userId);
      expect(gone.email).toBeNull();
      expect(gone.google_id).toBeNull();
      expect(gone.deleted_at).not.toBeNull();
      expect(gone.reminder_opt_in).toBe(false);
      expect(await database.sql`select 1 from sessions where user_id = ${ash.userId}`).toHaveLength(
        0,
      );
      expect(await database.sql`select 1 from magic_link_tokens`).toHaveLength(0);
      expect(
        (await app.inject({ url: "/api/me", headers: { cookie: ash.cookie } })).statusCode,
      ).toBe(401);

      const [lineage] = await database.sql`
        select name, retired_at from lineages where id = ${lineageId}
      `;
      expect(lineage!.name).toBe(`Departed #${lineageId}`);
      expect(lineage!.retired_at).not.toBeNull();
      const [character] = await database.sql`
        select died_year, cause_of_death from characters where lineage_id = ${lineageId}
      `;
      expect(character).toMatchObject({ died_year: 1, cause_of_death: "departed" });
      expect(
        await database.sql`select 1 from queue_entries where lineage_id = ${lineageId}`,
      ).toHaveLength(0);

      // Nobody else is touched.
      expect((await user(birch.userId)).email).toBe("birch@example.com");
      expect(
        (await app.inject({ url: "/api/me", headers: { cookie: birch.cookie } })).statusCode,
      ).toBe(200);
    });

    it("lets the same email sign up again as someone new, and frees the old name", async () => {
      const ash = await signedIn("ash@example.com");
      await submit(ash.cookie, { name: "Oakwood" });
      await remove(ash.cookie);

      const back = await signedIn("ash@example.com");
      expect(back.userId).not.toBe(ash.userId);
      const me = await app.inject({ url: "/api/me", headers: { cookie: back.cookie } });
      expect(me.json()).toMatchObject({ email: "ash@example.com", lineage: null });
      expect((await submit(back.cookie, { name: "Oakwood" })).statusCode).toBe(201);
    });

    it("deletes an account that never named a lineage", async () => {
      const ash = await signedIn("ash@example.com");
      expect((await remove(ash.cookie)).statusCode).toBe(200);
      expect((await user(ash.userId)).email).toBeNull();
    });
  });

  describe("the admin's numbers", () => {
    const get = (url: string, cookie?: string) =>
      app.inject({ url, headers: cookie ? { cookie } : {} });

    it("tells only the admin that they are one", async () => {
      const boss = await signedIn("Boss@Example.com");
      const ash = await signedIn("ash@example.com");
      expect((await get("/api/me", boss.cookie)).json().admin).toBe(true);
      expect("admin" in (await get("/api/me", ash.cookie)).json()).toBe(false);
    });

    it("does not exist for anyone else, and needs a sign-in", async () => {
      const ash = await signedIn("ash@example.com");
      expect((await get("/api/me/admin/stats")).statusCode).toBe(401);
      const refused = await get("/api/me/admin/stats", ash.cookie);
      expect(refused.statusCode).toBe(404);
      expect(refused.body).not.toMatch(/bots|humans/);
    });

    it("gives the admin the counts, and never stores them in a cache", async () => {
      const boss = await signedIn("boss@example.com");
      const ash = await signedIn("ash@example.com");
      await submit(ash.cookie, { name: "Oakwood" });
      const response = await get("/api/me/admin/stats", boss.cookie);
      expect(response.statusCode).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      const stats = response.json();
      expect(stats.humans).toMatchObject({ accounts: 2, named: 1, waiting: 1, unnamed: 1 });
      expect(stats.bots).toEqual({ active: 0, living: 0, waiting: 0, retired: 0 });
      expect(stats.world).toMatchObject({ number: 1, year: 1 });
      expect(response.body).not.toMatch(/@/);
    });

    it("stops working for an admin whose account is deleted and taken by nobody", async () => {
      const boss = await signedIn("boss@example.com");
      await app.inject({
        method: "DELETE",
        url: "/api/me",
        headers: { cookie: boss.cookie },
        payload: { confirm: "delete my account" },
      });
      expect((await get("/api/me/admin/stats", boss.cookie)).statusCode).toBe(401);
    });
  });
});
