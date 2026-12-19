import { isOffensiveLineageName } from "@civ/config";
import { type Ruleset, botTarget, botsToAdd, rngFor } from "@civ/rules";
import { sql } from "drizzle-orm";
import { botNames } from "./bot-names";
import type { Database, Transaction } from "./client";

/**
 * Computer-run lineages: creating them, having them play, and removing them.
 *
 * Nothing here is ever sent to a player. A computer-run lineage has a user row
 * (every lineage needs one) with an address nothing can be delivered to and no
 * way to sign in.
 */

/** Recorded on a character that left because its lineage made room for a human. */
export const DEPARTED = "departed";

type Row = Record<string, unknown>;
const rowsOf = async <T extends Row>(tx: Transaction, query: ReturnType<typeof sql>) =>
  (await tx.execute(query)) as unknown as T[];

export interface BotCounts {
  /** Human lineages whose account still exists. */
  humans: number;
  /** Computer-run lineages still in the game. */
  bots: number;
}

export async function countLineages(tx: Transaction): Promise<BotCounts> {
  const [row] = await rowsOf<{ humans: number; bots: number }>(
    tx,
    sql`
      select
        (count(*) filter (where not l.is_bot and u.deleted_at is null))::int as humans,
        (count(*) filter (where l.is_bot and l.retired_at is null))::int as bots
      from lineages as l
      join users as u on u.id = l.user_id
    `,
  );
  return { humans: row?.humans ?? 0, bots: row?.bots ?? 0 };
}

/**
 * Takes `count` computer-run lineages out of the game at once. Those waiting in
 * the queue go first, since nobody can see them leave; then the living, newest
 * first, whose characters are gone from the world from this moment.
 */
export async function retireBots(
  tx: Transaction,
  input: { worldId: number; year: number; count: number; now: Date },
): Promise<number> {
  if (input.count <= 0) return 0;
  const chosen = await rowsOf<{ id: string }>(
    tx,
    sql`
      select l.id
      from lineages as l
      left join queue_entries as q on q.lineage_id = l.id and q.world_id = ${input.worldId}
      where l.is_bot and l.retired_at is null
      order by (q.id is null), l.id desc
      limit ${input.count}
      for update of l
    `,
  );
  if (chosen.length === 0) return 0;
  const ids = sql.join(
    chosen.map((row) => sql`${Number(row.id)}`),
    sql`, `,
  );
  await tx.execute(sql`delete from queue_entries where lineage_id in (${ids})`);
  await tx.execute(sql`
    update characters
    set died_year = greatest(${input.year}, born_year), cause_of_death = ${DEPARTED}
    where lineage_id in (${ids}) and died_year is null
  `);
  await tx.execute(sql`
    update lineages set retired_at = ${input.now.toISOString()}::timestamptz where id in (${ids})
  `);
  return chosen.length;
}

/** Creates `count` computer-run lineages and puts them at the back of the queue. */
export async function createBots(
  tx: Transaction,
  input: { worldId: number; seed: number; year: number; count: number; now: Date },
): Promise<number> {
  if (input.count <= 0) return 0;
  const existing = await rowsOf<{ name: string }>(
    tx,
    sql`select lower(name) as name from lineages`,
  );
  const names = botNames(
    rngFor(input.seed, input.year, "bot-names"),
    input.count,
    new Set(existing.map((row) => row.name)),
  );
  const now = input.now.toISOString();
  // One user and one lineage each, then a place in the queue, in three statements.
  await tx.execute(sql`
    with named as (
      select name, ordinality from jsonb_array_elements_text(${JSON.stringify(names)}::jsonb)
        with ordinality as listed(name, ordinality)
    ),
    made_users as (
      insert into users (email, reminder_opt_in, created_at)
      select 'lineage-' || gen_random_uuid() || '@bots.invalid', false, ${now}::timestamptz
      from named
      returning id
    ),
    numbered_users as (
      select id, row_number() over (order by id) as ordinality from made_users
    ),
    made_lineages as (
      insert into lineages (user_id, name, is_bot, created_at)
      select u.id, n.name, true, ${now}::timestamptz
      from named as n join numbered_users as u using (ordinality)
      returning id
    )
    insert into queue_entries (lineage_id, world_id, joined_at)
    select id, ${input.worldId}, ${now}::timestamptz from made_lineages
  `);
  return names.length;
}

export interface BotSync extends BotCounts {
  target: number;
  created: number;
  retired: number;
}

/**
 * Moves the number of computer-run lineages toward what the ruleset asks for
 * the number of humans now in the game: up by a few each year, down at once.
 * Run once a year, before the year resolves.
 */
export async function syncBots(
  tx: Transaction,
  input: { worldId: number; seed: number; year: number; ruleset: Ruleset; now: Date },
): Promise<BotSync> {
  const counts = await countLineages(tx);
  const target = botTarget(counts.humans, input.ruleset);
  // Added a few at a time; removed, when there are too many, at once.
  const created = await createBots(tx, {
    ...input,
    count: botsToAdd(counts.humans, counts.bots, input.ruleset),
  });
  const retired = await retireBots(tx, { ...input, count: counts.bots - target });
  return { ...counts, target, created, retired };
}

/**
 * Makes room for a human who has just joined: once humans and computer-run
 * lineages together exceed the most the ruleset allows, one of the latter leaves
 * at once. Below that, the yearly sync adds and removes them.
 */
export async function makeRoomForHuman(
  tx: Transaction,
  input: { worldId: number; year: number; ruleset: Ruleset; now: Date },
): Promise<number> {
  const { humans, bots } = await countLineages(tx);
  const over = humans + bots - input.ruleset.bots.maxTotal;
  return retireBots(tx, { ...input, count: Math.min(over, bots) });
}

/**
 * Has every living computer-run character play a living human's turn for the
 * year: the same action, target and dilemma answer, and no turn at all if that
 * human submitted none. Who follows whom is drawn afresh each year from the
 * world's seed, so the same year always plays the same way.
 *
 * With no human alive there is nobody to follow: they submit nothing and play
 * their default, as a missed turn does.
 */
export async function playBotTurns(
  tx: Transaction,
  input: { worldId: number; seed: number; year: number },
): Promise<{ bots: number; submitted: number }> {
  const living = await rowsOf<{ id: string; is_bot: boolean }>(
    tx,
    sql`
      select c.id, l.is_bot
      from characters as c
      join lineages as l on l.id = c.lineage_id
      where c.world_id = ${input.worldId} and c.died_year is null
      order by c.id
    `,
  );
  const bots = living.filter((row) => row.is_bot).map((row) => Number(row.id));
  const humans = living.filter((row) => !row.is_bot).map((row) => Number(row.id));
  if (bots.length === 0) return { bots: 0, submitted: 0 };

  // Whatever was written for them before is replaced: a year resolved again
  // follows the humans' turns as they stand now.
  const botIds = JSON.stringify(bots);
  await tx.execute(sql`
    delete from actions
    where year = ${input.year}
      and character_id in (select value::bigint from jsonb_array_elements_text(${botIds}::jsonb))
  `);
  if (humans.length === 0) return { bots: bots.length, submitted: 0 };

  const pairs = bots.map((bot) => ({
    bot,
    human: humans[rngFor(input.seed, input.year, `bot-follows.${bot}`).int(0, humans.length - 1)]!,
  }));
  const written = await rowsOf<{ id: string }>(
    tx,
    sql`
      insert into actions
        (character_id, year, action_type, dilemma_answer, target_project_id, target_region_id,
         target_skill_id, learn_mode, submitted_at, updated_at)
      select pair.bot, a.year, a.action_type, a.dilemma_answer, a.target_project_id,
        a.target_region_id, a.target_skill_id, a.learn_mode, a.submitted_at, a.updated_at
      from jsonb_to_recordset(${JSON.stringify(pairs)}::jsonb) as pair(bot bigint, human bigint)
      join actions as a on a.character_id = pair.human and a.year = ${input.year}
      returning id
    `,
  );
  if (written.length > 0) {
    await tx.execute(sql`
      update characters set last_action_year = ${input.year}
      where id in (select character_id from actions where year = ${input.year})
        and id in (select value::bigint from jsonb_array_elements_text(${botIds}::jsonb))
    `);
  }
  return { bots: bots.length, submitted: written.length };
}

/**
 * Gives a new name to any computer-run lineage whose name the family-safe
 * filter would now refuse. Their names are put together from syllables and
 * were made before the filter existed. Run on every deploy; it does nothing
 * once they are all clean. Players' names are never touched.
 */
export async function renameOffensiveBots(db: Database): Promise<number> {
  return db.transaction(async (tx) => {
    const all = await rowsOf<{ id: string; name: string; is_bot: boolean }>(
      tx,
      sql`select id, name, is_bot from lineages`,
    );
    const bad = all.filter((row) => row.is_bot && isOffensiveLineageName(row.name));
    if (bad.length === 0) return 0;
    const taken = new Set(all.map((row) => row.name.toLowerCase()));
    // Any fixed seed will do: the names only have to be new and clean.
    const fresh = botNames(rngFor(bad.length, all.length, "bot-renames"), bad.length, taken);
    for (const [index, row] of bad.entries()) {
      await tx.execute(
        sql`update lineages set name = ${fresh[index]!} where id = ${Number(row.id)}`,
      );
    }
    return bad.length;
  });
}
