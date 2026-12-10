import { publishRuleset } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS, killCharacters, livingCharacters, registerStep } from "@civ/rules";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildRegistry } from "./registry";
import { resolveYear } from "./resolve-year";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;

/**
 * The whole daily tick, through the database, played twice from scratch. The
 * second world must match the first in every row the tick writes.
 */
describe.skipIf(!isLocalDatabase(databaseUrl))("replaying a world", () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "worker_replay");
  });

  afterAll(async () => {
    await database.destroy();
  });

  /** The deployed registry, plus a stand-in for the mortality rules still to come. */
  function registry() {
    const steps = buildRegistry();
    registerStep(steps, "attrition", {
      name: "sickness",
      run: (state, { rng }) =>
        killCharacters(
          state,
          livingCharacters(state)
            // A missed turn doubles the risk, as the design says.
            .filter((character) => rng.chance(Math.min(0.9, 0.06 * 2 ** character.missedTurns)))
            .map((character) => character.id),
          "sickness",
        ),
    });
    return steps;
  }

  /** Builds a world of 30 queued lineages and plays `years` years. Half the players never act. */
  async function play(seed: number, years: number) {
    await database.truncateAll();
    await publishRuleset(database.db, RULESET_DEFAULTS, { notes: "test" });
    const [world] = await database.sql`
      insert into worlds (number, seed, current_year, started_at)
      values (1, ${seed}, 1, '2026-01-01T00:00:00Z') returning id
    `;
    const worldId = Number(world!.id);
    await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered)
      values (${worldId}, 'Homeland', 'river_valley', 150, true)
    `;
    await database.sql`
      with new_users as (
        insert into users (email)
        select 'player' || n || '@example.com' from generate_series(1, 30) as n returning id
      ), new_lineages as (
        insert into lineages (user_id, name) select id, 'Line ' || id from new_users returning id
      )
      insert into queue_entries (lineage_id, world_id, joined_at)
      select id, ${worldId}, '2026-01-01T00:00:00Z'::timestamptz + id * interval '1 second'
      from new_lineages
    `;

    const steps = registry();
    for (let year = 1; year <= years; year++) {
      // Players with an even lineage id submit every year. The rest never do.
      await database.sql`
        insert into actions (character_id, year, action_type)
        select id, ${year}, case when lineage_id % 4 = 0 then 'explore' else 'work' end
        from characters where died_year is null and lineage_id % 2 = 0
      `;
      await database.sql`
        update characters set missed_turns = 0 where died_year is null and lineage_id % 2 = 0
      `;
      const now = new Date(Date.UTC(2026, 0, 1 + year));
      const result = await resolveYear(
        { db: database.db, registry: steps, now: () => now },
        worldId,
        year,
      );
      expect(result.status, `year ${year}`).toBe("resolved");
    }

    return {
      characters: await database.sql`
        select lineage_id, born_year, died_year, cause_of_death, gold, missed_turns, learn_from_year
        from characters order by lineage_id, born_year
      `,
      queue: await database.sql`
        select lineage_id, joined_at, projected_birth_year from queue_entries order by joined_at, id
      `,
      lineages: await database.sql`select id, lives from lineages order by id`,
      years: await database.sql`select year, summary, resolved_at from year_results order by year`,
      world: await database.sql`select current_year, era from worlds`,
      ticks: await database.sql`select year, status from tick_runs order by year`,
    };
  }

  it("gives identical worlds from the same seed, and a different one from another", async () => {
    const first = await play(424242, 40);
    const second = await play(424242, 40);
    expect(second).toEqual(first);

    // Something actually happened: people were born, died, and came back.
    expect(first.world).toEqual([{ current_year: 41, era: 1 }]);
    expect(first.ticks.every((tick) => tick.status === "finished")).toBe(true);
    const deaths = first.characters.filter((row) => row.died_year !== null).length;
    expect(deaths).toBeGreaterThan(10);
    expect(first.lineages.some((row) => row.lives > 1)).toBe(true);
    // Those who never act carry more missed turns, and die more often.
    const died = (parity: number) =>
      first.characters.filter(
        (row) => row.died_year !== null && Number(row.lineage_id) % 2 === parity,
      ).length;
    expect(died(1)).toBeGreaterThan(died(0));

    const other = await play(7, 40);
    expect(other.characters).not.toEqual(first.characters);
  }, 120_000);
});
