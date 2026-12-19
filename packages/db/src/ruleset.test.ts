import { RULES_VERSION, RULESET_DEFAULTS, RulesetValidationError } from "@civ/rules";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Database, type Sql, createDb } from "./client";
import { resetDatabase } from "./migrations";
import {
  NoActiveRulesetError,
  StoredRulesetInvalidError,
  clearRulesetCache,
  getActiveRuleset,
  loadActiveRuleset,
  publishRuleset,
  stampYearSummary,
  upgradeActiveRuleset,
} from "./ruleset";
import { seedFirstWorld } from "./seed-data";

// These tests rebuild the database from nothing, so they only ever run against a
// local one: CI's Postgres service or the Docker Compose database.
const databaseUrl = process.env.DATABASE_URL;
const isLocal = !!databaseUrl && ["localhost", "127.0.0.1"].includes(new URL(databaseUrl).hostname);

/** A deep copy of the defaults that a test can change freely, including into invalid shapes. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests build deliberately invalid rulesets
const draft = () => structuredClone(RULESET_DEFAULTS) as unknown as Record<string, any>;

describe.skipIf(!isLocal)("ruleset versions", () => {
  let sql: Sql;
  let db: Database;
  let close: () => Promise<void>;

  const rows = () =>
    sql<{ version: number; active: boolean; config: unknown; notes: string | null }[]>`
      select version, active, config, notes from ruleset_versions order by version
    `;

  beforeAll(async () => {
    ({ sql, db, close } = createDb(databaseUrl!, { max: 1 }));
  });

  // Every test starts from a freshly seeded database: version 1, active, defaults.
  beforeEach(async () => {
    await resetDatabase(sql);
    clearRulesetCache();
    await seedFirstWorld(db);
  });

  afterAll(async () => {
    await close();
  });

  describe("loading", () => {
    it("loads the seeded defaults as version 1", async () => {
      const active = await loadActiveRuleset(db);
      expect(active.version).toBe(1);
      expect(active.ruleset).toEqual(RULESET_DEFAULTS);
    });

    it("fails clearly when no version is active", async () => {
      await sql`update ruleset_versions set active = false`;
      await expect(loadActiveRuleset(db)).rejects.toThrowError(NoActiveRulesetError);
      await expect(getActiveRuleset(db)).rejects.toThrowError(NoActiveRulesetError);
    });

    it("names the bad field when the stored ruleset does not fit this release", async () => {
      await sql`
        update ruleset_versions
        set config = jsonb_set(config, '{risk,probabilityCap}', '-1') where active
      `;
      const error = await loadActiveRuleset(db).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(StoredRulesetInvalidError);
      expect((error as StoredRulesetInvalidError).issues.map((issue) => issue.field)).toEqual([
        "risk.probabilityCap",
      ]);
    });

    it("caches per process and picks up a new version without a restart", async () => {
      const first = await getActiveRuleset(db);
      expect(await getActiveRuleset(db)).toBe(first);

      const changed = draft();
      changed.cataclysm.dailyChance = 0.004;
      await publishRuleset(db, changed);

      const second = await getActiveRuleset(db);
      expect(second.version).toBe(2);
      expect(second.ruleset.cataclysm.dailyChance).toBe(0.004);
      expect(await getActiveRuleset(db)).toBe(second);
    });
  });

  describe("publishing", () => {
    it("rejects a missing required field, names it and inserts no row", async () => {
      const candidate = draft();
      delete candidate.cataclysm.lockoutDays;

      const error = await publishRuleset(db, candidate).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(RulesetValidationError);
      expect((error as Error).message).toContain("cataclysm.lockoutDays");
      expect(await rows()).toHaveLength(1);
    });

    it("rejects a negative required field, names it and inserts no row", async () => {
      const candidate = draft();
      candidate.windfall.dailyChance = -0.015;

      const error = await publishRuleset(db, candidate).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(RulesetValidationError);
      expect((error as Error).message).toContain("windfall.dailyChance");
      expect(await rows()).toHaveLength(1);
    });

    it("publishes a valid ruleset as the next version and the only active one", async () => {
      const candidate = draft();
      candidate.cataclysm.dailyChance = 0.004;
      candidate.risk.missedTurnMultiplier = 3;

      const result = await publishRuleset(db, candidate, { notes: "Halve cataclysms" });
      expect(result).toEqual({
        published: true,
        version: 2,
        previousVersion: 1,
        changes: [
          { field: "cataclysm.dailyChance", from: 0.008, to: 0.004 },
          { field: "risk.missedTurnMultiplier", from: 2, to: 3 },
        ],
      });

      const [one, two] = await rows();
      // The previous version is still there, with every number untouched.
      expect(one).toMatchObject({ version: 1, active: false });
      expect(one!.config).toEqual(RULESET_DEFAULTS);
      expect(two).toMatchObject({ version: 2, active: true, notes: "Halve cataclysms" });
      expect(two!.config).toEqual(candidate);
      expect(await rows()).toHaveLength(2);
    });

    it("keeps counting up from the highest version, not the active one", async () => {
      const second = draft();
      second.windfall.dailyChance = 0.02;
      await publishRuleset(db, second);
      // Publishing the defaults again is a third version, not a return to version 1.
      const result = await publishRuleset(db, draft());
      expect(result).toMatchObject({ published: true, version: 3, previousVersion: 2 });
      expect((await rows()).map((row) => [row.version, row.active])).toEqual([
        [1, false],
        [2, false],
        [3, true],
      ]);
    });

    it("writes nothing in a dry run, and still reports the differences", async () => {
      const candidate = draft();
      candidate.births.yearlyRate = 0.1;
      const result = await publishRuleset(db, candidate, { dryRun: true });
      expect(result).toMatchObject({ published: false, version: 2, previousVersion: 1 });
      expect(result.changes).toEqual([{ field: "births.yearlyRate", from: 0.05, to: 0.1 }]);
      expect(await rows()).toHaveLength(1);
    });

    it("writes nothing when the candidate is identical to the active ruleset", async () => {
      const result = await publishRuleset(db, draft());
      expect(result).toMatchObject({ published: false, changes: [] });
      expect(await rows()).toHaveLength(1);
    });
  });

  describe("upgrading on deploy", () => {
    it("does nothing when the active ruleset already fits this release", async () => {
      expect(await upgradeActiveRuleset(db)).toEqual({ upgradedTo: null, added: [], retuned: [] });
      expect(await rows()).toHaveLength(1);
    });

    it("fills an empty placeholder with the defaults as a new version", async () => {
      await sql`update ruleset_versions set config = '{}'::jsonb where active`;

      const result = await upgradeActiveRuleset(db);
      expect(result.upgradedTo).toBe(2);
      expect(result.added).toContain("cataclysm.dailyChance");

      const [one, two] = await rows();
      expect(one).toMatchObject({ version: 1, active: false, config: {} });
      expect(two).toMatchObject({ version: 2, active: true });
      expect(two!.config).toEqual(RULESET_DEFAULTS);
      expect(two!.notes).toContain("Automatic upgrade from version 1");
    });

    it("adds only missing parameters and keeps every tuned value", async () => {
      await sql`
        update ruleset_versions
        set config = jsonb_set(config - 'windfall', '{cataclysm,dailyChance}', '0.004')
        where active
      `;

      const result = await upgradeActiveRuleset(db);
      expect(result).toMatchObject({ upgradedTo: 2, retuned: [] });
      // Everything under the part that was removed, and nothing else.
      expect(result.added).toContain("windfall.dailyChance");
      expect(result.added).toContain("windfall.weights.golden_age");
      expect(result.added.every((path) => path.startsWith("windfall."))).toBe(true);

      const { ruleset } = await loadActiveRuleset(db);
      expect(ruleset.cataclysm.dailyChance).toBe(0.004);
      expect(ruleset.windfall.dailyChance).toBe(0.015);
    });

    it("moves a starting value this release changed, once, and leaves tuned values alone", async () => {
      // A world still on the old famine odds and the old skill protection, with
      // one of them tuned by hand.
      await sql`
        update ruleset_versions
        set config = jsonb_set(jsonb_set(jsonb_set(jsonb_set(config,
          '{attrition,triggers,food_shortage_or_surplus,baseChance}', '0.1'),
          '{attrition,triggers,food_shortage_or_surplus,growth}', '0.3'),
          '{survival,resilienceWeight}', '0.07'),
          '{survival,levelWeight}', '0.11')
        where active
      `;
      const result = await upgradeActiveRuleset(db);
      expect(result.upgradedTo).toBe(2);
      expect(result.retuned).toEqual([
        "attrition.triggers.food_shortage_or_surplus.baseChance",
        "attrition.triggers.food_shortage_or_surplus.growth",
        "survival.resilienceWeight",
      ]);
      const { ruleset } = await loadActiveRuleset(db);
      expect(ruleset.attrition.triggers.food_shortage_or_surplus).toMatchObject({
        baseChance: 0.05,
        growth: 0.5,
      });
      expect(ruleset.survival.resilienceWeight).toBe(0.2);
      // Tuned by hand: not the old starting value, so not touched.
      expect(ruleset.survival.levelWeight).toBe(0.11);

      // Setting a value back afterwards sticks: a retune is applied once.
      await sql`
        update ruleset_versions
        set config = jsonb_set(config, '{survival,resilienceWeight}', '0.07') where active
      `;
      expect(await upgradeActiveRuleset(db)).toEqual({ upgradedTo: null, added: [], retuned: [] });
      expect((await loadActiveRuleset(db)).ruleset.survival.resilienceWeight).toBe(0.07);
    });

    it("refuses to guess at a bad value, and changes nothing", async () => {
      await sql`
        update ruleset_versions
        set config = jsonb_set(config, '{risk,probabilityCap}', '-1') where active
      `;
      await expect(upgradeActiveRuleset(db)).rejects.toThrowError(/risk\.probabilityCap/);
      expect(await rows()).toHaveLength(1);
    });

    it("lets the seed repair a database whose ruleset is an empty placeholder", async () => {
      // The state staging was in before this part: version 1 active with no numbers.
      await resetDatabase(sql);
      await sql`insert into ruleset_versions (version, active, config) values (1, true, '{}')`;

      expect(await seedFirstWorld(db)).toEqual({
        rulesetVersionCreated: false,
        rulesetUpgradedTo: 2,
        worldCreated: true,
        homelandCreated: true,
      });
      const [homeland] = await sql`select terrain, capacity from regions`;
      expect(homeland).toEqual({
        terrain: RULESET_DEFAULTS.world.homelandTerrain,
        capacity: RULESET_DEFAULTS.world.homelandCapacity,
      });

      expect((await seedFirstWorld(db)).rulesetUpgradedTo).toBeNull();
      expect(await rows()).toHaveLength(2);
    });
  });

  describe("year result contract", () => {
    it("stamps a year's summary with the ruleset and rules versions used", async () => {
      const active = await loadActiveRuleset(db);
      const summary = stampYearSummary({ population: 12 }, active);
      expect(summary).toEqual({
        population: 12,
        ruleset: { id: active.id, version: 1 },
        rulesVersion: RULES_VERSION,
      });

      const [world] = await sql`select id from worlds`;
      await sql`
        insert into year_results (world_id, year, summary)
        values (${world!.id}, 1, ${JSON.stringify(summary)}::jsonb)
      `;
      const [stored] = await sql`select summary from year_results`;
      expect(stored!.summary).toEqual(summary);
    });
  });
});
