import { AUTH, yearDeadline } from "@civ/config";
import { createSession, findOrCreateUser, seedSituations } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS, type Ruleset } from "@civ/rules";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../app";
import { type Mailer, type OutgoingEmail, resendMailer } from "../auth/mailer";
import { type TurnEmailInput, composeTurnEmail, eraWords } from "./compose";
import { type TurnEmailDeps, scheduleTurnEmails, sendTurnEmails } from "./send";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;

const at = (iso: string) => new Date(iso);
/** Year 10 began just after midnight on 9 December. Its deadline is 00:00 on the 10th. */
const YEAR_STARTED = "2026-12-09T00:00:30Z";
const WORLD_YEAR = 10;
const APP_URL = "https://play.example.com";

const input = (overrides: Partial<TurnEmailInput> = {}): TurnEmailInput => ({
  appUrl: APP_URL,
  token: "tok_abcdefghijklmnopqrstuvwxyz",
  lineageName: "Ash",
  world: { number: 3, year: 61, era: 2 },
  hoursLeft: 9,
  lastYear: {
    year: 60,
    populationStart: 320,
    births: 14,
    deaths: 31,
    populationEnd: 303,
    deathsByCause: { attrition: 27, sickness: 4, starvation: 0 },
    food: { produced: 1008.8, consumed: 320.4, reserve: 1769.4 },
    cataclysm: null,
    reasons: ["A die-off brought on by a new age took 27 people."],
  },
  previousWorld: null,
  state: {
    living: 303,
    cap: 1000,
    waiting: 12,
    stability: { value: 72.5, max: 100 },
    knowledge: 9,
    foodReserve: 1769.4,
    warnings: ["Farming adoption at 68%, transition risk elevated"],
    eraSummary: "Metalworking adoption at 4% of the 31% the next era needs",
    collapse: { line: 144, margin: 159 },
  },
  you: {
    kind: "living",
    lastAction: { label: "Explore", submitted: true, goldEarned: 1 },
    newborn: false,
    gold: 7,
    skill: "Farming",
    chosen: null,
    defaultLabel: "Work",
    choices: [
      { actionType: "work", label: "Work", foodNote: "Food: gathers enough for 2 people." },
      { actionType: "explore", label: "Explore", foodNote: "Food: gathers none, and uses extra." },
      { actionType: "rest", label: "Rest", foodNote: "Food: gathers very little." },
    ],
  },
  ...overrides,
});

describe("the daily email, as written", () => {
  it("recaps last year, says how the world and the player stand, and offers the moves", () => {
    const email = composeTurnEmail(input());
    expect(email.subject).toBe("Year 61: your move in Civilizations");
    {
      const body = email.text;
      expect(body).toContain("Ash, year 61 of world 3 is open.");
      // Last year.
      expect(body).toContain("A die-off brought on by a new age took 27 people.");
      expect(body).toContain(
        "People: 320 at the start, 14 births, 31 deaths (27 to a die-off, 4 to sickness), 303 at the end.",
      );
      expect(body).toContain("Food: 1,009 gathered, 320 eaten, 1,769 in store.");
      // The world now: players remaining, and what threatens them.
      expect(body).toContain(
        "303 people alive of the 1,000 the land can hold, in the Agricultural era.",
      );
      expect(body).toContain("12 are waiting to be born.");
      expect(body).toContain("Stability 73 of 100. Food in store 1,769. Knowledge 9.");
      expect(body).toContain("Collapse line: 144 people. The civilization is 159 above it.");
      expect(body).toContain("Warning: Farming adoption at 68%, transition risk elevated.");
      // The player.
      expect(body).toContain("Last year you chose Explore.");
      expect(body).toContain("You earned 1 gold.");
      expect(body).toContain("You have 7 gold and the skill Farming.");
      expect(body).toContain("Moves for year 61 close in about 9 hours.");
    }
    // Whole numbers only.
    expect(email.text.replace(/https?:\/\/\S+/g, "")).not.toMatch(/\d\.\d/);
  });

  it("says the same in its designed form: a masthead, the moves, figures and warnings", () => {
    const { html } = composeTurnEmail(input());
    /** What a reader sees: the markup and the hidden inbox line taken away. */
    const seen = html
      .replace(/<div style="display: none[^>]*>[\s\S]*?<\/div>/, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;|&rarr;/g, " ")
      .replace(/\s+/g, " ");
    for (const words of [
      "Civilizations Year 61 World 3 · the Agricultural era",
      "Ash, a new year is open and it is your move.",
      "Your move for year 61",
      "Tap one to choose it. If you choose nothing, Work is played for you and it counts as a missed turn.",
      "Moves for year 61 close in about 9 hours.",
      "What happened in year 60",
      "A die-off brought on by a new age took 27 people.",
      "Alive at the start 320",
      "Alive at the end 303",
      "Born +14",
      "Died −31 27 to a die-off, 4 to sickness",
      "Food: 1,009 gathered, 320 eaten, 1,769 in store.",
      "Alive 303 of 1,000 the land can hold",
      "Waiting to be born 12",
      "Stability 73 of 100",
      "Food in store 1,769",
      "Knowledge 9",
      "Collapse line 144 159 above it",
      "Warning. Farming adoption at 68%, transition risk elevated.",
      "Last year you chose Explore.",
      "You have 7 gold and the skill Farming.",
    ]) {
      expect(seen, words).toContain(words);
    }
    // The moves come before the recap: they are what the email is for.
    expect(seen.indexOf("Your move for year 61")).toBeLessThan(
      seen.indexOf("What happened in year 60"),
    );
    // Whole numbers only, in what is read.
    expect(seen).not.toMatch(/\d\.\d/);
    // The line an inbox shows beside the subject.
    expect(html).toContain(
      "Year 60: 31 deaths, 14 births, 303 alive. Moves for year 61 close in about 9 hours.",
    );
    // Built for mail apps: tables and inline styles, no stylesheet, script or image to load.
    expect(html).not.toMatch(/<style|<script|<img|<link/);
    expect(html).toContain('role="presentation"');
    // Stability at 73 of 100 draws a bar 73 wide.
    expect(html).toContain('<td width="73%"');
  });

  it("gives each move its own link, which opens the page that makes it", () => {
    const email = composeTurnEmail(input());
    for (const action of ["work", "explore", "rest"]) {
      const link = `${APP_URL}/email/turn?t=tok_abcdefghijklmnopqrstuvwxyz&a=${action}`;
      expect(email.text).toContain(link);
      expect(email.html).toContain(`<a href="${link.replace("&", "&amp;")}"`);
    }
    expect(email.text).toContain("Work (Food: gathers enough for 2 people.)");
    // Learn needs a skill chosen, so it is left to the game.
    expect(email.text).not.toMatch(/a=learn|a=migrate/);
    expect(email.text).toContain(`To learn a skill, or see everything first: ${APP_URL}/world`);
  });

  it("says when a turn was missed, and when a move is already chosen", () => {
    const missed = composeTurnEmail(
      input({
        you: {
          ...(input().you as Extract<TurnEmailInput["you"], { kind: "living" }>),
          lastAction: { label: "Work", submitted: false, goldEarned: 0 },
          chosen: "Rest",
        },
      }),
    );
    expect(missed.text).toContain(
      "Last year you missed your turn, and Work was played for you. Missed turns raise your risk.",
    );
    expect(missed.text).not.toContain("You earned");
    expect(missed.text).toContain("You have chosen Rest. You can change it until the year closes.");
  });

  it("tells a newborn it is their first turn, and says nothing of last year when it is not known", () => {
    const living = input().you as Extract<TurnEmailInput["you"], { kind: "living" }>;
    const born = composeTurnEmail(input({ you: { ...living, lastAction: null, newborn: true } }));
    expect(born.text).toContain("You were born last year. This is your first turn.");
    const unknown = composeTurnEmail(
      input({ you: { ...living, lastAction: null, newborn: false } }),
    );
    expect(unknown.text).not.toContain("born last year");
    expect(unknown.text).not.toContain("Last year you");
    expect(unknown.text).toContain("You have 7 gold and the skill Farming.");
  });

  it("tells a player who died where they stand in the line, with no move to make", () => {
    const email = composeTurnEmail(
      input({ you: { kind: "waiting", diedOf: "attrition", position: 3, birthYear: 64 } }),
    );
    expect(email.subject).toBe("Year 60 in Civilizations: what happened");
    expect(email.text).toContain("Your character died last year, of a die-off.");
    expect(email.text).toContain(
      "You are number 3 in the line to be born. You can expect to be born in year 64.",
    );
    expect(email.text).not.toContain("/email/turn");
    expect(email.html).not.toContain("/email/turn");
    expect(email.html).not.toContain("Your move for year");
    expect(email.html).toContain("Ash, a new year is open.");
    expect(email.html).toContain(`<a href="${APP_URL}/world"`);
    expect(email.text).toContain(`Open the game: ${APP_URL}/world`);
    const noRoom = composeTurnEmail(
      input({ you: { kind: "waiting", diedOf: null, position: 40, birthYear: null } }),
    );
    expect(noRoom.text).toContain(
      "You are number 40 in the line to be born. There is no room in sight yet.",
    );
    expect(noRoom.text).not.toContain("died last year");
  });

  it("says how the last world ended when a new one has just begun", () => {
    const email = composeTurnEmail(
      input({
        world: { number: 4, year: 1, era: 1 },
        lastYear: null,
        previousWorld: { number: 3, yearsLasted: 212, furthestEra: 9, cause: "wipe_out" },
        you: { kind: "waiting", diedOf: null, position: 1, birthYear: 1 },
      }),
    );
    expect(email.subject).toBe("A new world has begun in Civilizations");
    expect(email.text).toContain(
      "World 3 is over. It lasted 212 years, got as far as the Modern era, and ended with the collapse of the civilization.",
    );
    expect(email.text).toContain("World 4 has begun in the Stone Age, and everyone starts again.");
    expect(eraWords(3)).toBe("the Bronze Age");
  });

  it("warns when the civilization is below its collapse line", () => {
    const base = input();
    const email = composeTurnEmail(
      input({ state: { ...base.state, collapse: { line: 144, margin: -11 } } }),
    );
    expect(email.html).toContain("<strong>Below the collapse line.</strong>");
    expect(email.html).toContain("The civilization is 11 short of the 144 people it needs");
    expect(email.text).toContain(
      "Collapse line: 144 people. The civilization is 11 below it, and ends this year unless that changes.",
    );
  });

  it("lets every email be unsubscribed from, in one press from the mail app", () => {
    const email = composeTurnEmail(input());
    expect(email.text).toContain(
      `Stop these emails: ${APP_URL}/email/unsubscribe?t=tok_abcdefghijklmnopqrstuvwxyz`,
    );
    expect(email.html).toContain("Stop these emails</a>");
    expect(email.headers).toEqual({
      "List-Unsubscribe": `<${APP_URL}/api/email/unsubscribe?t=tok_abcdefghijklmnopqrstuvwxyz>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    expect(email.text).toContain("do not forward it");
  });

  it("never lets a lineage's name put markup into the email", () => {
    const email = composeTurnEmail(input({ lineageName: '<img src=x onerror="steal()">' }));
    expect(email.html).not.toContain("<img");
    expect(email.html).toContain("&lt;img src=x onerror=&quot;steal()&quot;&gt;");
  });
});

describe("the daily email: the year's card", () => {
  const dilemma = {
    kind: "dilemma" as const,
    title: "Fever in the camp",
    body: "A family has a fever the others fear will spread.",
    effects: [],
    answers: { a: "Keep them at the edge of camp", b: "Take them in and tend them" },
  };

  it("shows a condition and what it changes, before the moves", () => {
    const email = composeTurnEmail(
      input({
        situation: {
          kind: "condition",
          title: "Harsh winter",
          body: "Snow comes early and stays late.",
          effects: ["All food grown is down 20%."],
          answers: null,
        },
      }),
    );
    for (const words of ["THIS YEAR'S CONDITION", "Harsh winter", "All food grown is down 20%."]) {
      expect(email.text, words).toContain(words);
    }
    expect(email.text.indexOf("Harsh winter")).toBeLessThan(email.text.indexOf("YOUR MOVE"));
    expect(email.html).toContain("Harsh winter");
    expect(email.html).toContain("All food grown is down 20%.");
    expect(email.html.indexOf("Harsh winter")).toBeLessThan(email.html.indexOf("/email/turn"));
  });

  it("shows a dilemma's two answers and how to answer, and no link that answers by itself", () => {
    const email = composeTurnEmail(input({ situation: dilemma }));
    expect(email.text).toContain("THIS YEAR'S DILEMMA");
    expect(email.text).toContain(
      'The two answers: "Keep them at the edge of camp" or "Take them in and tend them".',
    );
    expect(email.text).toContain("pick your answer on the page that opens");
    expect(email.text).toContain("Nobody sees how you answered.");
    for (const answer of Object.values(dilemma.answers)) expect(email.html).toContain(answer);
    // Every link is a move, the game or the unsubscribe page: none carries an answer.
    const links = [...email.html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]!);
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link).not.toMatch(/dilemma|answer/);
    // Nothing says which answer is for the common good, or how anyone has answered.
    expect(`${email.text} ${email.html}`).not.toMatch(/common good|so far/i);
  });

  it("tells a player waiting to be born about the dilemma without asking them to answer", () => {
    const email = composeTurnEmail(
      input({
        situation: dilemma,
        you: { kind: "waiting", diedOf: null, position: 1, birthYear: null },
      }),
    );
    expect(email.text).toContain("Fever in the camp");
    expect(email.text).toContain("Only the living answer.");
    expect(email.text).not.toContain("pick your answer");
  });

  it("shows a quiet year's card without calling the year safe", () => {
    const email = composeTurnEmail(
      input({
        situation: {
          kind: "quiet",
          title: "Long evenings",
          body: "The fires burn late.",
          effects: [],
          answers: null,
        },
      }),
    );
    expect(email.text).toContain("Long evenings");
    expect(email.text).toContain("No special conditions change this year's rules.");
    expect(email.text).not.toMatch(/safe|calm|nothing to fear/i);
  });

  it("says nothing of a card when none was dealt", () => {
    for (const situation of [null, undefined]) {
      const email = composeTurnEmail(input({ situation }));
      expect(email.text).not.toContain("THIS YEAR");
      expect(email.html).not.toMatch(/This year&#39;s|No special conditions/);
    }
  });

  it("keeps a card's words from being read as markup", () => {
    const email = composeTurnEmail(
      input({
        situation: { ...dilemma, title: "<script>x</script>", answers: { a: "<b>A</b>", b: "B" } },
      }),
    );
    expect(email.html).not.toContain("<script>");
    expect(email.html).not.toContain("<b>A</b>");
  });
});

describe("the Resend mailer", () => {
  it("sends up to a hundred emails in each request, with their headers, and never an address in an error", async () => {
    const requests: { url: string; body: unknown[] }[] = [];
    const mailer = resendMailer({
      apiKey: "key",
      from: "Civilizations <play@example.com>",
      fetch: (async (url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as unknown[];
        requests.push({ url, body });
        // The second request is refused.
        return new Response("{}", { status: requests.length === 2 ? 500 : 200 });
      }) as typeof fetch,
    });
    const emails: OutgoingEmail[] = Array.from({ length: 150 }, (_, index) => ({
      to: `p${index}@example.com`,
      subject: "s",
      text: "t",
      html: "<p>t</p>",
      headers: { "List-Unsubscribe": "<https://example.com/u>" },
    }));
    const accepted = await mailer.sendMany(emails);
    expect(requests.map((request) => request.body.length)).toEqual([100, 50]);
    expect(requests[0]!.url).toBe("https://api.resend.com/emails/batch");
    expect(requests[0]!.body[0]).toEqual({
      from: "Civilizations <play@example.com>",
      to: ["p0@example.com"],
      subject: "s",
      text: "t",
      html: "<p>t</p>",
      headers: { "List-Unsubscribe": "<https://example.com/u>" },
    });
    expect(accepted.slice(0, 100).every(Boolean)).toBe(true);
    expect(accepted.slice(100).some(Boolean)).toBe(false);
    expect(await mailer.sendMany([])).toEqual([]);
  });
});

describe.skipIf(!isLocalDatabase(databaseUrl))("the daily email, sent", () => {
  let database: TestDatabase;
  let app: FastifyInstance;
  let clock: Date;
  let worldId: number;
  let homelandId: number;
  let outbox: OutgoingEmail[];
  let refuse: boolean;
  const mailer: Mailer = {
    async sendMany(emails) {
      if (refuse) return emails.map(() => false);
      outbox.push(...emails);
      return emails.map(() => true);
    },
    async sendMagicLink() {},
  };
  const ruleset = RULESET_DEFAULTS as Ruleset;
  const deps = (): TurnEmailDeps => ({
    db: database.db,
    mailer,
    appUrl: APP_URL,
    ruleset: async () => ruleset,
    yearDeadline: (started) =>
      yearDeadline(started, { appEnv: "production", yearIntervalMinutes: null }),
    now: () => clock,
    batchSize: 2,
  });

  interface Player {
    userId: number;
    cookie: string;
    characterId: number;
  }
  async function player(
    name: string,
    options: { living?: boolean; bot?: boolean; lineage?: boolean } = {},
  ): Promise<Player> {
    const found = await findOrCreateUser(database.db, { email: `${name}@example.com` });
    if (found.status !== "ok") throw new Error("could not create user");
    const token = await createSession(database.db, {
      userId: found.user.id,
      now: clock,
      ttlDays: 30,
    });
    let characterId = 0;
    if (options.lineage !== false) {
      const [lineage] = await database.sql`
        insert into lineages (user_id, name, is_bot)
        values (${found.user.id}, ${name}, ${options.bot ?? false}) returning id
      `;
      if (options.living !== false) {
        const [row] = await database.sql`
          insert into characters (lineage_id, world_id, region_id, born_year, gold)
          values (${lineage!.id}, ${worldId}, ${homelandId}, 1, 4) returning id
        `;
        characterId = Number(row!.id);
      } else {
        await database.sql`
          insert into characters (lineage_id, world_id, region_id, born_year, died_year, cause_of_death)
          values (${lineage!.id}, ${worldId}, ${homelandId}, 1, ${WORLD_YEAR - 1}, 'sickness')
        `;
        await database.sql`
          insert into queue_entries (lineage_id, world_id) values (${lineage!.id}, ${worldId})
        `;
      }
    }
    return { userId: found.user.id, cookie: `${AUTH.sessionCookie}=${token}`, characterId };
  }
  const to = (name: string) => outbox.filter((email) => email.to === `${name}@example.com`);
  const tokenIn = (email: OutgoingEmail) => /[?&]t=([^&\s]+)/.exec(email.text)![1]!;
  const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method: "POST", url, payload: payload as object, headers });
  const actionOf = async (characterId: number) =>
    (await database.sql`select action_type from actions where character_id = ${characterId}`)[0]
      ?.action_type ?? null;

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "api_email", { connections: 4 });
  });

  beforeEach(async () => {
    await database.truncateAll();
    clock = at("2026-12-09T15:00:00Z");
    outbox = [];
    refuse = false;
    const [world] = await database.sql`
      insert into worlds (number, seed, current_year, started_at)
      values (1, 42, ${WORLD_YEAR}, '2026-11-30T00:00:00Z') returning id
    `;
    worldId = Number(world!.id);
    await database.sql`
      insert into year_results (world_id, year, resolved_at, summary)
      values (${worldId}, ${WORLD_YEAR - 1}, ${YEAR_STARTED},
        ${JSON.stringify({
          population: { start: 5, births: 1, deaths: 2, end: 4 },
          deathsByCause: { sickness: 2 },
          tally: { food: { produced: 9.5, consumed: 5, shortfall: 0, reserve: 12.5 } },
        })}::jsonb)
    `;
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered, food_reserve)
      values (${worldId}, 'Homeland', 'river_valley', 150, true, 12.5) returning id
    `;
    homelandId = Number(region!.id);
    app = buildApp({
      commit: "test",
      checkDatabase: async () => true,
      rulesetVersion: async () => 1,
      auth: { db: database.db, appUrl: APP_URL, mailer: null, google: null, now: () => clock },
      turn: {
        rules: async () => ({ childhoodYears: 3, missedTurnMultiplier: 2 }),
        yearDeadline: (started) =>
          yearDeadline(started, { appEnv: "production", yearIntervalMinutes: null }),
      },
      world: {
        ruleset: async () => ruleset,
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

  describe("who gets one", () => {
    it("sends one to every player with a lineage, living or waiting, and to nobody else", async () => {
      await player("ash");
      await player("birch", { living: false });
      await player("robot", { bot: true });
      await player("nameless", { lineage: false });
      const off = await player("quiet");
      await database.sql`update users set reminder_opt_in = false where id = ${off.userId}`;
      const gone = await player("gone");
      await database.sql`update users set deleted_at = now() where id = ${gone.userId}`;

      expect(await sendTurnEmails(deps())).toEqual({ skipped: null, sent: 2, failed: 0 });
      expect(outbox.map((email) => email.to).sort()).toEqual([
        "ash@example.com",
        "birch@example.com",
      ]);
      const [rows] = await database.sql`
        select count(*)::int as n, count(*) filter (where status = 'sent')::int as sent from turn_emails
      `;
      expect(rows).toMatchObject({ n: 2, sent: 2 });
    });

    it("never sends a second for the same year, however often or from however many servers it runs", async () => {
      for (const name of ["ash", "birch", "cedar", "dune", "elm"]) await player(name);
      const runs = await Promise.all([
        sendTurnEmails(deps()),
        sendTurnEmails(deps()),
        sendTurnEmails(deps()),
      ]);
      expect(runs.reduce((total, run) => total + run.sent, 0)).toBe(5);
      expect(outbox).toHaveLength(5);
      expect(new Set(outbox.map((email) => email.to)).size).toBe(5);
      expect(await sendTurnEmails(deps())).toEqual({ skipped: null, sent: 0, failed: 0 });
      expect(outbox).toHaveLength(5);
    });

    it("sends again when the next year opens, with a new token", async () => {
      await player("ash");
      await sendTurnEmails(deps());
      await database.sql`
        insert into year_results (world_id, year, resolved_at)
        values (${worldId}, ${WORLD_YEAR}, '2026-12-10T00:00:30Z')
      `;
      await database.sql`update worlds set current_year = ${WORLD_YEAR + 1}`;
      clock = at("2026-12-10T08:00:00Z");
      await sendTurnEmails(deps());
      expect(to("ash")).toHaveLength(2);
      expect(to("ash")[1]!.subject).toBe(`Year ${WORLD_YEAR + 1}: your move in Civilizations`);
      expect(tokenIn(to("ash")[1]!)).not.toBe(tokenIn(to("ash")[0]!));
    });

    it("sends nothing once the year is closing, or when there is no world", async () => {
      await player("ash");
      clock = at("2026-12-10T00:00:00Z");
      expect(await sendTurnEmails(deps())).toMatchObject({ skipped: "year_closing", sent: 0 });
      clock = at("2026-12-09T15:00:00Z");
      await database.sql`update worlds set status = 'ended', ended_at = now()`;
      expect(await sendTurnEmails(deps())).toMatchObject({ skipped: "no_world", sent: 0 });
      expect(outbox).toHaveLength(0);
    });

    it("records a refused email as failed and does not try it again that year", async () => {
      await player("ash");
      refuse = true;
      expect(await sendTurnEmails(deps())).toEqual({ skipped: null, sent: 0, failed: 1 });
      refuse = false;
      expect(await sendTurnEmails(deps())).toEqual({ skipped: null, sent: 0, failed: 0 });
      expect(outbox).toHaveLength(0);
      const [row] = await database.sql`select status, sent_at from turn_emails`;
      expect(row).toMatchObject({ status: "failed", sent_at: null });
    });

    it("keeps only a hash of the token", async () => {
      await player("ash");
      await sendTurnEmails(deps());
      const token = tokenIn(to("ash")[0]!);
      const [row] = await database.sql`select token_hash from turn_emails`;
      expect(row!.token_hash).not.toBe(token);
      expect(row!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  describe("what it says", () => {
    it("gives a living player last year, the world now, and the moves open to them", async () => {
      await player("ash");
      await sendTurnEmails(deps());
      const email = to("ash")[0]!;
      expect(email.subject).toBe(`Year ${WORLD_YEAR}: your move in Civilizations`);
      expect(email.text).toContain(`ash, year ${WORLD_YEAR} of world 1 is open.`);
      expect(email.text).toContain(
        "People: 5 at the start, 1 birth, 2 deaths (2 to sickness), 4 at the end.",
      );
      expect(email.text).toContain("Food: 10 gathered, 5 eaten, 13 in store.");
      expect(email.text).toContain("1 person alive of the");
      expect(email.text).toContain("in the Stone Age.");
      expect(email.text).toContain("You have 4 gold and no skill yet.");
      expect(email.text).toContain("Moves for year 10 close in about 9 hours.");
      // Work, Explore and Rest. Nothing is built in the Stone Age.
      expect(email.text.match(/[?&]a=(\w+)/g)).toEqual(["&a=work", "&a=explore", "&a=rest"]);
      expect(email.headers!["List-Unsubscribe"]).toContain("/api/email/unsubscribe?t=");
    });

    it("tells a player who died last year so, with their place in the line", async () => {
      await player("ash");
      await player("birch", { living: false });
      await sendTurnEmails(deps());
      const email = to("birch")[0]!;
      expect(email.subject).toBe(`Year ${WORLD_YEAR - 1} in Civilizations: what happened`);
      expect(email.text).toContain("Your character died last year, of sickness.");
      expect(email.text).toContain("You are number 1 in the line to be born.");
      expect(email.text).not.toContain("/email/turn");
    });

    it("holds nothing about any other player", async () => {
      const ash = await player("ash");
      await player("birch");
      await database.sql`
        insert into actions (character_id, year, action_type) values (${ash.characterId}, ${WORLD_YEAR}, 'explore')
      `;
      await database.sql`update characters set gold = 777 where id = ${ash.characterId}`;
      await sendTurnEmails(deps());
      const email = to("birch")[0]!;
      // The link's token is random letters and digits, so it is left out of the scan:
      // by chance it can hold any short run of digits.
      const words = email.text.replace(/https?:\/\/\S+/g, "");
      for (const hidden of ["ash", "777", "Explore."]) expect(words, hidden).not.toContain(hidden);
      expect(to("ash")[0]!.text).toContain("You have chosen Explore.");
    });
  });

  describe("making a move from the email", () => {
    let ash: Player;
    let token: string;
    beforeEach(async () => {
      ash = await player("ash");
      await sendTurnEmails(deps());
      token = tokenIn(to("ash")[0]!);
    });

    it("says where the turn stands without choosing anything, with no sign-in", async () => {
      const response = await post("/api/email/turn", { token });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ year: WORLD_YEAR, lineage: "ash", action: null });
      expect(
        response
          .json()
          .choices.map((choice: { action_type: string; enabled: boolean }) => [
            choice.action_type,
            choice.enabled,
          ]),
      ).toEqual([
        ["work", true],
        ["explore", true],
        ["build", false],
        ["rest", true],
      ]);
      expect(await actionOf(ash.characterId)).toBeNull();
    });

    it("saves the move for that player, clears their missed turns, and lets them change it", async () => {
      await database.sql`update characters set missed_turns = 3 where id = ${ash.characterId}`;
      const saved = await post("/api/email/turn", { token, action_type: "explore" });
      expect(saved.statusCode).toBe(200);
      expect(saved.json()).toMatchObject({
        year: WORLD_YEAR,
        lineage: "ash",
        action: { action_type: "explore", label: "Explore" },
        missed_turns: 0,
      });
      expect(await actionOf(ash.characterId)).toBe("explore");
      const [row] =
        await database.sql`select missed_turns from characters where id = ${ash.characterId}`;
      expect(row!.missed_turns).toBe(0);
      await post("/api/email/turn", { token, action_type: "rest" });
      expect(await actionOf(ash.characterId)).toBe("rest");
      // The game shows the same move.
      const turn = await app.inject({ url: "/api/me/turn", headers: { cookie: ash.cookie } });
      expect(turn.json().action).toMatchObject({ action_type: "rest" });
    });

    describe("in a dilemma year", () => {
      const answerOf = async (characterId: number) => {
        const [row] = await database.sql`
          select dilemma_answer from actions where character_id = ${characterId} and year = ${WORLD_YEAR}
        `;
        return (row?.dilemma_answer as string | null | undefined) ?? null;
      };
      const deal = async (key: string) => {
        await seedSituations(database.db);
        await database.sql`
          insert into world_situations (world_id, year, situation_id)
          select ${worldId}, ${WORLD_YEAR}, id from situations where key = ${key}
        `;
      };

      it("the page is told the card and its two answers, and nothing of how anyone answered", async () => {
        await deal("e1-fever-in-the-camp");
        const body = (await post("/api/email/turn", { token })).json();
        expect(body.situation).toMatchObject({
          kind: "dilemma",
          title: "Fever in the camp",
          options: { a: "Keep them at the edge of camp", b: "Take them in and tend them" },
        });
        expect(JSON.stringify(body)).not.toMatch(/split|counts|shares|common/i);
      });

      it("saves the answer with the move, in one request", async () => {
        await deal("e1-fever-in-the-camp");
        const saved = await post("/api/email/turn", {
          token,
          action_type: "work",
          dilemma_answer: "b",
        });
        expect(saved.statusCode).toBe(200);
        expect(saved.json().action).toMatchObject({ action_type: "work", dilemma_answer: "b" });
        expect(await answerOf(ash.characterId)).toBe("b");
        // The game shows the same answer.
        const turn = await app.inject({ url: "/api/me/turn", headers: { cookie: ash.cookie } });
        expect(turn.json().action).toMatchObject({ dilemma_answer: "b" });
      });

      it("keeps an answer already given when a move comes without one", async () => {
        await deal("e1-fever-in-the-camp");
        await app.inject({
          method: "PUT",
          url: "/api/me/action",
          headers: { cookie: ash.cookie },
          payload: { action_type: "work", dilemma_answer: "a" },
        });
        const saved = await post("/api/email/turn", { token, action_type: "rest" });
        expect(saved.statusCode).toBe(200);
        expect(await actionOf(ash.characterId)).toBe("rest");
        expect(await answerOf(ash.characterId)).toBe("a");
        // And a new answer replaces it.
        await post("/api/email/turn", { token, action_type: "rest", dilemma_answer: "b" });
        expect(await answerOf(ash.characterId)).toBe("b");
      });

      it("lets a move go in with no answer: nobody has to answer", async () => {
        await deal("e1-fever-in-the-camp");
        const saved = await post("/api/email/turn", { token, action_type: "explore" });
        expect(saved.statusCode).toBe(200);
        expect(await answerOf(ash.characterId)).toBeNull();
      });

      it("refuses an answer in a year with no dilemma, and anything that is not a or b", async () => {
        await deal("e1-clear-skies");
        const refused = await post("/api/email/turn", {
          token,
          action_type: "work",
          dilemma_answer: "a",
        });
        expect(refused.statusCode).toBe(400);
        expect(refused.json().code).toBe("NO_DILEMMA");
        expect(await actionOf(ash.characterId)).toBeNull();
        const bad = await post("/api/email/turn", {
          token,
          action_type: "work",
          dilemma_answer: "c",
        });
        expect(bad.statusCode).toBe(400);
        expect(await actionOf(ash.characterId)).toBeNull();
      });
    });

    it("puts the year's card in the email itself", async () => {
      await seedSituations(database.db);
      await database.sql`
        insert into world_situations (world_id, year, situation_id)
        select ${worldId}, ${WORLD_YEAR}, id from situations where key = 'e1-clear-skies'
      `;
      await player("birch");
      await sendTurnEmails(deps());
      const email = to("birch")[0]!;
      expect(email.text).toContain("THIS YEAR'S CONDITION");
      expect(email.text).toContain("Clear skies");
      expect(email.text).toContain("Exploring is twice as likely to find something.");
      expect(email.html).toContain("Clear skies");
    });

    it("never makes a move when a link is only opened: a GET changes nothing", async () => {
      const opened = await app.inject({ url: `/api/email/turn?t=${token}&a=work` });
      expect(opened.statusCode).toBe(404);
      expect(await actionOf(ash.characterId)).toBeNull();
    });

    it("refuses a move that is not open: Build in the Stone Age", async () => {
      const response = await post("/api/email/turn", { token, action_type: "build" });
      expect(response.statusCode).toBe(422);
      expect(response.json()).toMatchObject({
        code: "ACTION_UNAVAILABLE",
        message: "Nothing can be built in the Stone Age",
      });
      expect(await actionOf(ash.characterId)).toBeNull();
    });

    it("takes only the moves the email offers: never Learn or Migrate, or anything extra", async () => {
      for (const body of [
        { token, action_type: "learn" },
        { token, action_type: "migrate" },
        { token, action_type: "work", target_skill_id: "farming" },
        { action_type: "work" },
      ]) {
        expect((await post("/api/email/turn", body)).statusCode, JSON.stringify(body)).toBe(400);
      }
      expect(await actionOf(ash.characterId)).toBeNull();
    });

    it("refuses an unknown token, and one from a year that has ended", async () => {
      const unknown = await post("/api/email/turn", { token: "x".repeat(43), action_type: "work" });
      expect(unknown.statusCode).toBe(404);
      await database.sql`update worlds set current_year = ${WORLD_YEAR + 1}`;
      const old = await post("/api/email/turn", { token, action_type: "work" });
      expect(old.statusCode).toBe(409);
      expect(old.json()).toMatchObject({
        code: "YEAR_CLOSED",
        year: WORLD_YEAR,
        current_year: WORLD_YEAR + 1,
      });
      expect(await actionOf(ash.characterId)).toBeNull();
    });

    it("refuses once the year is resolving, as the game does", async () => {
      clock = at("2026-12-10T00:00:00Z");
      const late = await post("/api/email/turn", { token, action_type: "work" });
      expect(late.statusCode).toBe(409);
      expect(late.json().code).toBe("YEAR_RESOLVING");
    });

    it("refuses a player whose character has died since", async () => {
      await database.sql`
        update characters set died_year = ${WORLD_YEAR}, cause_of_death = 'sickness' where id = ${ash.characterId}
      `;
      const response = await post("/api/email/turn", { token, action_type: "work" });
      expect(response.statusCode).toBe(404);
      expect(response.json().code).toBe("NO_LIVING_CHARACTER");
    });

    it("signs nobody in: the token opens nothing else", async () => {
      for (const url of ["/api/me/turn", "/api/me/reminders", "/api/me/review"]) {
        const tried = await app.inject({
          url: `${url}?t=${token}`,
          headers: { authorization: `Bearer ${token}` },
        });
        expect(tried.statusCode, url).toBe(401);
      }
      const saved = await post("/api/email/turn", { token, action_type: "work" });
      expect(saved.headers["set-cookie"]).toBeUndefined();
    });

    it("moves only its own player's character", async () => {
      const birch = await player("birch");
      await post("/api/email/turn", { token, action_type: "explore" });
      expect(await actionOf(ash.characterId)).toBe("explore");
      expect(await actionOf(birch.characterId)).toBeNull();
    });
  });

  describe("turning it off", () => {
    let ash: Player;
    let token: string;
    const optedIn = async () =>
      (await database.sql`select reminder_opt_in from users where id = ${ash.userId}`)[0]!
        .reminder_opt_in;
    beforeEach(async () => {
      ash = await player("ash");
      await sendTurnEmails(deps());
      token = tokenIn(to("ash")[0]!);
    });

    it("stops the emails with the token from any email, and starts them again", async () => {
      const off = await post("/api/email/unsubscribe", { token });
      expect(off.statusCode).toBe(200);
      expect(off.json()).toEqual({ subscribed: false });
      expect(await optedIn()).toBe(false);
      // Next year: nothing is sent.
      await database.sql`update worlds set current_year = ${WORLD_YEAR + 1}`;
      await database.sql`
        insert into year_results (world_id, year, resolved_at) values (${worldId}, ${WORLD_YEAR}, '2026-12-09T14:00:00Z')
      `;
      await sendTurnEmails(deps());
      expect(to("ash")).toHaveLength(1);
      // An old email's link still works for this, long after its year.
      expect((await post("/api/email/resubscribe", { token })).json()).toEqual({
        subscribed: true,
      });
      expect(await optedIn()).toBe(true);
      await sendTurnEmails(deps());
      expect(to("ash")).toHaveLength(2);
    });

    it("works from a mail app's own unsubscribe button: a form post with the token in the address", async () => {
      const response = await app.inject({
        method: "POST",
        url: `/api/email/unsubscribe?t=${token}`,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        payload: "List-Unsubscribe=One-Click",
      });
      expect(response.statusCode).toBe(200);
      expect(await optedIn()).toBe(false);
    });

    it("does nothing for an unknown token, or when a link is only opened", async () => {
      expect((await post("/api/email/unsubscribe", { token: "y".repeat(43) })).statusCode).toBe(
        404,
      );
      expect((await post("/api/email/unsubscribe", {})).statusCode).toBe(404);
      expect((await app.inject({ url: `/api/email/unsubscribe?t=${token}` })).statusCode).toBe(404);
      expect(await optedIn()).toBe(true);
    });

    it("lets a signed-in player see and change the setting, and nobody else", async () => {
      const get = () => app.inject({ url: "/api/me/reminders", headers: { cookie: ash.cookie } });
      const put = (payload: unknown, cookie = ash.cookie) =>
        app.inject({
          method: "PUT",
          url: "/api/me/reminders",
          headers: { cookie },
          payload: payload as object,
        });
      expect((await get()).json()).toEqual({ enabled: true });
      expect((await put({ enabled: false })).json()).toEqual({ enabled: false });
      expect((await get()).json()).toEqual({ enabled: false });
      expect(await optedIn()).toBe(false);
      expect((await put({ enabled: "no" })).statusCode).toBe(400);
      expect((await app.inject({ url: "/api/me/reminders" })).statusCode).toBe(401);
      expect((await put({ enabled: true }, "")).statusCode).toBe(401);
    });
  });

  describe("when it is sent", () => {
    it("sends at once, again when a year resolves, and on a timer, and stops when told", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      try {
        let runs = 0;
        let announce: () => void = () => {};
        let stopped = false;
        let hold = false;
        let release: (() => void) | null = null;
        const counting: TurnEmailDeps = {
          ...deps(),
          // Counted where every run begins. A run can be held there by the test.
          ruleset: async () => {
            runs++;
            if (hold) await new Promise<void>((resolve) => (release = resolve));
            return ruleset;
          },
        };
        // A generous wait: on a busy machine a run can take longer than the default second.
        const ran = (times: number) =>
          vi.waitFor(() => expect(runs).toBe(times), { timeout: 15_000 });
        const stop = scheduleTurnEmails(counting, {
          everyMs: 60_000,
          onYearResolved: async (listener) => {
            announce = listener;
            return () => {
              stopped = true;
            };
          },
        });
        await ran(1);
        announce();
        await ran(2);
        vi.advanceTimersByTime(60_000);
        await ran(3);
        // Asked while a run is under way, it runs once more afterwards, so nothing is
        // missed. The fourth run is held open here so that both asks land during it.
        hold = true;
        announce();
        await ran(4);
        await vi.waitFor(() => expect(release).not.toBeNull(), { timeout: 15_000 });
        hold = false;
        announce();
        announce();
        release!();
        await ran(5);
        await stop();
        expect(stopped).toBe(true);
        vi.advanceTimersByTime(600_000);
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(runs).toBe(5);
      } finally {
        vi.useRealTimers();
      }
    });

    it("carries on after a failure, and reports it", async () => {
      const reported: unknown[] = [];
      let calls = 0;
      let announce: () => void = () => {};
      const stop = scheduleTurnEmails(
        {
          ...deps(),
          ruleset: async () => {
            calls++;
            if (calls === 1) throw new Error("database is down");
            return ruleset;
          },
        },
        {
          everyMs: 3_600_000,
          onYearResolved: async (listener) => {
            announce = listener;
            return () => {};
          },
          reportError: (error) => reported.push(error),
        },
      );
      await player("ash");
      await vi.waitFor(() => expect(reported).toHaveLength(1), { timeout: 15_000 });
      announce();
      await vi.waitFor(() => expect(to("ash")).toHaveLength(1), { timeout: 15_000 });
      await stop();
    });
  });
});
