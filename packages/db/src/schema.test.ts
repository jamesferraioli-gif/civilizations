import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Database, type Sql, createDb } from "./client";
import { applyMigrations, resetDatabase, rollbackLatest } from "./migrations";
import { seedFirstWorld } from "./seed-data";

// These tests rebuild the database from nothing, so they only ever run against a
// local one: CI's Postgres service or the Docker Compose database.
const databaseUrl = process.env.DATABASE_URL;
const isLocal = !!databaseUrl && ["localhost", "127.0.0.1"].includes(new URL(databaseUrl).hostname);

/** Every table in the database, with exactly the columns the migrations create. */
const EXPECTED_COLUMNS: Record<string, string[]> = {
  actions: [
    "action_type",
    "character_id",
    "dilemma_answer",
    "id",
    "learn_mode",
    "submitted_at",
    "target_project_id",
    "target_region_id",
    "target_skill_id",
    "updated_at",
    "year",
  ],
  attrition_events: [
    "expected_toll",
    "factors",
    "final_toll",
    "id",
    "luck",
    "triggers",
    "world_id",
    "year",
  ],
  chronicle_entries: [
    "created_at",
    "data",
    "event_ref",
    "id",
    "kind",
    "lineage_ids",
    "text",
    "world_id",
    "year",
  ],
  cataclysms: ["effect_years", "id", "region_ids", "tier", "toll_pct", "type", "world_id", "year"],
  character_goals: ["character_id", "completed_year", "goal_id", "id", "progress"],
  characters: [
    "born_year",
    "briefing_seen",
    "cause_of_death",
    "created_at",
    "default_action",
    "died_year",
    "gold",
    "id",
    "last_action_year",
    "learn_from_year",
    "lineage_id",
    "missed_turns",
    "region_id",
    "skill_id",
    "skill_level",
    "skill_since_year",
    "status",
    "world_id",
  ],
  eras: [
    "band_narrowing",
    "core_skill_ids",
    "floor_population",
    "floor_share",
    "gateway_share",
    "gateway_skill_id",
    "knowledge_target",
    "min_years",
    "name",
    "new_skill_ids",
    "number",
    "transition_risk",
    "transition_size_max",
    "transition_size_min",
  ],
  goals: ["condition", "description", "era", "id", "retired", "reward"],
  follows: ["created_at", "id", "lineage_id", "user_id"],
  gold_entries: ["amount", "character_id", "created_at", "id", "reason", "year"],
  lineage_reports: ["created_at", "id", "lineage_id", "reason", "reporter_user_id", "status"],
  lineage_titles: ["created_at", "earned_year", "id", "lineage_id", "title"],
  lineages: [
    "created_at",
    "die_offs_survived",
    "discoveries",
    "eras_witnessed",
    "goals_completed",
    "id",
    "is_bot",
    "lives",
    "longest_life",
    "name",
    "projects_contributed",
    "retired_at",
    "titles",
    "user_id",
  ],
  magic_link_tokens: [
    "code_attempts",
    "code_hash",
    "created_at",
    "email",
    "expires_at",
    "id",
    "requested_ip",
    "token_hash",
    "used_at",
  ],
  predictions: [
    "answer",
    "correct",
    "created_at",
    "id",
    "kind",
    "queue_entry_id",
    "resolved",
    "world_id",
    "year",
  ],
  queue_entries: ["foresight", "id", "joined_at", "lineage_id", "projected_birth_year", "world_id"],
  region_links: ["region_a_id", "region_b_id"],
  regions: [
    "capacity",
    "discovered",
    "discovered_year",
    "food_reserve",
    "id",
    "map_x",
    "map_y",
    "name",
    "terrain",
    "world_id",
  ],
  ruleset_versions: ["activated_at", "active", "config", "created_at", "id", "notes", "version"],
  sessions: ["created_at", "expires_at", "id", "token_hash", "user_id"],
  situations: [
    "answer_a",
    "answer_b",
    "body",
    "effect",
    "era",
    "id",
    "key",
    "kind",
    "retired",
    "title",
  ],
  skills: [
    "cost",
    "era",
    "id",
    "is_gateway",
    "is_starting",
    "name",
    "output",
    "resilience",
    "risk_tags",
    "role",
    "safe_band_max",
    "safe_band_min",
    "upgrade_costs",
  ],
  tick_runs: ["error", "finished_at", "id", "started_at", "status", "steps", "world_id", "year"],
  turn_emails: [
    "created_at",
    "id",
    "sent_at",
    "status",
    "token_hash",
    "user_id",
    "world_id",
    "year",
  ],
  users: [
    "age_confirmed_at",
    "created_at",
    "deleted_at",
    "email",
    "google_id",
    "id",
    "reminder_opt_in",
  ],
  windfalls: ["ends_year", "id", "type", "world_id", "year"],
  monuments: [
    "created_at",
    "event_ref",
    "id",
    "lineage_ids",
    "region_id",
    "toll_pct",
    "world_id",
    "year",
  ],
  project_contributions: ["gold", "id", "labour", "lineage_id", "project_id", "year"],
  projects: [
    "completed_year",
    "created_at",
    "era_available",
    "id",
    "labour_required",
    "planet_id",
    "progress",
    "region_id",
    "state",
    "strength",
    "type",
    "world_id",
  ],
  world_archives: [
    "cause",
    "created_at",
    "furthest_era",
    "id",
    "planets_alive",
    "planets_settled",
    "thousand_year",
    "world_id",
    "years_lasted",
  ],
  world_modifiers: ["ends_year", "id", "source", "type", "values", "world_id", "year"],
  world_situations: ["created_at", "dilemma_split", "id", "situation_id", "world_id", "year"],
  worlds: [
    "accumulated_industry",
    "current_year",
    "ended_at",
    "era",
    "era_started_year",
    "final_record",
    "floor_status",
    "highest_era_reached",
    "id",
    "knowledge",
    "last_cataclysm_year",
    "number",
    "output_multiplier",
    "output_penalty_until_year",
    "politics",
    "regression_count",
    "seed",
    "sized_for",
    "stability",
    "started_at",
    "status",
    "transition_era",
    "transition_start_year",
    "transition_sync_score",
    "warned_events",
    "years_below_floor",
  ],
  year_results: ["id", "resolved_at", "summary", "world_id", "year"],
};

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
const NOT_NULL_VIOLATION = "23502";
const CHECK_VIOLATION = "23514";

/** Resolves to the Postgres error code a query fails with, or "no error". */
async function errorCode(query: PromiseLike<unknown>): Promise<string> {
  try {
    await query;
    return "no error";
  } catch (error) {
    return (error as { code?: string }).code ?? "unknown error";
  }
}

describe.skipIf(!isLocal)("core schema", () => {
  let sql: Sql;
  let db: Database;
  let close: () => Promise<void>;

  // Rows shared by the constraint tests, created once the first world is seeded.
  let worldId: number;
  let homelandId: number;
  let otherWorldRegionId: number;
  let ashLineageId: number;
  let characterId: number;

  const publicColumns = async () => {
    const rows = await sql<{ table_name: string; column_name: string }[]>`
      select table_name, column_name from information_schema.columns
      where table_schema = 'public' order by table_name, column_name
    `;
    const tables: Record<string, string[]> = {};
    for (const row of rows) (tables[row.table_name] ??= []).push(row.column_name);
    return tables;
  };

  const newUser = async (email: string) => {
    const [row] = await sql`insert into users (email) values (${email}) returning id`;
    return row!.id as number;
  };

  const newLineage = async (userId: number, name: string) => {
    const [row] = await sql`
      insert into lineages (user_id, name) values (${userId}, ${name}) returning id
    `;
    return row!.id as number;
  };

  beforeAll(async () => {
    ({ sql, db, close } = createDb(databaseUrl!, { max: 1 }));
    await resetDatabase(sql);
  });

  afterAll(async () => {
    await close();
  });

  it("creates exactly the documented tables, with exactly the documented columns", async () => {
    expect(await publicColumns()).toEqual(EXPECTED_COLUMNS);
  });

  it("seeds one active world in year 1 of era 1 with a discovered homeland", async () => {
    expect(await seedFirstWorld(db)).toEqual({
      rulesetVersionCreated: true,
      rulesetUpgradedTo: null,
      worldCreated: true,
      homelandCreated: true,
    });

    const worlds = await sql`select id, number, status, current_year, era from worlds`;
    expect(worlds).toHaveLength(1);
    expect(worlds[0]).toMatchObject({ number: 1, status: "active", current_year: 1, era: 1 });

    const regions = await sql`select id, world_id, name, discovered from regions`;
    expect(regions).toHaveLength(1);
    expect(regions[0]).toMatchObject({ name: "Homeland", discovered: true });

    const rulesets = await sql`select version, active from ruleset_versions`;
    expect(rulesets).toEqual([{ version: 1, active: true }]);

    worldId = Number(worlds[0]!.id);
    homelandId = Number(regions[0]!.id);
  });

  it("creates no duplicates when the seed runs again", async () => {
    expect(await seedFirstWorld(db)).toEqual({
      rulesetVersionCreated: false,
      rulesetUpgradedTo: null,
      worldCreated: false,
      homelandCreated: false,
    });
    const [counts] = await sql`
      select (select count(*)::int from worlds) as worlds,
             (select count(*)::int from regions) as regions,
             (select count(*)::int from ruleset_versions) as rulesets
    `;
    expect(counts).toEqual({ worlds: 1, regions: 1, rulesets: 1 });
  });

  it("rejects a lineage name that differs only by case, and a second lineage for one user", async () => {
    const ash = await newUser("ash@example.com");
    const other = await newUser("other@example.com");
    ashLineageId = await newLineage(ash, "Ash");

    expect(await errorCode(newLineage(other, "ASH"))).toBe(UNIQUE_VIOLATION);
    expect(await errorCode(newLineage(ash, "Birch"))).toBe(UNIQUE_VIOLATION);
    expect(await errorCode(newLineage(other, "   "))).toBe(CHECK_VIOLATION);
  });

  it("gives a new character no gold, no missed turns, Work as its default and a living status", async () => {
    const [character] = await sql`
      insert into characters (lineage_id, world_id, region_id, born_year)
      values (${ashLineageId}, ${worldId}, ${homelandId}, 1)
      returning id, gold, missed_turns, default_action, status
    `;
    expect(character).toMatchObject({
      gold: 0,
      missed_turns: 0,
      default_action: "work",
      status: "living",
    });
    characterId = Number(character!.id);
  });

  it("keeps gold on characters only, and never below zero", async () => {
    const goldColumns = await sql`
      select table_name from information_schema.columns
      where table_schema = 'public' and column_name ilike '%gold%'
    `;
    // A balance is kept on characters only. project_contributions.gold is what
    // was given away: gold already spent, never anyone's to hold.
    expect(goldColumns.map((row) => row.table_name).sort()).toEqual([
      "characters",
      "project_contributions",
    ]);
    expect(await errorCode(sql`update characters set gold = -1 where id = ${characterId}`)).toBe(
      CHECK_VIOLATION,
    );
  });

  it("requires a region, and one that belongs to the character's own world", async () => {
    const [otherWorld] = await sql`
      insert into worlds (number, status, seed, ended_at)
      values (2, 'ended', 42, now()) returning id
    `;
    const [otherRegion] = await sql`
      insert into regions (world_id, name, terrain, capacity)
      values (${otherWorld!.id}, 'Elsewhere', 'steppe', 10) returning id
    `;
    otherWorldRegionId = Number(otherRegion!.id);
    const pine = await newLineage(await newUser("pine@example.com"), "Pine");

    expect(
      await errorCode(
        sql`insert into characters (lineage_id, world_id, region_id, born_year)
            values (${pine}, ${worldId}, null, 1)`,
      ),
    ).toBe(NOT_NULL_VIOLATION);
    expect(
      await errorCode(
        sql`insert into characters (lineage_id, world_id, region_id, born_year)
            values (${pine}, ${worldId}, ${otherWorldRegionId}, 1)`,
      ),
    ).toBe(FOREIGN_KEY_VIOLATION);
  });

  it("allows one action per character per year, and lets the player change it", async () => {
    await sql`
      insert into actions (character_id, year, action_type) values (${characterId}, 1, 'work')
    `;
    expect(
      await errorCode(
        sql`insert into actions (character_id, year, action_type)
            values (${characterId}, 1, 'rest')`,
      ),
    ).toBe(UNIQUE_VIOLATION);

    await sql`
      update actions set action_type = 'rest', dilemma_answer = 'a'
      where character_id = ${characterId} and year = 1
    `;
    const rows = await sql`select action_type, dilemma_answer from actions`;
    expect(rows).toEqual([{ action_type: "rest", dilemma_answer: "a" }]);

    expect(
      await errorCode(
        sql`insert into actions (character_id, year, action_type)
            values (${characterId}, 2, 'dance')`,
      ),
    ).toBe(CHECK_VIOLATION);
  });

  it("allows one living character per lineage", async () => {
    expect(
      await errorCode(
        sql`insert into characters (lineage_id, world_id, region_id, born_year)
            values (${ashLineageId}, ${worldId}, ${homelandId}, 2)`,
      ),
    ).toBe(UNIQUE_VIOLATION);
  });

  it("records a death on the row, and starts the next life with no gold", async () => {
    await sql`update characters set gold = 7 where id = ${characterId}`;

    expect(
      await errorCode(sql`update characters set died_year = 5 where id = ${characterId}`),
    ).toBe(CHECK_VIOLATION);
    expect(
      await errorCode(
        sql`update characters set died_year = 0, cause_of_death = 'famine'
            where id = ${characterId}`,
      ),
    ).toBe(CHECK_VIOLATION);

    const [dead] = await sql`
      update characters set died_year = 5, cause_of_death = 'famine'
      where id = ${characterId} returning status, gold
    `;
    expect(dead).toEqual({ status: "dead", gold: 7 });

    const [reborn] = await sql`
      insert into characters (lineage_id, world_id, region_id, born_year)
      values (${ashLineageId}, ${worldId}, ${homelandId}, 9)
      returning status, gold
    `;
    expect(reborn).toEqual({ status: "living", gold: 0 });

    const [history] = await sql`
      select count(*)::int as lives from characters where lineage_id = ${ashLineageId}
    `;
    expect(history).toEqual({ lives: 2 });
  });

  it("allows only one active ruleset version", async () => {
    expect(
      await errorCode(sql`insert into ruleset_versions (version, active) values (2, true)`),
    ).toBe(UNIQUE_VIOLATION);
    expect(
      await errorCode(sql`insert into ruleset_versions (version, active) values (2, false)`),
    ).toBe("no error");
  });

  it("allows only one active world, and an ended world must have an end time", async () => {
    expect(await errorCode(sql`insert into worlds (number, seed) values (3, 7)`)).toBe(
      UNIQUE_VIOLATION,
    );
    expect(
      await errorCode(sql`insert into worlds (number, status, seed) values (3, 'ended', 7)`),
    ).toBe(CHECK_VIOLATION);
  });

  it("treats emails as case-insensitive and allows a blank one only on a deleted account", async () => {
    expect(await errorCode(newUser("ASH@example.com"))).toBe(UNIQUE_VIOLATION);
    expect(await errorCode(sql`insert into users (email) values (null)`)).toBe(CHECK_VIOLATION);
    expect(await errorCode(sql`insert into users (email, deleted_at) values (null, now())`)).toBe(
      "no error",
    );
  });

  it("queues a lineage once per world and stores one result per world per year", async () => {
    await sql`insert into queue_entries (lineage_id, world_id) values (${ashLineageId}, ${worldId})`;
    expect(
      await errorCode(
        sql`insert into queue_entries (lineage_id, world_id)
            values (${ashLineageId}, ${worldId})`,
      ),
    ).toBe(UNIQUE_VIOLATION);

    await sql`insert into year_results (world_id, year) values (${worldId}, 1)`;
    expect(
      await errorCode(sql`insert into year_results (world_id, year) values (${worldId}, 1)`),
    ).toBe(UNIQUE_VIOLATION);
  });

  it("rolls every migration back to an empty database and applies them again", async () => {
    expect(await rollbackLatest(sql)).toBe("0022_foresight-share");
    expect(await rollbackLatest(sql)).toBe("0021_social");
    expect(await rollbackLatest(sql)).toBe("0020_chronicle");
    expect(await rollbackLatest(sql)).toBe("0019_regions-map");
    expect(Object.keys(await publicColumns())).not.toContain("region_links");
    expect(await rollbackLatest(sql)).toBe("0018_projects");
    expect(await rollbackLatest(sql)).toBe("0017_situations");
    expect(Object.keys(await publicColumns())).not.toContain("situations");
    expect(await rollbackLatest(sql)).toBe("0016_age-confirmed");
    expect((await publicColumns()).users).toContain("adult_confirmed_at");
    expect(await rollbackLatest(sql)).toBe("0015_accounts");
    expect((await publicColumns()).users).not.toContain("adult_confirmed_at");
    expect(await rollbackLatest(sql)).toBe("0014_turn-emails");
    expect(Object.keys(await publicColumns())).not.toContain("turn_emails");
    expect(await rollbackLatest(sql)).toBe("0013_eras");
    expect(Object.keys(await publicColumns())).not.toContain("eras");
    expect((await publicColumns()).worlds).not.toContain("years_below_floor");
    expect((await publicColumns()).characters).not.toContain("skill_since_year");
    expect(await rollbackLatest(sql)).toBe("0012_world-size");
    expect((await publicColumns()).worlds).not.toContain("sized_for");
    expect(await rollbackLatest(sql)).toBe("0011_bots");
    expect((await publicColumns()).lineages).not.toContain("is_bot");
    expect(await rollbackLatest(sql)).toBe("0010_politics");
    expect((await publicColumns()).worlds).not.toContain("politics");
    expect(await rollbackLatest(sql)).toBe("0009_gold-and-skills");
    expect(Object.keys(await publicColumns())).not.toContain("gold_entries");
    expect((await publicColumns()).characters).not.toContain("skill_id");
    expect(await rollbackLatest(sql)).toBe("0008_attrition-events");
    expect(Object.keys(await publicColumns())).not.toContain("attrition_events");
    expect(await rollbackLatest(sql)).toBe("0007_sign-in-code");
    expect((await publicColumns()).magic_link_tokens).not.toContain("code_hash");
    expect(await rollbackLatest(sql)).toBe("0006_neglect-and-cataclysms");
    expect(Object.keys(await publicColumns())).not.toContain("cataclysms");
    expect(await rollbackLatest(sql)).toBe("0005_tally-cataclysm-extinction");
    expect(await rollbackLatest(sql)).toBe("0004_births-and-home");
    expect(await rollbackLatest(sql)).toBe("0003_daily-resolution");
    expect(await rollbackLatest(sql)).toBe("0002_action-submission");
    expect(Object.keys(await publicColumns())).not.toContain("tick_runs");
    expect(await rollbackLatest(sql)).toBe("0001_sign-in-sessions");
    expect(Object.keys(await publicColumns())).not.toContain("sessions");
    expect(await rollbackLatest(sql)).toBe("0000_core-schema");
    expect(await publicColumns()).toEqual({});

    await applyMigrations(sql);
    expect(await publicColumns()).toEqual(EXPECTED_COLUMNS);
  });
});
