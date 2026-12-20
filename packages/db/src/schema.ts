/**
 * The core tables, owned by the part "Core database schema", followed by tables
 * added by later parts. Each table's comment names the part that owns it.
 *
 * Later parts add their own tables, and add columns to these ones through their
 * own migrations. Never edit a migration that has already run; see CONTRIBUTING.md.
 * After changing this file, run `pnpm --filter @civ/db generate --name=<part>-<what>`
 * and write the matching `.down.sql` file.
 *
 * docs/schema.md describes every table and which columns are private.
 */
import {
  CHRONICLE_KINDS,
  type ChronicleKind,
  PROJECT_STATES,
  PROJECT_TYPES,
  TERRAIN_TYPES,
  type PoliticsState,
  type ProjectState,
  type ProjectType,
} from "@civ/rules";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/** The six base actions. Stored as text with a check, so later parts can extend the list. */
export const ACTION_TYPES = ["work", "explore", "build", "rest", "learn", "migrate"] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const WORLD_STATUSES = ["active", "ended"] as const;
export type WorldStatus = (typeof WORLD_STATUSES)[number];

/** A dilemma has two answers: the common good, or personal safety. */
// The two choices a dilemma offers. What each one means is part of the dilemma.
export const DILEMMA_ANSWERS = ["a", "b"] as const;
export type DilemmaAnswer = (typeof DILEMMA_ANSWERS)[number];

export const SKILL_ROLE_NAMES = ["producer", "builder", "organiser", "protector"] as const;
export const LEARN_MODE_NAMES = ["learn", "upgrade"] as const;
export const GOLD_REASON_NAMES = [
  "daily",
  "discovery",
  "goal",
  "deficit_work",
  "common_good",
  "rich_find",
  "golden_age",
  "learn_spend",
  "donation",
  "destroyed",
] as const;

export { PROJECT_STATES, PROJECT_TYPES };

const id = () => bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * The era table. Owned by the part "Era table and tuning data". Seeded from the
 * rules package on every deploy, one row for each of the fifteen eras, keyed by
 * its number. Everything here is public.
 */
export const eras = pgTable(
  "eras",
  {
    number: integer("number").primaryKey(),
    name: text("name").notNull(),
    // Null for the first era only.
    gatewaySkillId: text("gateway_skill_id").references(() => skills.id, { onDelete: "restrict" }),
    knowledgeTarget: doublePrecision("knowledge_target").notNull(),
    gatewayShare: doublePrecision("gateway_share").notNull(),
    minYears: integer("min_years").notNull(),
    floorPopulation: doublePrecision("floor_population").notNull(),
    floorShare: doublePrecision("floor_share").notNull(),
    transitionRisk: text("transition_risk").notNull(),
    transitionSizeMin: doublePrecision("transition_size_min").notNull(),
    transitionSizeMax: doublePrecision("transition_size_max").notNull(),
    bandNarrowing: doublePrecision("band_narrowing").notNull(),
    coreSkillIds: text("core_skill_ids").array().notNull(),
    newSkillIds: text("new_skill_ids").array().notNull(),
  },
  (t) => [
    check("eras_number_positive", sql`${t.number} >= 1`),
    check("eras_risk_named", sql`length(trim(${t.transitionRisk})) > 0`),
    check("eras_sizes_in_order", sql`${t.transitionSizeMin} <= ${t.transitionSizeMax}`),
  ],
);

/**
 * The skill catalogue. Owned by the part "Skill catalogue data". Seeded from the
 * rules package on every deploy, keyed by a stable text id such as `farming`.
 * Everything here is public.
 */
export const skills = pgTable(
  "skills",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    era: integer("era").notNull(),
    role: text("role").$type<(typeof SKILL_ROLE_NAMES)[number]>().notNull(),
    cost: integer("cost").notNull(),
    upgradeCosts: integer("upgrade_costs").array().notNull(),
    // { food, labour, discovery, perLevel }: what the holder's output is multiplied by.
    output: jsonb("output")
      .$type<{ food: number; labour: number; discovery: number; perLevel: number }>()
      .notNull(),
    // { base, perLevel }: personal resilience, 0 to 1.
    resilience: jsonb("resilience").$type<{ base: number; perLevel: number }>().notNull(),
    riskTags: text("risk_tags").array().notNull(),
    safeBandMin: doublePrecision("safe_band_min").notNull(),
    safeBandMax: doublePrecision("safe_band_max").notNull(),
    isGateway: boolean("is_gateway").notNull().default(false),
    isStarting: boolean("is_starting").notNull().default(false),
  },
  (t) => [
    unique("skills_name_key").on(t.name),
    check("skills_role_valid", sql`${t.role} in (${inList(SKILL_ROLE_NAMES)})`),
    check("skills_cost_not_negative", sql`${t.cost} >= 0`),
    check("skills_era_positive", sql`${t.era} >= 1`),
    check(
      "skills_safe_band_valid",
      sql`${t.safeBandMin} >= 0 and ${t.safeBandMax} <= 1 and ${t.safeBandMin} < ${t.safeBandMax}`,
    ),
    check("skills_has_risk_tag", sql`cardinality(${t.riskTags}) >= 1`),
  ],
);

/**
 * The goal catalogue. Owned by the part "Personal goals engine". Seeded from the
 * rules package on every deploy.
 */
export const goals = pgTable(
  "goals",
  {
    id: text("id").primaryKey(),
    // The era whose newborns can draw it. Null: any era.
    era: integer("era"),
    description: text("description").notNull(),
    // { type, target }: what the year's events are judged against.
    condition: jsonb("condition").$type<{ type: string; target: number }>().notNull(),
    // Gold on completion. Null: the ruleset's gold.goalPay.
    reward: integer("reward"),
    // True once a goal has left the catalogue: kept for the lives that hold it, never drawn again.
    retired: boolean("retired").notNull().default(false),
  },
  (t) => [check("goals_era_positive", sql`${t.era} is null or ${t.era} >= 1`)],
);

/** A person's account. Holds no game state. */
export const users = pgTable(
  "users",
  {
    id: id(),
    // Null only after the account is deleted and its personal data stripped.
    email: text("email"),
    googleId: text("google_id"),
    reminderOptIn: boolean("reminder_opt_in").notNull().default(true),
    // When the account holder confirmed they are old enough and accepted the terms:
    // asked once, when they name their lineage. Null for accounts from before that.
    ageConfirmedAt: timestamp("age_confirmed_at", { withTimezone: true }),
    createdAt: createdAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("users_email_lower_key").on(sql`lower(${t.email})`),
    unique("users_google_id_key").on(t.googleId),
    check("users_email_present", sql`${t.email} is not null or ${t.deletedAt} is not null`),
  ],
);

/**
 * A player's permanent identity across lives and worlds, and their record.
 * The record is only a record: nothing here gives any advantage in play.
 */
export const lineages = pgTable(
  "lineages",
  {
    id: id(),
    userId: bigint("user_id", { mode: "number" })
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    lives: integer("lives").notNull().default(0),
    longestLife: integer("longest_life").notNull().default(0),
    erasWitnessed: integer("eras_witnessed").notNull().default(0),
    dieOffsSurvived: integer("die_offs_survived").notNull().default(0),
    goalsCompleted: integer("goals_completed").notNull().default(0),
    discoveries: integer("discoveries").notNull().default(0),
    projectsContributed: integer("projects_contributed").notNull().default(0),
    titles: text("titles")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // True for a computer-run lineage. Never sent to a player: nothing a player
    // can see tells one from a human lineage.
    isBot: boolean("is_bot").notNull().default(false),
    // Set when a lineage is out of the game for good: a computer-run one that
    // made room for a human, or a player's whose account was deleted. From then
    // on it is never queued, never born, never listed.
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("lineages_user_id_key").on(t.userId),
    index("lineages_is_bot_idx")
      .on(t.isBot)
      .where(sql`${t.isBot}`),
    // Case-insensitive, so 'Oakwood' and 'oakwood' cannot both exist.
    uniqueIndex("lineages_name_lower_key").on(sql`lower(${t.name})`),
    check("lineages_name_not_blank", sql`length(trim(${t.name})) > 0`),
    check(
      "lineages_record_not_negative",
      sql`${t.lives} >= 0 and ${t.longestLife} >= 0 and ${t.erasWitnessed} >= 0 and ${t.dieOffsSurvived} >= 0 and ${t.goalsCompleted} >= 0 and ${t.discoveries} >= 0`,
    ),
    check("lineages_projects_contributed_not_negative", sql`${t.projectsContributed} >= 0`),
  ],
);

/** One run of the game, from the Stone Age until its population reaches zero. */
export const worlds = pgTable(
  "worlds",
  {
    id: id(),
    number: integer("number").notNull(),
    status: text("status").$type<WorldStatus>().notNull().default("active"),
    // Root of every random roll in this world, so any year can be replayed.
    seed: bigint("seed", { mode: "number" }).notNull(),
    currentYear: integer("current_year").notNull().default(1),
    era: integer("era").notNull().default(1),
    // Knowledge gathered so far, toward the next era.
    knowledge: integer("knowledge").notNull().default(0),
    // How well the civilization is holding together: 0 to the ruleset's maximum.
    stability: doublePrecision("stability").notNull().default(100),
    // The year the last cataclysm struck. None can strike for a while after it.
    lastCataclysmYear: integer("last_cataclysm_year"),
    // The lasting effect of the last cataclysm: what food output is multiplied by,
    // up to and including the year below. Null when no effect is running.
    outputMultiplier: doublePrecision("output_multiplier").notNull().default(1),
    outputPenaltyUntilYear: integer("output_penalty_until_year"),
    // The political structure and where the three scales sit. Null until the
    // first year is resolved with politics: read as the era's starting structure.
    politics: jsonb("politics").$type<PoliticsState>(),
    // How many people the world was sized for when it opened after a wipe-out:
    // its cap is never below this, and its land and tribal limits scale with
    // it. Null for a world of the ordinary size.
    sizedFor: integer("sized_for"),
    // The first year of the present era. Null for a world that has never changed era.
    eraStartedYear: integer("era_started_year"),
    // The transition into the present era, while its die-off has not come.
    // All three are null when no transition is in progress. No date is stored
    // for the die-off: there is none.
    transitionStartYear: integer("transition_start_year"),
    transitionEra: integer("transition_era"),
    transitionSyncScore: doublePrecision("transition_sync_score"),
    // The upkeep floor: years in a row below it, and how often the world has fallen.
    yearsBelowFloor: integer("years_below_floor").notNull().default(0),
    regressionCount: integer("regression_count").notNull().default(0),
    floorStatus: text("floor_status").$type<"above" | "below">().notNull().default("above"),
    highestEraReached: integer("highest_era_reached").notNull().default(1),
    // Industrial output added up since the Industrial era, for the climate.
    accumulatedIndustry: doublePrecision("accumulated_industry").notNull().default(0),
    // Cataclysms due in the next few years, as things stand. Private: only the
    // holders of a skill that warns of an event may be told. See /api/me/turn.
    warnedEvents: jsonb("warned_events")
      .$type<{ year: number; type: string; tier: string }[]>()
      .notNull()
      .default([]),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    // Written once when the world ends: furthest era, years lasted, cause.
    finalRecord: jsonb("final_record"),
  },
  (t) => [
    unique("worlds_number_key").on(t.number),
    // There is one shared civilization, so only one world is ever active.
    uniqueIndex("worlds_one_active_key")
      .on(t.status)
      .where(sql`${t.status} = 'active'`),
    check("worlds_status_valid", sql`${t.status} in (${inList(WORLD_STATUSES)})`),
    check("worlds_number_positive", sql`${t.number} >= 1`),
    check("worlds_current_year_positive", sql`${t.currentYear} >= 1`),
    check("worlds_era_positive", sql`${t.era} >= 1`),
    check("worlds_knowledge_not_negative", sql`${t.knowledge} >= 0`),
    check("worlds_stability_not_negative", sql`${t.stability} >= 0`),
    check("worlds_ended_has_end_time", sql`(${t.status} = 'ended') = (${t.endedAt} is not null)`),
  ],
);

/** A place on the map. A world begins with one: the homeland. */
export const regions = pgTable(
  "regions",
  {
    id: id(),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    terrain: text("terrain").notNull(),
    capacity: integer("capacity").notNull(),
    discovered: boolean("discovered").notNull().default(false),
    foodReserve: doublePrecision("food_reserve").notNull().default(0),
    // The year explorers found it. Null for a homeland, which was there from the start.
    discoveredYear: integer("discovered_year"),
    // Its place on the map: the homeland at 0, 0 and the others around it.
    mapX: integer("map_x").notNull().default(0),
    mapY: integer("map_y").notNull().default(0),
  },
  (t) => [
    unique("regions_world_id_name_key").on(t.worldId, t.name),
    // Target of the composite foreign key that keeps a character's region in its world.
    unique("regions_id_world_id_key").on(t.id, t.worldId),
    check("regions_capacity_not_negative", sql`${t.capacity} >= 0`),
    check("regions_terrain_valid", sql`${t.terrain} in (${inList(TERRAIN_TYPES)})`),
    check("regions_food_reserve_not_negative", sql`${t.foodReserve} >= 0`),
  ],
);

/**
 * Which regions border which. Owned by the part "Terrain, yields and discovery".
 * One row a pair, the lower id first. A character can migrate only along a link.
 */
export const regionLinks = pgTable(
  "region_links",
  {
    regionAId: bigint("region_a_id", { mode: "number" })
      .notNull()
      .references(() => regions.id, { onDelete: "restrict" }),
    regionBId: bigint("region_b_id", { mode: "number" })
      .notNull()
      .references(() => regions.id, { onDelete: "restrict" }),
  },
  (t) => [
    unique("region_links_pair_key").on(t.regionAId, t.regionBId),
    index("region_links_region_b_id_idx").on(t.regionBId),
    check("region_links_ordered", sql`${t.regionAId} < ${t.regionBId}`),
  ],
);

/**
 * One life of a lineage in one world. Rows are never deleted: a death is recorded
 * as died_year and cause_of_death, so history and records stay complete.
 */
export const characters = pgTable(
  "characters",
  {
    id: id(),
    lineageId: bigint("lineage_id", { mode: "number" })
      .notNull()
      .references(() => lineages.id, { onDelete: "restrict" }),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "restrict" }),
    regionId: bigint("region_id", { mode: "number" }).notNull(),
    bornYear: integer("born_year").notNull(),
    diedYear: integer("died_year"),
    causeOfDeath: text("cause_of_death"),
    // Derived, never written: 'living' until died_year is set, then 'dead'.
    status: text("status")
      .$type<"living" | "dead">()
      .generatedAlwaysAs(sql`case when died_year is null then 'living' else 'dead' end`),
    // Gold exists only here. It is never copied to a new character, so it is gone on death.
    gold: integer("gold").notNull().default(0),
    // Consecutive missed turns. Reset to 0 when the player submits any action.
    missedTurns: integer("missed_turns").notNull().default(0),
    // Played when the player submits nothing before the deadline.
    defaultAction: text("default_action").$type<ActionType>().notNull().default("work"),
    // First year the character may learn a skill: born_year plus the childhood
    // length in force when they were born. Null on rows older than this column,
    // which fall back to that sum.
    learnFromYear: integer("learn_from_year"),
    // True once the player has dismissed the briefing shown before a first action.
    briefingSeen: boolean("briefing_seen").notNull().default(false),
    // The last year in which the player themselves submitted an action. Null if never.
    lastActionYear: integer("last_action_year"),
    // The one skill held, and its level: 0 with none, 1 when learned, up to 3.
    // Cleared on death, with the gold.
    skillId: text("skill_id").references(() => skills.id, { onDelete: "restrict" }),
    skillLevel: integer("skill_level").notNull().default(0),
    // The year the present skill was first learned. Null with no skill, or for
    // a skill learned before this was recorded.
    skillSinceYear: integer("skill_since_year"),
    createdAt: createdAt(),
  },
  (t) => [
    // For finding the neglected.
    index("characters_world_id_missed_turns_idx").on(t.worldId, t.missedTurns),
    // A character lives in exactly one region, and that region is in the character's world.
    foreignKey({
      name: "characters_region_in_world_fkey",
      columns: [t.regionId, t.worldId],
      foreignColumns: [regions.id, regions.worldId],
    }).onDelete("restrict"),
    // A lineage has at most one living character at a time.
    uniqueIndex("characters_one_living_per_lineage_key")
      .on(t.lineageId)
      .where(sql`${t.diedYear} is null`),
    index("characters_world_id_died_year_idx").on(t.worldId, t.diedYear),
    index("characters_lineage_id_idx").on(t.lineageId),
    check("characters_born_year_positive", sql`${t.bornYear} >= 1`),
    check(
      "characters_died_after_born",
      sql`${t.diedYear} is null or ${t.diedYear} >= ${t.bornYear}`,
    ),
    check("characters_death_has_cause", sql`(${t.diedYear} is null) = (${t.causeOfDeath} is null)`),
    check("characters_gold_not_negative", sql`${t.gold} >= 0`),
    check("characters_missed_turns_not_negative", sql`${t.missedTurns} >= 0`),
    check("characters_default_action_valid", sql`${t.defaultAction} in (${inList(ACTION_TYPES)})`),
    check(
      "characters_skill_level_matches",
      sql`(${t.skillId} is null and ${t.skillLevel} = 0) or (${t.skillId} is not null and ${t.skillLevel} >= 1)`,
    ),
  ],
);

/**
 * A character's choice for one year. Private until that year resolves: individual
 * rows are never exposed, only aggregates.
 */
export const actions = pgTable(
  "actions",
  {
    id: id(),
    characterId: bigint("character_id", { mode: "number" })
      .notNull()
      .references(() => characters.id, { onDelete: "restrict" }),
    year: integer("year").notNull(),
    actionType: text("action_type").$type<ActionType>().notNull(),
    dilemmaAnswer: text("dilemma_answer").$type<DilemmaAnswer>(),
    // No foreign key yet: the projects table arrives with the Shared Projects part.
    targetProjectId: bigint("target_project_id", { mode: "number" }),
    // Where a Migrate action is headed. Null for every other action.
    targetRegionId: bigint("target_region_id", { mode: "number" }).references(() => regions.id, {
      onDelete: "restrict",
    }),
    // What a Learn action is aimed at, and whether it learns or upgrades. The
    // gold is taken, and the skill changed, when the year resolves.
    targetSkillId: text("target_skill_id").references(() => skills.id, { onDelete: "restrict" }),
    learnMode: text("learn_mode").$type<(typeof LEARN_MODE_NAMES)[number]>(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "actions_learn_mode_valid",
      sql`${t.learnMode} is null or ${t.learnMode} in (${inList(LEARN_MODE_NAMES)})`,
    ),
    check(
      "actions_learn_target_complete",
      sql`(${t.targetSkillId} is null) = (${t.learnMode} is null)`,
    ),
    // One action per character per year. A player changes their mind by updating the row.
    unique("actions_character_id_year_key").on(t.characterId, t.year),
    index("actions_year_idx").on(t.year),
    check("actions_year_positive", sql`${t.year} >= 1`),
    check("actions_action_type_valid", sql`${t.actionType} in (${inList(ACTION_TYPES)})`),
    check(
      "actions_dilemma_answer_valid",
      sql`${t.dilemmaAnswer} is null or ${t.dilemmaAnswer} in (${inList(DILEMMA_ANSWERS)})`,
    ),
  ],
);

/** A lineage waiting to be born into a world: dead players and new sign-ups alike. */
export const queueEntries = pgTable(
  "queue_entries",
  {
    id: id(),
    lineageId: bigint("lineage_id", { mode: "number" })
      .notNull()
      .references(() => lineages.id, { onDelete: "restrict" }),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "restrict" }),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    foresight: doublePrecision("foresight").notNull().default(0),
    projectedBirthYear: integer("projected_birth_year"),
  },
  (t) => [
    unique("queue_entries_lineage_id_world_id_key").on(t.lineageId, t.worldId),
    // The order of the line: first in, first out, with id settling a tie.
    index("queue_entries_world_id_joined_at_id_idx").on(t.worldId, t.joinedAt, t.id),
    check("queue_entries_foresight_not_negative", sql`${t.foresight} >= 0`),
    // A share of the line, so never more than all of it.
    check("queue_entries_foresight_at_most_all", sql`${t.foresight} <= 1`),
  ],
);

/** The published outcome of one resolved year. One row per world per year, forever. */
export const yearResults = pgTable(
  "year_results",
  {
    id: id(),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "restrict" }),
    year: integer("year").notNull(),
    summary: jsonb("summary")
      .notNull()
      .default(sql`'{}'::jsonb`),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Also the guard against resolving a year twice, and the index for latest-year reads.
    unique("year_results_world_id_year_key").on(t.worldId, t.year),
    check("year_results_year_positive", sql`${t.year} >= 1`),
  ],
);

/** A versioned set of every tunable number in the game. Exactly one is active. */
export const rulesetVersions = pgTable(
  "ruleset_versions",
  {
    id: id(),
    version: integer("version").notNull(),
    active: boolean("active").notNull().default(false),
    config: jsonb("config")
      .notNull()
      .default(sql`'{}'::jsonb`),
    notes: text("notes"),
    createdAt: createdAt(),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
  },
  (t) => [
    unique("ruleset_versions_version_key").on(t.version),
    uniqueIndex("ruleset_versions_one_active_key")
      .on(t.active)
      .where(sql`${t.active}`),
    check("ruleset_versions_version_positive", sql`${t.version} >= 1`),
  ],
);

/**
 * A signed-in browser. Owned by the part "Account sign-in and sessions".
 * Only a hash of the session token is stored, so a copy of this table cannot be
 * used to sign in as anyone.
 */
export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    userId: bigint("user_id", { mode: "number" })
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    tokenHash: text("token_hash").notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    unique("sessions_token_hash_key").on(t.tokenHash),
    index("sessions_user_id_idx").on(t.userId),
    index("sessions_expires_at_idx").on(t.expiresAt),
  ],
);

/**
 * The daily email: one row for each player for each year of each world. It is
 * what stops a second copy being sent, and it holds the hash of the token in
 * that email's links.
 *
 * The token lets its holder choose that one year's action for that one player
 * while the year is open, and turn the emails off. It never signs anyone in.
 * Only a hash is stored.
 */
export const turnEmails = pgTable(
  "turn_emails",
  {
    id: id(),
    userId: bigint("user_id", { mode: "number" })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    // The year the email asks for a move in: the year that was open when it was sent.
    year: integer("year").notNull(),
    tokenHash: text("token_hash").notNull(),
    status: text("status", { enum: ["pending", "sent", "failed"] })
      .notNull()
      .default("pending"),
    createdAt: createdAt(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [
    unique("turn_emails_user_id_world_id_year_key").on(t.userId, t.worldId, t.year),
    unique("turn_emails_token_hash_key").on(t.tokenHash),
    check("turn_emails_status_valid", sql`${t.status} in ('pending', 'sent', 'failed')`),
  ],
);

/**
 * A sign-in link that was emailed. Works once, for a short time. Owned by the
 * part "Account sign-in and sessions". Only a hash of the token is stored.
 */
export const magicLinkTokens = pgTable(
  "magic_link_tokens",
  {
    id: id(),
    // Lowercased. Not a foreign key: the user row is created when the link is used.
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull(),
    // The six-digit code sent with the link, hashed. Typing it signs in on the
    // device and browser the player is already using.
    codeHash: text("code_hash"),
    // Wrong guesses at the code. Past the limit the code stops working.
    codeAttempts: integer("code_attempts").notNull().default(0),
    // Where the request came from, for the hourly limit. Removed with the row.
    requestedIp: text("requested_ip"),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (t) => [
    unique("magic_link_tokens_token_hash_key").on(t.tokenHash),
    index("magic_link_tokens_email_created_at_idx").on(t.email, t.createdAt),
    index("magic_link_tokens_requested_ip_created_at_idx").on(t.requestedIp, t.createdAt),
    index("magic_link_tokens_expires_at_idx").on(t.expiresAt),
  ],
);

export const CATACLYSM_TIERS = ["minor", "major", "extinction"] as const;
export type CataclysmTier = (typeof CATACLYSM_TIERS)[number];

/** One row per cataclysm that struck. Written when its year resolves, never before. */
export const cataclysms = pgTable(
  "cataclysms",
  {
    id: id(),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "restrict" }),
    year: integer("year").notNull(),
    tier: text("tier").$type<CataclysmTier>().notNull(),
    type: text("type").notNull(),
    // The share of the living it was expected to take, from 0 to 1.
    tollPct: doublePrecision("toll_pct").notNull(),
    // The regions it struck.
    regionIds: bigint("region_ids", { mode: "number" }).array().notNull(),
    // How many years after it output stays reduced.
    effectYears: integer("effect_years").notNull(),
  },
  (t) => [
    index("cataclysms_world_id_year_idx").on(t.worldId, t.year),
    check("cataclysms_tier_valid", sql`${t.tier} in (${inList(CATACLYSM_TIERS)})`),
    check("cataclysms_toll_pct_valid", sql`${t.tollPct} >= 0 and ${t.tollPct} <= 1`),
    check("cataclysms_effect_years_positive", sql`${t.effectYears} >= 1`),
  ],
);

/**
 * One row per attrition die-off, written when its year resolves. `triggers` and
 * the totals are what the published calculation page reads. `factors` also holds
 * each character's risk and roll: it is private and never served as it is.
 */
export const attritionEvents = pgTable(
  "attrition_events",
  {
    id: id(),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "restrict" }),
    year: integer("year").notNull(),
    // Every trigger that year: whether active, its imbalance, chance, and whether it fired.
    triggers: jsonb("triggers").notNull(),
    // The fired triggers' tolls added together, held to the stacking cap.
    expectedToll: doublePrecision("expected_toll").notNull(),
    luck: doublePrecision("luck").notNull(),
    // The expected toll times luck, held to the stacking cap.
    finalToll: doublePrecision("final_toll").notNull(),
    factors: jsonb("factors").notNull(),
  },
  (t) => [
    unique("attrition_events_world_id_year_key").on(t.worldId, t.year),
    check("attrition_events_year_positive", sql`${t.year} >= 1`),
    check(
      "attrition_events_tolls_valid",
      sql`${t.expectedToll} >= 0 and ${t.expectedToll} <= 1 and ${t.finalToll} >= 0 and ${t.finalToll} <= 1`,
    ),
    check("attrition_events_luck_positive", sql`${t.luck} > 0`),
  ],
);

/**
 * The gold ledger. Owned by the part "Gold ledger and earnings". Append-only:
 * every gain, spend and loss is a row, and characters.gold always equals the sum
 * of a character's rows. Private: only /api/me routes may return any of it.
 */
export const goldEntries = pgTable(
  "gold_entries",
  {
    id: id(),
    characterId: bigint("character_id", { mode: "number" })
      .notNull()
      .references(() => characters.id, { onDelete: "restrict" }),
    year: integer("year").notNull(),
    // Positive for gold gained, negative for gold spent or lost.
    amount: integer("amount").notNull(),
    reason: text("reason").$type<(typeof GOLD_REASON_NAMES)[number]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("gold_entries_character_id_year_idx").on(t.characterId, t.year),
    // A year can pay a character once for each reason, so a retried year never
    // pays twice. Donations are the exception: a player may give more than once.
    uniqueIndex("gold_entries_character_year_reason_key")
      .on(t.characterId, t.year, t.reason)
      .where(sql`${t.reason} <> 'donation'`),
    check("gold_entries_reason_valid", sql`${t.reason} in (${inList(GOLD_REASON_NAMES)})`),
    check("gold_entries_amount_not_zero", sql`${t.amount} <> 0`),
    check("gold_entries_year_positive", sql`${t.year} >= 1`),
  ],
);

/** One of a life's three personal goals. Owned by the part "Personal goals engine". */
export const characterGoals = pgTable(
  "character_goals",
  {
    id: id(),
    characterId: bigint("character_id", { mode: "number" })
      .notNull()
      .references(() => characters.id, { onDelete: "restrict" }),
    goalId: text("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "restrict" }),
    progress: integer("progress").notNull().default(0),
    // The year it was completed. Null until then. Set once, never changed.
    completedYear: integer("completed_year"),
  },
  (t) => [
    unique("character_goals_character_id_goal_id_key").on(t.characterId, t.goalId),
    check("character_goals_progress_not_negative", sql`${t.progress} >= 0`),
  ],
);

/**
 * A title a lineage has earned from its record. Owned by the part "Lineage
 * record and titles". Awarded once: the unique rule makes a second award a no-op.
 */
export const lineageTitles = pgTable(
  "lineage_titles",
  {
    id: id(),
    lineageId: bigint("lineage_id", { mode: "number" })
      .notNull()
      .references(() => lineages.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    earnedYear: integer("earned_year").notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique("lineage_titles_lineage_id_title_key").on(t.lineageId, t.title)],
);

export const TICK_RUN_STATUSES = ["running", "finished", "failed"] as const;
export type TickRunStatus = (typeof TICK_RUN_STATUSES)[number];

/**
 * One row per world and year: the record of resolving that year. A run that
 * fails is marked `failed`, and running it again reuses the row. While a row is
 * `running`, the year is closed: no action can be submitted or changed.
 *
 * The resolver must insert its `running` row while holding a FOR UPDATE lock on
 * the world's row. Submitting an action holds a FOR SHARE lock on the same row,
 * so the two can never overlap.
 */
export const tickRuns = pgTable(
  "tick_runs",
  {
    id: id(),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "restrict" }),
    year: integer("year").notNull(),
    status: text("status").$type<TickRunStatus>().notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    // Why a failed run failed. Null otherwise.
    error: text("error"),
    // Each step that ran, in order, with how long it took in milliseconds.
    steps: jsonb("steps"),
  },
  (t) => [
    // A world resolves one year at a time.
    uniqueIndex("tick_runs_one_running_per_world_key")
      .on(t.worldId)
      .where(sql`${t.status} = 'running'`),
    unique("tick_runs_world_id_year_key").on(t.worldId, t.year),
    check("tick_runs_status_valid", sql`${t.status} in (${inList(TICK_RUN_STATUSES)})`),
    check("tick_runs_year_positive", sql`${t.year} >= 1`),
    check(
      "tick_runs_finished_has_end_time",
      sql`(${t.status} = 'running') = (${t.finishedAt} is null)`,
    ),
  ],
);

export type User = typeof users.$inferSelect;
export type Lineage = typeof lineages.$inferSelect;
export type World = typeof worlds.$inferSelect;
export type Region = typeof regions.$inferSelect;
export type Character = typeof characters.$inferSelect;
export type Action = typeof actions.$inferSelect;
export type QueueEntry = typeof queueEntries.$inferSelect;
export type YearResult = typeof yearResults.$inferSelect;
export type RulesetVersion = typeof rulesetVersions.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type MagicLinkToken = typeof magicLinkTokens.$inferSelect;
export type TickRun = typeof tickRuns.$inferSelect;
export type Cataclysm = typeof cataclysms.$inferSelect;
export type SkillRow = typeof skills.$inferSelect;
export type GoalRow = typeof goals.$inferSelect;
export type GoldEntryRow = typeof goldEntries.$inferSelect;
export type CharacterGoal = typeof characterGoals.$inferSelect;
export type LineageTitle = typeof lineageTitles.$inferSelect;

export type NewUser = typeof users.$inferInsert;
export type NewLineage = typeof lineages.$inferInsert;
export type NewWorld = typeof worlds.$inferInsert;
export type NewRegion = typeof regions.$inferInsert;
export type NewCharacter = typeof characters.$inferInsert;
export type NewAction = typeof actions.$inferInsert;
export type NewQueueEntry = typeof queueEntries.$inferInsert;
export type NewYearResult = typeof yearResults.$inferInsert;
export type NewRulesetVersion = typeof rulesetVersions.$inferInsert;

export const SITUATION_KIND_NAMES = ["quiet", "condition", "dilemma"] as const;
export type SituationKindName = (typeof SITUATION_KIND_NAMES)[number];

/**
 * The situation cards: every era's deck. Owned by the part "Situation decks and
 * conditions"; the words come from "Situation deck content". Seeded from the
 * rules package on every deploy and matched by `key`. A card dropped from the
 * deck is retired, not deleted: years that drew it still point at it.
 */
export const situations = pgTable(
  "situations",
  {
    id: id(),
    key: text("key").notNull(),
    era: integer("era").notNull(),
    kind: text("kind").$type<SituationKindName>().notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    // Validated by the rules package's situationEffectSchema before it is written.
    effect: jsonb("effect").notNull(),
    answerA: text("answer_a"),
    answerB: text("answer_b"),
    retired: boolean("retired").notNull().default(false),
  },
  (t) => [
    unique("situations_key_key").on(t.key),
    index("situations_era_kind_idx").on(t.era, t.kind),
    check("situations_kind_valid", sql`${t.kind} in (${inList(SITUATION_KIND_NAMES)})`),
    check("situations_era_positive", sql`${t.era} >= 1`),
    check(
      "situations_answers_match_kind",
      sql`(${t.kind} = 'dilemma') = (${t.answerA} is not null and ${t.answerB} is not null)`,
    ),
  ],
);

/**
 * The situation each year of each world faces. The row for a year is written
 * when the year before it resolves, so it is never knowable sooner.
 * `situation_id` is null for a year with nothing to show (no card could be
 * drawn). `dilemma_split` is null until that year has itself resolved: it is
 * the only place a dilemma's result is kept, and it holds counts, never names.
 */
export const worldSituations = pgTable(
  "world_situations",
  {
    id: id(),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "restrict" }),
    year: integer("year").notNull(),
    situationId: bigint("situation_id", { mode: "number" }).references(() => situations.id, {
      onDelete: "restrict",
    }),
    dilemmaSplit: jsonb("dilemma_split"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("world_situations_world_id_year_key").on(t.worldId, t.year),
    check("world_situations_year_positive", sql`${t.year} >= 1`),
  ],
);

/** One row per windfall that came. Written when its year resolves. */
export const windfalls = pgTable(
  "windfalls",
  {
    id: id(),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "restrict" }),
    year: integer("year").notNull(),
    type: text("type").notNull(),
    // The last year its effect applies to. The year it came, for one that happens at once.
    endsYear: integer("ends_year").notNull(),
  },
  (t) => [
    // A year that is run again cannot record the same windfall twice.
    unique("windfalls_world_id_year_type_key").on(t.worldId, t.year, t.type),
    check("windfalls_years_in_order", sql`${t.endsYear} >= ${t.year}`),
  ],
);

export const MODIFIER_SOURCE_NAMES = ["dilemma", "windfall", "cataclysm"] as const;

/**
 * Effects that last more than a year: what a dilemma's outcome, a windfall or a
 * cataclysm leaves behind. One applies from the year after `year` up to and
 * including `ends_year`; nothing counts down. See year/modifiers.ts in the rules.
 */
export const worldModifiers = pgTable(
  "world_modifiers",
  {
    id: id(),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "restrict" }),
    // The year it began.
    year: integer("year").notNull(),
    source: text("source").$type<(typeof MODIFIER_SOURCE_NAMES)[number]>().notNull(),
    type: text("type").notNull(),
    endsYear: integer("ends_year").notNull(),
    values: jsonb("values").notNull(),
  },
  (t) => [
    unique("world_modifiers_world_year_source_type_key").on(t.worldId, t.year, t.source, t.type),
    index("world_modifiers_world_id_ends_year_idx").on(t.worldId, t.endsYear),
    check("world_modifiers_source_valid", sql`${t.source} in (${inList(MODIFIER_SOURCE_NAMES)})`),
    check("world_modifiers_years_in_order", sql`${t.endsYear} >= ${t.year}`),
  ],
);

/**
 * A shared project: something the civilization builds together. Owned by the
 * part "Project definitions and tables". Public. Rows are never deleted: a
 * project lost to a cataclysm stays, as destroyed, with its roll of builders.
 * See docs/projects.md for every value of type and state.
 */
export const projects = pgTable(
  "projects",
  {
    id: id(),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "restrict" }),
    // For a project on another world. No foreign key yet: planets arrive with the Planets part.
    planetId: bigint("planet_id", { mode: "number" }),
    // Every project stands in exactly one region.
    regionId: bigint("region_id", { mode: "number" })
      .notNull()
      .references(() => regions.id, { onDelete: "restrict" }),
    type: text("type").$type<ProjectType>().notNull(),
    eraAvailable: integer("era_available").notNull(),
    labourRequired: doublePrecision("labour_required").notNull(),
    // Labour put in so far, from Build and from gold.
    progress: doublePrecision("progress").notNull().default(0),
    state: text("state").$type<ProjectState>().notNull().default("open"),
    completedYear: integer("completed_year"),
    // How much of its benefit it gives, from 0 to 1. Owned by "Project upkeep and destruction".
    strength: doublePrecision("strength").notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [
    // One standing project of a type in a region. A destroyed one does not
    // count, so the type can be built again. Colony ships are many.
    uniqueIndex("projects_world_type_region_standing_key")
      .on(t.worldId, t.type, t.regionId)
      .where(sql`${t.state} <> 'destroyed' and ${t.type} <> 'colony_ship'`),
    index("projects_world_id_idx").on(t.worldId),
    check("projects_type_valid", sql`${t.type} in (${inList(PROJECT_TYPES)})`),
    check("projects_state_valid", sql`${t.state} in (${inList(PROJECT_STATES)})`),
    check("projects_labour_required_positive", sql`${t.labourRequired} > 0`),
    check("projects_progress_not_negative", sql`${t.progress} >= 0`),
    check("projects_strength_valid", sql`${t.strength} >= 0 and ${t.strength} <= 1`),
  ],
);

/**
 * What one lineage put into one project in one year: labour from Build, gold
 * donated. Owned by the part "Project definitions and tables". The roll of
 * builders is these rows added up; totals are public, the year's row is not
 * shown while that year is still being lived.
 */
export const projectContributions = pgTable(
  "project_contributions",
  {
    id: id(),
    projectId: bigint("project_id", { mode: "number" })
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    lineageId: bigint("lineage_id", { mode: "number" })
      .notNull()
      .references(() => lineages.id, { onDelete: "restrict" }),
    labour: doublePrecision("labour").notNull().default(0),
    gold: integer("gold").notNull().default(0),
    year: integer("year").notNull(),
  },
  (t) => [
    // One row a lineage, project and year: a second gift that year adds to it.
    unique("project_contributions_project_lineage_year_key").on(t.projectId, t.lineageId, t.year),
    index("project_contributions_lineage_id_idx").on(t.lineageId),
    check("project_contributions_labour_not_negative", sql`${t.labour} >= 0`),
    check("project_contributions_gold_not_negative", sql`${t.gold} >= 0`),
    check("project_contributions_year_positive", sql`${t.year} >= 1`),
  ],
);

/**
 * The chronicle: the permanent public history of a world, a row an event.
 * Owned by the part "Chronicle writer and monuments". Public, and never
 * changed or deleted once written. `text` holds each lineage's name as it was
 * that year, so a later rename or a deleted account does not rewrite history;
 * `lineage_ids` is for linking. No row holds an action, a dilemma answer or gold.
 * docs/chronicle.md gives the shape of `data` for each kind.
 */
export const chronicleEntries = pgTable(
  "chronicle_entries",
  {
    id: id(),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "restrict" }),
    year: integer("year").notNull(),
    kind: text("kind").$type<ChronicleKind>().notNull(),
    // What the entry is about, unique within its year and kind.
    eventRef: text("event_ref").notNull(),
    text: text("text").notNull(),
    lineageIds: bigint("lineage_ids", { mode: "number" })
      .array()
      .notNull()
      .default(sql`'{}'::bigint[]`),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // A year run again writes each entry once.
    unique("chronicle_entries_world_year_kind_ref_key").on(t.worldId, t.year, t.kind, t.eventRef),
    index("chronicle_entries_world_id_year_idx").on(t.worldId, t.year, t.id),
    index("chronicle_entries_world_id_kind_idx").on(t.worldId, t.kind),
    check("chronicle_entries_kind_valid", sql`${t.kind} in (${inList(CHRONICLE_KINDS)})`),
    check("chronicle_entries_year_positive", sql`${t.year} >= 1`),
  ],
);

/**
 * A permanent memorial to an event that took more than the ruleset's share of
 * everyone alive, listing every lineage lost. Owned by the part "Chronicle
 * writer and monuments". Public.
 */
export const monuments = pgTable(
  "monuments",
  {
    id: id(),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "restrict" }),
    year: integer("year").notNull(),
    // The die-off or cataclysm it remembers: its chronicle entry's reference.
    eventRef: text("event_ref").notNull(),
    regionId: bigint("region_id", { mode: "number" })
      .notNull()
      .references(() => regions.id, { onDelete: "restrict" }),
    tollPct: doublePrecision("toll_pct").notNull(),
    lineageIds: bigint("lineage_ids", { mode: "number" })
      .array()
      .notNull()
      .default(sql`'{}'::bigint[]`),
    createdAt: createdAt(),
  },
  (t) => [
    unique("monuments_world_year_ref_key").on(t.worldId, t.year, t.eventRef),
    index("monuments_world_id_year_idx").on(t.worldId, t.year),
    check("monuments_toll_pct_valid", sql`${t.tollPct} > 0 and ${t.tollPct} <= 1`),
  ],
);

/**
 * The final record of a world that has ended. One row a world, written in the
 * transaction that closes it. Owned by the part "Hall of worlds". Public.
 */
export const worldArchives = pgTable(
  "world_archives",
  {
    id: id(),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "restrict" }),
    furthestEra: integer("furthest_era").notNull(),
    yearsLasted: integer("years_lasted").notNull(),
    // What finished it: the cause that took the most in its last year.
    cause: text("cause").notNull(),
    planetsSettled: integer("planets_settled").notNull().default(0),
    planetsAlive: integer("planets_alive").notNull().default(0),
    // Reached year 1000 with at least three planets alive, by the ruleset's figures.
    thousandYear: boolean("thousand_year").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    unique("world_archives_world_id_key").on(t.worldId),
    index("world_archives_years_lasted_idx").on(t.yearsLasted),
    check("world_archives_years_lasted_positive", sql`${t.yearsLasted} >= 1`),
    check(
      "world_archives_planets_valid",
      sql`${t.planetsSettled} >= 0 and ${t.planetsAlive} >= 0 and ${t.planetsAlive} <= ${t.planetsSettled}`,
    ),
  ],
);

/**
 * Who follows which lineage. Following only changes what the follower is told
 * in the live feed: it gives no access to anything that is not already public.
 * Owned by the part "Public lineage card and follow". Private to the follower.
 */
export const follows = pgTable(
  "follows",
  {
    id: id(),
    userId: bigint("user_id", { mode: "number" })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    lineageId: bigint("lineage_id", { mode: "number" })
      .notNull()
      .references(() => lineages.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("follows_user_id_lineage_id_key").on(t.userId, t.lineageId),
    index("follows_lineage_id_idx").on(t.lineageId),
  ],
);

/**
 * A player's report of a lineage, usually for its name. Read by the admin and
 * by nobody else. Owned by the part "Public lineage card and follow".
 */
export const lineageReports = pgTable(
  "lineage_reports",
  {
    id: id(),
    reporterUserId: bigint("reporter_user_id", { mode: "number" })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    lineageId: bigint("lineage_id", { mode: "number" })
      .notNull()
      .references(() => lineages.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    status: text("status").notNull().default("open"),
    createdAt: createdAt(),
  },
  (t) => [
    index("lineage_reports_reporter_created_idx").on(t.reporterUserId, t.createdAt),
    index("lineage_reports_status_idx").on(t.status),
    // One open report from one player about one lineage.
    uniqueIndex("lineage_reports_one_open_key")
      .on(t.reporterUserId, t.lineageId)
      .where(sql`${t.status} = 'open'`),
    check("lineage_reports_status_valid", sql`${t.status} in ('open', 'upheld', 'dismissed')`),
    check("lineage_reports_reason_length", sql`char_length(${t.reason}) between 1 and 500`),
  ],
);

/**
 * A guess made by someone waiting to be born, one a game year. A right guess
 * moves them up the line and changes nothing else. Owned by the part "Ancestor
 * predictions and foresight". Private to the one who made it.
 */
export const predictions = pgTable(
  "predictions",
  {
    id: id(),
    queueEntryId: bigint("queue_entry_id", { mode: "number" })
      .notNull()
      .references(() => queueEntries.id, { onDelete: "cascade" }),
    worldId: bigint("world_id", { mode: "number" })
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    // The game year it was made in, and the first year it is about.
    year: integer("year").notNull(),
    kind: text("kind").notNull(),
    answer: boolean("answer").notNull(),
    resolved: boolean("resolved").notNull().default(false),
    // Null until resolved.
    correct: boolean("correct"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("predictions_queue_entry_id_year_key").on(t.queueEntryId, t.year),
    index("predictions_open_idx")
      .on(t.worldId, t.year)
      .where(sql`not ${t.resolved}`),
    check(
      "predictions_kind_valid",
      sql`${t.kind} in ('die_off_this_year', 'era_advance_within_10')`,
    ),
    check("predictions_resolved_has_result", sql`${t.resolved} = (${t.correct} is not null)`),
  ],
);
