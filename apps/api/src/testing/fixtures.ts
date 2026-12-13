import { AUTH } from "@civ/config";
import {
  createSession,
  findOrCreateUser,
  getActiveRuleset,
  inTransaction,
  loadYearState,
  lockWorldForYear,
  saveYear,
} from "@civ/db";
import type { TestDatabase } from "@civ/db/testing";
import {
  type YearState,
  type YearStepHandler,
  adoption,
  createStepRegistry,
  registerStep,
  runYearSteps,
  tally,
} from "@civ/rules";

/**
 * A fixture builder for tests that need a world, lineages and characters in a
 * chosen era, at a chosen age, with chosen gold and skill. Test support only.
 *
 * Ages are set by game year, never by the clock: a character aged 2 was born
 * two years before the world's current year.
 */

export interface FixturePlayer {
  userId: number;
  lineageId: number;
  /** 0 when the player has no character. */
  characterId: number;
  /** The session cookie header for requests as this player. */
  cookie: string;
}

export interface FixtureLife {
  /** Years lived so far. The childhood lock follows from it. Default: long grown. */
  age?: number;
  gold?: number;
  skill?: string;
  /** 1 to 3. Default 1 when a skill is given. */
  level?: number;
  /** `queued`: named, waiting to be born. `dead`: last life over, back in the queue. */
  state?: "living" | "dead" | "queued";
  goals?: { id: string; progress?: number; completedYear?: number }[];
}

export function createFixtures(database: TestDatabase, options: { now: () => Date }) {
  let worldId = 0;
  let homelandId = 0;
  let worldYear = 1;

  /** One active world with a homeland, in the era and year asked for. */
  async function world(input: { era?: number; year?: number; reserve?: number } = {}) {
    worldYear = input.year ?? 20;
    const [row] = await database.sql`
      insert into worlds (number, seed, current_year, era, started_at)
      values (1, 42, ${worldYear}, ${input.era ?? 1}, '2026-11-30T00:00:00Z') returning id
    `;
    worldId = Number(row!.id);
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered, food_reserve)
      values (${worldId}, 'Homeland', 'river_valley', 1000, true, ${input.reserve ?? 500})
      returning id
    `;
    homelandId = Number(region!.id);
    return { worldId, homelandId, year: worldYear };
  }

  /** A signed-in user with a named lineage and, by default, a living character. */
  async function player(name: string, life: FixtureLife | null = {}): Promise<FixturePlayer> {
    const found = await findOrCreateUser(database.db, {
      email: `${name.toLowerCase()}@example.com`,
    });
    if (found.status !== "ok") throw new Error("could not create user");
    const token = await createSession(database.db, {
      userId: found.user.id,
      now: options.now(),
      ttlDays: 30,
    });
    const [lineage] = await database.sql`
      insert into lineages (user_id, name, created_at)
      values (${found.user.id}, ${name}, '2026-11-01T00:00:00Z') returning id
    `;
    const lineageId = Number(lineage!.id);
    const base = { userId: found.user.id, lineageId, cookie: `${AUTH.sessionCookie}=${token}` };
    if (life === null) return { ...base, characterId: 0 };

    const state = life.state ?? "living";
    if (state === "queued") {
      await database.sql`
        insert into queue_entries (lineage_id, world_id) values (${lineageId}, ${worldId})
      `;
      return { ...base, characterId: 0 };
    }

    const bornYear = Math.max(worldYear - (life.age ?? worldYear - 1), 1);
    const died = state === "dead" ? worldYear - 1 : null;
    const gold = died ? 0 : (life.gold ?? 0);
    const [row] = await database.sql`
      insert into characters
        (lineage_id, world_id, region_id, born_year, learn_from_year, gold, skill_id, skill_level,
         died_year, cause_of_death)
      values (${lineageId}, ${worldId}, ${homelandId}, ${bornYear}, ${bornYear + 3}, ${gold},
              ${died ? null : (life.skill ?? null)}, ${died || !life.skill ? 0 : (life.level ?? 1)},
              ${died}, ${died ? "sickness" : null})
      returning id
    `;
    const characterId = Number(row!.id);
    await database.sql`update lineages set lives = 1 where id = ${lineageId}`;
    // The ledger always explains the balance.
    if (gold > 0) {
      await database.sql`
        insert into gold_entries (character_id, year, amount, reason)
        values (${characterId}, ${bornYear}, ${gold}, 'daily')
      `;
    }
    if (died) {
      await database.sql`
        insert into queue_entries (lineage_id, world_id) values (${lineageId}, ${worldId})
      `;
    }
    for (const goal of life.goals ?? []) {
      await database.sql`
        insert into character_goals (character_id, goal_id, progress, completed_year)
        values (${characterId}, ${goal.id}, ${goal.progress ?? 0}, ${goal.completedYear ?? null})
      `;
    }
    return { ...base, characterId };
  }

  /** `count` more living characters who all work, so a year has enough food. */
  async function workers(count: number) {
    await database.sql`
      with new_users as (
        insert into users (email)
        select 'worker' || n || '@example.com' from generate_series(1, ${count}) as n returning id
      ), new_lineages as (
        insert into lineages (user_id, name) select id, 'Worker ' || id from new_users returning id
      )
      insert into characters (lineage_id, world_id, region_id, born_year)
      select id, ${worldId}, ${homelandId}, 1 from new_lineages
    `;
  }

  /**
   * Resolves the world's current year with the rules every year has: the tally,
   * adoption, Learn taking effect, goals and gold. `extra` adds steps, for forcing a death.
   */
  async function resolveYear(
    extra: { step: "attrition" | "eraCheck"; handler: YearStepHandler }[] = [],
  ): Promise<YearState> {
    const ruleset = await getActiveRuleset(database.db);
    const registry = createStepRegistry();
    registerStep(registry, "tally", tally);
    registerStep(registry, "tally", adoption);
    for (const { step, handler } of extra) registerStep(registry, step, handler);
    const after = await inTransaction(database.db, async (tx) => {
      const standing = await lockWorldForYear(tx, worldId, worldYear);
      if (standing.status !== "open") throw new Error(`year ${worldYear} is ${standing.status}`);
      const before = await loadYearState(tx, standing.world);
      const state = runYearSteps(before, registry, ruleset.ruleset);
      await saveYear(tx, {
        before,
        after: state,
        ruleset,
        defaultAction: "work",
        now: options.now(),
      });
      return state;
    });
    worldYear++;
    return after;
  }

  const character = async (id: number) =>
    (await database.sql`select * from characters where id = ${id}`)[0]!;
  const ledger = async (id: number) =>
    (
      await database.sql`
        select year, reason, amount from gold_entries where character_id = ${id} order by id
      `
    ).map((entry) => ({ year: entry.year, reason: entry.reason, amount: entry.amount }));

  return {
    world,
    player,
    workers,
    resolveYear,
    character,
    ledger,
    get worldId() {
      return worldId;
    },
    get year() {
      return worldYear;
    },
  };
}
