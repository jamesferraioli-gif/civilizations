import {
  RULES_VERSION,
  RULESET_DEFAULTS,
  type Ruleset,
  type RulesetChange,
  RulesetValidationError,
  diffRulesets,
  fillMissingParameters,
  parseRuleset,
} from "@civ/rules";
import { eq, max } from "drizzle-orm";
import type { Database } from "./client";
import { rulesetVersions } from "./schema";

/** The ruleset every formula should use right now, with the row it came from. */
export interface ActiveRuleset {
  /** Primary key of the ruleset_versions row. */
  id: number;
  /** The human-facing version number: 1, 2, 3 and so on. */
  version: number;
  ruleset: Ruleset;
}

export class NoActiveRulesetError extends Error {
  constructor() {
    super("No ruleset version is active. Run `pnpm db:seed` to create the first one.");
    this.name = "NoActiveRulesetError";
  }
}

/** The active row's config does not match the ruleset schema this code expects. */
export class StoredRulesetInvalidError extends Error {
  readonly version: number;
  /** The fields that are missing or out of range. */
  readonly issues: RulesetValidationError["issues"];

  constructor(version: number, cause: RulesetValidationError) {
    super(`Active ruleset version ${version} is not valid for this release.\n${cause.message}`, {
      cause,
    });
    this.name = "StoredRulesetInvalidError";
    this.version = version;
    this.issues = cause.issues;
  }
}

async function readActiveRow(db: Database) {
  const [row] = await db
    .select()
    .from(rulesetVersions)
    .where(eq(rulesetVersions.active, true))
    .limit(1);
  return row ?? null;
}

/**
 * Reads and validates the active ruleset. Always queries the database.
 *
 * The year resolver calls this once, at the start of a tick, and passes the result
 * to every step, so one year can never be resolved under two rulesets.
 */
export async function loadActiveRuleset(db: Database): Promise<ActiveRuleset> {
  const row = await readActiveRow(db);
  if (!row) throw new NoActiveRulesetError();
  try {
    return { id: row.id, version: row.version, ruleset: parseRuleset(row.config) };
  } catch (error) {
    if (error instanceof RulesetValidationError) {
      throw new StoredRulesetInvalidError(row.version, error);
    }
    throw error;
  }
}

let cached: ActiveRuleset | null = null;

/**
 * The active ruleset, cached for the life of the process.
 *
 * Each call makes one small query for the active row's id and re-validates only
 * when that id has changed, so a newly published version is picked up without a
 * restart. Use this for request handling. The year resolver uses
 * loadActiveRuleset instead.
 */
export async function getActiveRuleset(db: Database): Promise<ActiveRuleset> {
  const [row] = await db
    .select({ id: rulesetVersions.id })
    .from(rulesetVersions)
    .where(eq(rulesetVersions.active, true))
    .limit(1);
  if (!row) throw new NoActiveRulesetError();
  if (cached?.id === row.id) return cached;
  cached = await loadActiveRuleset(db);
  return cached;
}

/** Forgets the cached ruleset. For tests. */
export function clearRulesetCache(): void {
  cached = null;
}

export interface PublishOptions {
  /** Why this version exists. Stored with it, for the audit trail. */
  notes?: string;
  /** Validate and compare only. Nothing is written. */
  dryRun?: boolean;
}

export interface PublishResult {
  /** True when a new version was written and made active. */
  published: boolean;
  /** The new version number, or the number it would get in a dry run. */
  version: number;
  /** The version that was active before, or null in a database with none. */
  previousVersion: number | null;
  /** Every field that differs from the previously active ruleset. */
  changes: RulesetChange[];
}

/**
 * Validates a candidate ruleset and publishes it as the next version.
 *
 * In one transaction the new row is inserted and becomes the only active one. The
 * previous version stays in the table, with its numbers untouched, so any old
 * year can still be replayed under the rules that applied to it.
 *
 * Throws RulesetValidationError, naming every bad field, before anything is
 * written. Publishing a ruleset identical to the active one writes nothing.
 */
export async function publishRuleset(
  db: Database,
  candidate: unknown,
  options: PublishOptions = {},
): Promise<PublishResult> {
  const ruleset = parseRuleset(candidate);

  return db.transaction(async (tx) => {
    const [active] = await tx
      .select()
      .from(rulesetVersions)
      .where(eq(rulesetVersions.active, true))
      .limit(1);
    const [latest] = await tx
      .select({ version: max(rulesetVersions.version) })
      .from(rulesetVersions);

    const result: PublishResult = {
      published: false,
      version: (latest?.version ?? 0) + 1,
      previousVersion: active?.version ?? null,
      changes: diffRulesets(active?.config ?? {}, ruleset),
    };
    if (options.dryRun || (active && result.changes.length === 0)) return result;

    await tx.update(rulesetVersions).set({ active: false }).where(eq(rulesetVersions.active, true));
    await tx.insert(rulesetVersions).values({
      version: result.version,
      active: true,
      activatedAt: new Date(),
      config: ruleset,
      notes: options.notes ?? null,
    });
    return { ...result, published: true };
  });
}

export interface UpgradeResult {
  /** The version published to bring the ruleset up to date, or null if none was needed. */
  upgradedTo: number | null;
  /** Parameters that were missing and were filled with their default values. */
  added: string[];
}

/**
 * Brings the active ruleset up to date with this release, if it needs it.
 *
 * When a part adds new parameters, an existing database's active ruleset does not
 * have them. This publishes a new version that keeps every stored value and adds
 * only the missing parameters, at their defaults. It runs on every deploy.
 *
 * It never guesses at a bad value: a stored ruleset that is invalid for any other
 * reason makes this throw, and the deploy fails with the field named.
 */
export async function upgradeActiveRuleset(db: Database): Promise<UpgradeResult> {
  const row = await readActiveRow(db);
  if (!row) return { upgradedTo: null, added: [] };

  try {
    parseRuleset(row.config);
    return { upgradedTo: null, added: [] };
  } catch (error) {
    if (!(error instanceof RulesetValidationError)) throw error;
  }

  const { filled, added } = fillMissingParameters(row.config, RULESET_DEFAULTS);
  const result = await publishRuleset(db, filled, {
    notes:
      `Automatic upgrade from version ${row.version}: added ${added.length} new ` +
      `parameters at their default values (${added.join(", ")}). No existing value changed.`,
  });
  return { upgradedTo: result.version, added };
}

/**
 * What every year_results.summary records about the rules that produced it.
 * See docs/ruleset.md, "The year result contract".
 */
export interface YearSummaryStamp {
  ruleset: { id: number; version: number };
  rulesVersion: string;
}

/** Adds the stamp to a year's summary. The resolver calls this once per year. */
export function stampYearSummary<T extends object>(
  summary: T,
  active: ActiveRuleset,
): T & YearSummaryStamp {
  return {
    ...summary,
    ruleset: { id: active.id, version: active.version },
    rulesVersion: RULES_VERSION,
  };
}
