import {
  RULES_VERSION,
  RULESET_DEFAULTS,
  type Ruleset,
  type RulesetChange,
  RulesetValidationError,
  diffRulesets,
  fillMissingParameters,
  parseRuleset,
  parseStoredRuleset,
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
    // Tolerant of values a newer release has added: see parseStoredRuleset.
    return { id: row.id, version: row.version, ruleset: parseStoredRuleset(row.config) };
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
  /** Parameters whose starting value this release changed, and which still held the old one. */
  retuned: string[];
}

/**
 * Starting values a release changed after worlds were already running on the
 * old ones. Filling in missing parameters never touches an existing value, so
 * without this a running world would keep the old number for ever.
 *
 * Each change applies once, and only where the stored value is still exactly
 * the old starting value: a number somebody has tuned by hand is left alone.
 * Once a retune has been applied it is never applied again, so setting a value
 * back to the old number afterwards sticks.
 */
export const RULESET_RETUNES: readonly {
  id: string;
  why: string;
  changes: readonly { path: string; from: number; to: number }[];
}[] = [
  {
    id: "famine-odds-2026-12",
    why: "Famine strikes in proportion to how much food is missing.",
    changes: [
      { path: "attrition.triggers.food_shortage_or_surplus.baseChance", from: 0.1, to: 0.05 },
      { path: "attrition.triggers.food_shortage_or_surplus.growth", from: 0.3, to: 0.5 },
      { path: "attrition.triggers.food_shortage_or_surplus.maxChance", from: 0.7, to: 0.9 },
    ],
  },
  {
    id: "skill-protection-2026-12",
    why: "A fully prepared character is half as likely to die, without having to rest.",
    changes: [
      { path: "survival.resilienceWeight", from: 0.07, to: 0.2 },
      { path: "survival.levelWeight", from: 0.05, to: 0.15 },
      { path: "survival.relevanceBonus", from: 0.05, to: 0.15 },
    ],
  },
  {
    id: "foresight-as-a-share-2026-12",
    why: "Foresight is a share of the line, not a count of places, so it scales with the line.",
    changes: [
      { path: "foresight.perYearPrediction", from: 1, to: 0.01 },
      { path: "foresight.perTenYearPrediction", from: 3, to: 0.03 },
      { path: "foresight.capPerLife", from: 20, to: 0.2 },
    ],
  },
  {
    id: "balance-knowledge-2026-12",
    why: "Tuned with the balance simulator: knowledge keeps pace with the eras' minimum years.",
    changes: [{ path: "stoneAge.exploreDiscoveryChance", from: 0.02, to: 0.035 }],
  },
];

const retuneMark = (id: string) => `[retune:${id}]`;

/** Applies the retunes not yet recorded in any version's notes. Returns what changed. */
function applyRetunes(
  config: unknown,
  appliedNotes: string,
): { config: unknown; retuned: string[]; marks: string[] } {
  const next = structuredClone(config) as Record<string, unknown>;
  const retuned: string[] = [];
  const marks: string[] = [];
  for (const retune of RULESET_RETUNES) {
    if (appliedNotes.includes(retuneMark(retune.id))) continue;
    let changed = false;
    for (const change of retune.changes) {
      const keys = change.path.split(".");
      const last = keys.pop()!;
      let branch: unknown = next;
      for (const key of keys) {
        branch = branch && typeof branch === "object" ? (branch as never)[key] : undefined;
      }
      if (branch && typeof branch === "object" && (branch as never)[last] === change.from) {
        (branch as Record<string, unknown>)[last] = change.to;
        retuned.push(change.path);
        changed = true;
      }
    }
    if (changed) marks.push(retuneMark(retune.id));
  }
  return { config: next, retuned, marks };
}

/**
 * Brings the active ruleset up to date with this release, if it needs it.
 *
 * When a part adds new parameters, an existing database's active ruleset does not
 * have them. This publishes a new version that keeps every stored value and adds
 * only the missing parameters, at their defaults. It also applies any retune
 * (see RULESET_RETUNES) that has not been applied yet. It runs on every deploy.
 *
 * It never guesses at a bad value: a stored ruleset that is invalid for any other
 * reason makes this throw, and the deploy fails with the field named.
 */
export async function upgradeActiveRuleset(db: Database): Promise<UpgradeResult> {
  const row = await readActiveRow(db);
  if (!row) return { upgradedTo: null, added: [], retuned: [] };

  const { filled, added } = fillMissingParameters(row.config, RULESET_DEFAULTS);
  const notes = await db.select({ notes: rulesetVersions.notes }).from(rulesetVersions);
  const { config, retuned, marks } = applyRetunes(
    filled,
    notes.map((entry) => entry.notes ?? "").join("\n"),
  );
  if (added.length === 0 && retuned.length === 0) {
    // Nothing to add or retune. A stored ruleset that is still invalid is a
    // real problem: this throws, naming the field, and the deploy fails.
    parseRuleset(row.config);
    return { upgradedTo: null, added: [], retuned: [] };
  }

  const parts = [
    added.length > 0
      ? `added ${added.length} new parameters at their default values (${added.join(", ")})`
      : null,
    retuned.length > 0
      ? `moved ${retuned.length} starting values that this release changed (${retuned.join(", ")}) ${marks.join(" ")}`
      : null,
  ].filter(Boolean);
  const result = await publishRuleset(db, config, {
    notes:
      `Automatic upgrade from version ${row.version}: ${parts.join("; ")}.` +
      (retuned.length === 0 ? " No existing value changed." : ""),
  });
  return { upgradedTo: result.version, added, retuned };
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
