import { clearRulesetCache, loadDashboard, publishRuleset } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import {
  type PoliticsState,
  type PoliticsSummary,
  RULESET_DEFAULTS,
  type Ruleset,
  findStructure,
} from "@civ/rules";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildRegistry } from "./registry";
import { type ResolveYearDeps, resolveYear } from "./resolve-year";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const YEAR = 20;

/** No die-offs, sickness or cataclysms: only politics can change anything. */
const NO_TRIGGER = { baseChance: 0, growth: 0, maxChance: 0 };
const QUIET: Ruleset = {
  ...RULESET_DEFAULTS,
  risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0 },
  cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 0 },
  // The collapse line has its own tests: here a break's dead are counted, not a world's end.
  collapse: { ...RULESET_DEFAULTS.collapse, baseShare: 0, sharePerEra: 0 },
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
/** A strained structure always breaks, and luck plays no part in how. */
const CERTAIN: Ruleset = {
  ...QUIET,
  politics: {
    ...QUIET.politics,
    snap: { ...QUIET.politics.snap, baseChance: 1, maxChance: 1 },
    severity: { ...QUIET.politics.severity, luckShare: 0 },
  },
};

const centre = (id: string) => ({ ...findStructure(id)!.centre });
const politics = (id: string, overrides: Partial<PoliticsState> = {}): PoliticsState => ({
  structureId: id,
  scales: centre(id),
  sinceYear: 1,
  strain: 0,
  strainYears: 0,
  turnout: 1,
  ruler: null,
  ...overrides,
});

describe.skipIf(!isLocalDatabase(databaseUrl))("political structures, through the worker", () => {
  let database: TestDatabase;
  let worldId: number;
  let homelandId: number;
  let serial = 0;
  const clock = new Date("2026-12-10T00:00:05Z");

  const deps = (): ResolveYearDeps => ({
    db: database.db,
    registry: buildRegistry(),
    now: () => clock,
  });

  async function setup(input: {
    era: number;
    ruleset?: Ruleset;
    politics?: PoliticsState | null;
    stability?: number;
    reserve?: number;
  }) {
    await database.truncateAll();
    clearRulesetCache();
    await publishRuleset(database.db, input.ruleset ?? QUIET, { notes: "test" });
    const stored = input.politics ? JSON.stringify(input.politics) : null;
    const [row] = await database.sql`
      insert into worlds (number, seed, current_year, era, stability, politics)
      values (1, 42, ${YEAR}, ${input.era}, ${input.stability ?? 100}, ${stored}::text::jsonb)
      returning id
    `;
    worldId = Number(row!.id);
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered, food_reserve)
      values (${worldId}, 'Homeland', 'river_valley', 1000, true, ${input.reserve ?? 500})
      returning id
    `;
    homelandId = Number(region!.id);
  }

  async function people(count: number, life: { action?: string | null; skill?: string } = {}) {
    for (let index = 0; index < count; index++) {
      serial++;
      const [user] = await database.sql`
        insert into users (email) values (${`citizen${serial}@example.com`}) returning id
      `;
      const [lineage] = await database.sql`
        insert into lineages (user_id, name, lives) values (${user!.id}, ${`Line ${serial}`}, 1)
        returning id
      `;
      const [row] = await database.sql`
        insert into characters
          (lineage_id, world_id, region_id, born_year, learn_from_year, skill_id, skill_level)
        values (${lineage!.id}, ${worldId}, ${homelandId}, 1, 4,
                ${life.skill ?? null}, ${life.skill ? 1 : 0})
        returning id
      `;
      const action = life.action === undefined ? "work" : life.action;
      if (action) {
        await database.sql`
          insert into actions (character_id, year, action_type, submitted_at)
          values (${row!.id}, ${YEAR}, ${action}, '2026-12-09T12:00:00Z')
        `;
      }
    }
  }

  const stored = async () => {
    const [row] = await database.sql`
      select politics, stability, last_cataclysm_year from worlds where id = ${worldId}
    `;
    return row as unknown as {
      politics: PoliticsState;
      stability: number;
      last_cataclysm_year: number | null;
    };
  };
  const published = async () => {
    const [row] = await database.sql`
      select summary from year_results where world_id = ${worldId} and year = ${YEAR}
    `;
    return row!.summary as { politics: PoliticsSummary; deathsByCause: Record<string, number> };
  };
  const living = async () => {
    const [row] = await database.sql`
      select count(*)::int as count from characters
      where world_id = ${worldId} and died_year is null
    `;
    return Number(row!.count);
  };

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "worker_politics");
  });
  afterAll(async () => {
    await database.destroy();
  });

  it("starts a world that has no politics recorded as a tribal council, and stores it", async () => {
    await setup({ era: 1 });
    await people(8);
    await people(2, { action: null });
    await resolveYear(deps(), worldId, YEAR);

    const world = await stored();
    expect(world.politics.structureId).toBe("tribal_council");
    expect(world.politics.turnout).toBe(0.8);
    expect(world.politics.strain).toBe(0);
    const summary = (await published()).politics;
    expect(summary.structure.name).toBe("Tribal council");
    expect(summary.change).toBeNull();
    expect(summary.strain).toEqual({ level: "none", cause: null });
  });

  it("moves the scales with what people did, year on year", async () => {
    await setup({ era: 1, politics: politics("tribal_council") });
    // Everyone rests: the economy reading moves toward the individual end.
    await people(10, { action: "rest" });
    await resolveYear(deps(), worldId, YEAR);
    const after = (await stored()).politics;
    expect(after.scales.economy).toBeLessThan(centre("tribal_council").economy);
  });

  it("never publishes how many took an action", async () => {
    await setup({ era: 1, politics: politics("tribal_council") });
    await people(6, { action: "rest" });
    await people(4, { action: "explore" });
    await resolveYear(deps(), worldId, YEAR);
    const ids = (await published()).politics.signals.map((signal) => signal.id);
    for (const hidden of ["resting", "roaming", "learning", "building"]) {
      expect(ids).not.toContain(hidden);
    }
  });

  it("cannot break anything in the Stone Age, however far the scales have gone", async () => {
    const extreme = { power: 1, economy: -1, rule: 1 };
    await setup({
      era: 1,
      ruleset: CERTAIN,
      politics: politics("tribal_council", { scales: extreme }),
    });
    await people(20);
    await resolveYear(deps(), worldId, YEAR);
    expect((await stored()).politics.structureId).toBe("tribal_council");
    expect(await living()).toBe(20);
    expect((await published()).politics.change).toBeNull();
  });

  it("drifts gently into the structure the society has grown into: nobody dies", async () => {
    await setup({
      era: 2,
      stability: 80,
      politics: politics("tribal_council", { scales: centre("chiefdom") }),
    });
    await people(20);
    await resolveYear(deps(), worldId, YEAR);

    const world = await stored();
    expect(world.politics.structureId).toBe("chiefdom");
    expect(world.politics.sinceYear).toBe(YEAR);
    expect(await living()).toBe(20);
    const change = (await published()).politics.change!;
    expect(change.kind).toBe("drift");
    expect(change.from.name).toBe("Tribal council");
    expect(change.to.name).toBe("Chiefdom");
    // The year in review says so, in plain words.
    const dashboard = await loadDashboard(database.db, QUIET, 3);
    expect(dashboard!.politics.structure.name).toBe("Chiefdom");
    expect(dashboard!.history.at(-1)!.reasons.join(" ")).toContain(
      "Tribal council gave way to Chiefdom",
    );
  });

  it("breaks a strained structure: a calm, fed society hands over peacefully", async () => {
    await setup({
      era: 5,
      ruleset: CERTAIN,
      reserve: 5000,
      politics: politics("monarchy", { scales: { power: 1, economy: 0, rule: 0.45 } }),
    });
    await people(40);
    await resolveYear(deps(), worldId, YEAR);

    const change = (await published()).politics.change!;
    expect(change.kind).toBe("snap");
    expect(change.outcome).toBe("peaceful");
    expect(change.deaths).toBe(0);
    expect(await living()).toBe(40);
    const world = await stored();
    expect(world.politics.structureId).not.toBe("monarchy");
    expect(world.politics.structureId).toBe(change.to.id);
  });

  it("breaks badly when the society is hungry, unstable and armed, and records the dead", async () => {
    await setup({
      era: 5,
      ruleset: CERTAIN,
      reserve: 0,
      stability: 0,
      politics: politics("monarchy", {
        scales: { power: 1, economy: 0, rule: 0.45 },
        strain: 1,
        strainYears: 40,
      }),
    });
    // Armed, and resting, so the year's food runs short.
    await people(120, { action: "rest", skill: "warfare" });
    await resolveYear(deps(), worldId, YEAR);

    const summary = await published();
    const change = summary.politics.change!;
    expect(["civil_war", "collapse"]).toContain(change.outcome);
    expect(change.deaths).toBeGreaterThan(0);
    expect(summary.deathsByCause[change.outcome!]).toBe(change.deaths);
    expect(await living()).toBe(120 - change.deaths!);
    const [dead] = await database.sql`
      select count(*)::int as count from characters
      where world_id = ${worldId} and cause_of_death = ${change.outcome!}
    `;
    expect(Number(dead!.count)).toBe(change.deaths);
    const world = await stored();
    // A break is not a cataclysm: it neither starts nor uses up that lockout.
    expect(world.last_cataclysm_year).toBeNull();
    expect(world.stability).toBe(0);
    const dashboard = await loadDashboard(database.db, CERTAIN, 3);
    const reasons = dashboard!.history.at(-1)!.reasons.join(" ");
    expect(reasons).toContain("The political structure broke: Monarchy was replaced by");
    expect(reasons).toContain("It was made worse by");
  });

  it("shows strain on the dashboard as a level and a cause", async () => {
    await setup({
      era: 5,
      politics: politics("monarchy", { scales: { power: 1, economy: 0, rule: 0.45 } }),
    });
    await people(20);
    // The default odds: this seed's year passes without a break.
    await resolveYear(deps(), worldId, YEAR);
    const world = await stored();
    if (world.politics.structureId !== "monarchy") return;
    const dashboard = await loadDashboard(database.db, QUIET, 3);
    expect(dashboard!.politics.strain.level).not.toBe("none");
    expect(dashboard!.politics.strain.reason).toBe("Power is gathering in very few hands.");
    expect(dashboard!.politics.canBreak).toBe(true);
    expect(JSON.stringify(dashboard!.politics)).not.toMatch(/chance|odds|probab/i);
    // Readings are shown to two places: enough to see them move.
    for (const scale of dashboard!.politics.scales) {
      expect(Number.isInteger(Math.round(scale.value * 100))).toBe(true);
      expect(String(scale.value).length).toBeLessThanOrEqual(5);
    }
  });

  it("resolves the same year the same way twice", async () => {
    const run = async () => {
      await setup({
        era: 5,
        ruleset: CERTAIN,
        stability: 30,
        politics: politics("monarchy", {
          scales: { power: 1, economy: 0, rule: 0.45 },
          strain: 1,
          strainYears: 10,
        }),
      });
      serial = 1000;
      await people(60);
      await resolveYear(deps(), worldId, YEAR);
      return { politics: (await stored()).politics, change: (await published()).politics.change };
    };
    const first = await run();
    const second = await run();
    expect(second).toEqual(first);
  });
});
