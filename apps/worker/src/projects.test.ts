import { clearRulesetCache, loadProjects, publishRuleset } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS, type Ruleset } from "@civ/rules";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildRegistry } from "./registry";
import { type ResolveYearDeps, resolveYear } from "./resolve-year";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const YEAR = 10;
const AGRICULTURAL = 2;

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

describe.skipIf(!isLocalDatabase(databaseUrl))("shared projects, through the worker", () => {
  let database: TestDatabase;
  let worldId: number;
  let homelandId: number;
  const clock = new Date("2026-12-10T00:00:00Z");

  const deps = (): ResolveYearDeps => ({
    db: database.db,
    registry: buildRegistry(),
    now: () => clock,
  });

  async function setup(era: number, ruleset: Ruleset = CALM) {
    await database.truncateAll();
    clearRulesetCache();
    await publishRuleset(database.db, ruleset, { notes: "test" });
    const [row] = await database.sql`
      insert into worlds (number, seed, current_year, era, era_started_year, knowledge, stability)
      values (1, 42, ${YEAR}, ${era}, 1, 3, 60) returning id
    `;
    worldId = Number(row!.id);
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered, food_reserve)
      values (${worldId}, 'Homeland', 'river_valley', 150, true, 10000) returning id
    `;
    homelandId = Number(region!.id);
  }

  /** `count` living characters who submitted `action` for `year`. */
  async function people(count: number, action: string, year = YEAR, target: number | null = null) {
    const tag = `${action}-${Math.random().toString(36).slice(2, 8)}`;
    const rows = await database.sql`
      with new_users as (
        insert into users (email)
        select ${tag} || n || '@example.com' from generate_series(1, ${count}) as n returning id
      ), new_lineages as (
        insert into lineages (user_id, name) select id, 'Line ' || id from new_users returning id
      )
      insert into characters (lineage_id, world_id, region_id, born_year)
      select id, ${worldId}, ${homelandId}, 1 from new_lineages
      returning id, lineage_id
    `;
    const ids = rows.map((row) => Number(row.id));
    await database.sql`
      insert into actions (character_id, year, action_type, target_project_id)
      select id, ${year}, ${action}, ${target} from unnest(${ids}::bigint[]) as id
    `;
    return rows.map((row) => ({ id: Number(row.id), lineageId: Number(row.lineage_id) }));
  }
  const act = async (ids: number[], action: string, year: number) =>
    database.sql`
      insert into actions (character_id, year, action_type)
      select id, ${year}, ${action} from unnest(${ids}::bigint[]) as id
    `;
  const projectRows = () =>
    database.sql`select * from projects where world_id = ${worldId} order by id`;
  const granary = async (values: { required?: number; progress?: number } = {}) => {
    const [row] = await database.sql`
      insert into projects (world_id, region_id, type, era_available, labour_required, progress)
      values (${worldId}, ${homelandId}, 'granary', 2, ${values.required ?? 10}, ${values.progress ?? 0})
      returning id
    `;
    return Number(row!.id);
  };

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "worker_projects");
  });
  afterAll(async () => {
    await database.destroy();
  });

  it("opens no project in the Stone Age", async () => {
    await setup(1);
    await people(5, "work");
    await resolveYear(deps(), worldId, YEAR);
    expect(await projectRows()).toHaveLength(0);
  });

  it("opens a Granary when the world is in the Agricultural era, and not twice if the tick runs again", async () => {
    await setup(AGRICULTURAL);
    await people(30, "work");
    await resolveYear(deps(), worldId, YEAR);
    const rows = await projectRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "granary",
      state: "open",
      progress: 0,
      era_available: 2,
      completed_year: null,
      strength: 1,
    });
    expect(Number(rows[0]!.region_id)).toBe(homelandId);
    // Sized for the people alive.
    expect(rows[0]!.labour_required).toBe(
      Math.round(30 * RULESET_DEFAULTS.projectDefinitions.types.granary.labourPerPerson),
    );
    await resolveYear(deps(), worldId, YEAR);
    await people(0, "work", YEAR + 1);
    await resolveYear(deps(), worldId, YEAR + 1);
    expect(await projectRows()).toHaveLength(1);
  });

  it("puts a Build into the project at the year's end: no food from the builder, labour on the roll", async () => {
    await setup(AGRICULTURAL);
    const id = await granary({ required: 100 });
    const builders = await people(3, "build", YEAR, id);
    await people(2, "build");
    const workers = await people(1, "work");
    await resolveYear(deps(), worldId, YEAR);
    const [row] = await projectRows();
    expect(row!.progress).toBeGreaterThan(0);
    expect(row!.state).toBe("open");
    const given = await database.sql`
      select lineage_id, labour, gold, year from project_contributions where project_id = ${id} order by lineage_id
    `;
    expect(given).toHaveLength(5);
    expect(
      given.every((entry) => entry.year === YEAR && entry.gold === 0 && entry.labour > 0),
    ).toBe(true);
    expect(given.map((entry) => Number(entry.lineage_id))).toEqual(
      expect.arrayContaining(builders.map((builder) => builder.lineageId)),
    );
    expect(given.reduce((total, entry) => total + entry.labour, 0)).toBeCloseTo(row!.progress, 3);
    // Only the worker gathered food.
    const [result] =
      await database.sql`select summary from year_results where world_id = ${worldId} and year = ${YEAR}`;
    const produced = (result!.summary as { tally: { food: { produced: number } } }).tally.food
      .produced;
    await setup(AGRICULTURAL);
    await people(1, "work");
    await resolveYear(deps(), worldId, YEAR);
    const [alone] =
      await database.sql`select summary from year_results where world_id = ${worldId} and year = ${YEAR}`;
    expect(produced).toBe(
      (alone!.summary as { tally: { food: { produced: number } } }).tally.food.produced,
    );
    expect(workers).toHaveLength(1);
  });

  it("counts only the final action: a Build changed to Work before the deadline adds nothing", async () => {
    await setup(AGRICULTURAL);
    const id = await granary({ required: 100 });
    const [changed] = await people(1, "build", YEAR, id);
    await database.sql`
      update actions set action_type = 'work', target_project_id = null where character_id = ${changed!.id}
    `;
    await resolveYear(deps(), worldId, YEAR);
    expect((await projectRows())[0]!.progress).toBe(0);
    expect(await database.sql`select 1 from project_contributions`).toHaveLength(0);
  });

  it("finishes the project in the year its progress is reached, credits every contributor's lineage once, and gives the benefit from the next year", async () => {
    await setup(AGRICULTURAL);
    const id = await granary({ required: 4, progress: 2 });
    // A donor from an earlier year, still alive.
    const [donor] = await people(1, "work");
    await database.sql`
      insert into project_contributions (project_id, lineage_id, gold, year)
      values (${id}, ${donor!.lineageId}, 2, ${YEAR - 1})
    `;
    const builders = await people(4, "build", YEAR, id);
    const [bystander] = await people(1, "work");
    await resolveYear(deps(), worldId, YEAR);
    const [row] = await projectRows();
    expect(row).toMatchObject({ state: "complete", completed_year: YEAR, strength: 1 });

    const counts = await database.sql`
      select id, projects_contributed from lineages order by id
    `;
    const contributed = new Map(
      counts.map((entry) => [Number(entry.id), entry.projects_contributed]),
    );
    for (const builder of builders) expect(contributed.get(builder.lineageId)).toBe(1);
    expect(contributed.get(donor!.lineageId)).toBe(1);
    expect(contributed.get(bystander!.lineageId)).toBe(0);

    const [result] =
      await database.sql`select summary from year_results where world_id = ${worldId} and year = ${YEAR}`;
    expect((result!.summary as { projects: unknown }).projects).toEqual({ completed: ["granary"] });

    // Running the tick again completes nothing a second time.
    await resolveYear(deps(), worldId, YEAR);
    expect((await projectRows())[0]!.completed_year).toBe(YEAR);
    const again =
      await database.sql`select projects_contributed from lineages where id = ${donor!.lineageId}`;
    expect(again[0]!.projects_contributed).toBe(1);

    // The public list: complete, with its roll, largest total first, each lineage once.
    const listed = await loadProjects(database.db, CALM);
    const project = listed!.projects[0]!;
    expect(project.state).toBe("complete");
    expect(project.upkeep).toMatchObject({ status: "healthy" });
    expect(project.roll[0]).toMatchObject({ rank: 1, lineageId: donor!.lineageId, gold: 2 });
    expect(project.roll).toHaveLength(5);
    expect(new Set(project.roll.map((entry) => entry.lineageId)).size).toBe(5);
  });

  it("lets a finished project decay over the years without builders, then stand as a ruin", async () => {
    await setup(AGRICULTURAL);
    const id = await granary({ required: 4, progress: 4 });
    await database.sql`update projects set state = 'complete', completed_year = 1 where id = ${id}`;
    const folk = await people(5, "work");
    const steps = Math.round(1 / RULESET_DEFAULTS.projectDefinitions.decayStep);
    for (let year = YEAR; year < YEAR + steps; year++) {
      if (year > YEAR)
        await act(
          folk.map((person) => person.id),
          "work",
          year,
        );
      await resolveYear(deps(), worldId, year);
      const [row] = await projectRows();
      if (year === YEAR) expect(row).toMatchObject({ state: "decaying" });
      if (year === YEAR + 4) expect(row!.strength).toBeCloseTo(0.5, 6);
    }
    const [ruin] = await projectRows();
    expect(ruin).toMatchObject({ state: "ruined", strength: 0 });
    expect((await loadProjects(database.db, CALM))!.projects[0]!.upkeep).toMatchObject({
      status: "ruin",
      builderShare: 0,
      requiredBuilderShare: RULESET_DEFAULTS.projectDefinitions.minBuilderShare,
    });
  });

  it("destroys every project in an extinction-level cataclysm, keeps the old row and roll, and opens the type again", async () => {
    const DOOM: Ruleset = {
      ...CALM,
      cataclysm: {
        ...CALM.cataclysm,
        dailyChance: 1,
        tiers: {
          ...CALM.cataclysm.tiers,
          minor: { ...CALM.cataclysm.tiers.minor, share: 0 },
          major: { ...CALM.cataclysm.tiers.major, share: 0 },
        },
      },
    };
    await setup(AGRICULTURAL, DOOM);
    const id = await granary({ required: 4, progress: 4 });
    await database.sql`update projects set state = 'complete', completed_year = 1 where id = ${id}`;
    const [builder] = await people(1, "work");
    await database.sql`
      insert into project_contributions (project_id, lineage_id, labour, year)
      values (${id}, ${builder!.lineageId}, 4, 1)
    `;
    await people(400, "rest");
    await resolveYear(deps(), worldId, YEAR);
    const rows = await projectRows();
    const lost = rows.find((row) => Number(row.id) === id)!;
    expect(lost).toMatchObject({ state: "destroyed", strength: 0 });
    expect(
      await database.sql`select 1 from project_contributions where project_id = ${id}`,
    ).toHaveLength(1);
    // The next year a new Granary opens beside the lost one, if the world goes on.
    const [world] =
      await database.sql`select status, current_year from worlds where id = ${worldId}`;
    if (world!.status === "active") {
      await resolveYear(deps(), worldId, world!.current_year);
      const types = (await projectRows()).map((row) => [row.type, row.state]);
      expect(types).toContainEqual(["granary", "destroyed"]);
      expect(types).toContainEqual(["granary", "open"]);
    }
  });

  it("never leaves a project without a region, or two standing projects of a type in one region", async () => {
    await setup(AGRICULTURAL);
    await granary();
    await expect(
      database.sql`
        insert into projects (world_id, type, era_available, labour_required)
        values (${worldId}, 'walls', 3, 10)
      `,
    ).rejects.toThrow();
    await expect(granary()).rejects.toThrow();
    await expect(
      database.sql`
        insert into projects (world_id, region_id, type, era_available, labour_required)
        values (${worldId}, ${homelandId}, 'pyramid', 3, 10)
      `,
    ).rejects.toThrow();
    // Colony ships are many.
    for (const required of [10, 15]) {
      await database.sql`
        insert into projects (world_id, region_id, type, era_available, labour_required)
        values (${worldId}, ${homelandId}, 'colony_ship', 15, ${required})
      `;
    }
    expect(await projectRows()).toHaveLength(3);
  });
});
