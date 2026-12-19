import { isOffensiveLineageName } from "@civ/config";
import { sql } from "drizzle-orm";
import type { Database } from "./client";

/**
 * Everything the admin window shows, in one read. For the owner only: it tells
 * people from computer-run lineages, which nothing a player can see ever does.
 * It holds counts and lineage names, never an email address.
 */
export interface AdminStats {
  generatedAt: string;
  world: {
    number: number;
    year: number;
    era: number;
    stability: number;
    knowledge: number;
    living: number;
    /** When the last year finished resolving. Null before the first. */
    lastResolvedAt: string | null;
    lastYear: { year: number; births: number; deaths: number } | null;
  } | null;
  humans: {
    /** Accounts that exist: signed in at least once and not deleted. */
    accounts: number;
    /** Of those, how many have named a lineage. */
    named: number;
    living: number;
    waiting: number;
    /** Signed in but never named a lineage. */
    unnamed: number;
    newLastDay: number;
    newLastWeek: number;
    deleted: number;
    emailsOff: number;
  };
  bots: { active: number; living: number; waiting: number; retired: number };
  turns: {
    /** The year being lived now: who has chosen so far. */
    thisYear: { year: number; eligible: number; submitted: number } | null;
    /** Resolved years, newest first. Skipped means the default action was played. */
    recent: { year: number; eligible: number; submitted: number; skipped: number }[];
    /** Living people by how many turns in a row they have missed. */
    idle: { one: number; three: number; seven: number };
  };
  /** The daily email for the year being lived now. */
  emails: { year: number; sent: number; failed: number; pending: number } | null;
  /** People's lineage names the family-safe filter would refuse today. */
  flaggedNames: string[]; /** Reports players have sent that nobody has dealt with, most-reported lineage first. */
  reports: { open: number; lineages: { name: string; reports: number; reasons: string[] }[] };
}

const RECENT_YEARS = 7;
const FLAGGED_LIMIT = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

type Row = Record<string, unknown>;
const rows = async <T extends Row>(db: Database, query: ReturnType<typeof sql>) =>
  (await db.execute(query)) as unknown as T[];
const n = (value: unknown) => Number(value ?? 0);

export async function loadAdminStats(db: Database, now: Date): Promise<AdminStats> {
  const dayAgo = new Date(now.getTime() - DAY_MS).toISOString();
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS).toISOString();

  const [world] = await rows(
    db,
    sql`
      select w.id, w.number, w.current_year, w.era, w.stability, w.knowledge,
        (select count(*) from characters c where c.world_id = w.id and c.died_year is null) as living
      from worlds as w where w.status = 'active' order by w.id desc limit 1
    `,
  );
  const worldId = world ? n(world.id) : null;
  const year = world ? n(world.current_year) : null;

  // People: an account is a person's when it has no lineage yet, or its lineage is not computer-run.
  const [people] = await rows(
    db,
    sql`
      select
        count(*) filter (where u.deleted_at is null) as accounts,
        count(*) filter (where u.deleted_at is null and l.id is not null) as named,
        count(*) filter (where u.deleted_at is null and l.id is null) as unnamed,
        count(*) filter (where u.deleted_at is null and u.created_at >= ${dayAgo}::timestamptz) as new_day,
        count(*) filter (where u.deleted_at is null and u.created_at >= ${weekAgo}::timestamptz) as new_week,
        count(*) filter (where u.deleted_at is not null) as deleted,
        count(*) filter (where u.deleted_at is null and not u.reminder_opt_in) as emails_off
      from users as u
      left join lineages as l on l.user_id = u.id
      where l.id is null or not l.is_bot
    `,
  );

  // Where each kind of lineage is right now, in the active world.
  const places = await rows(
    db,
    sql`
      select l.is_bot,
        count(*) filter (where l.retired_at is null) as active,
        count(*) filter (where l.retired_at is not null) as retired,
        count(*) filter (where l.retired_at is null and exists (
          select 1 from characters c
          where c.lineage_id = l.id and c.world_id = ${worldId} and c.died_year is null
        )) as living,
        count(*) filter (where l.retired_at is null and exists (
          select 1 from queue_entries q where q.lineage_id = l.id and q.world_id = ${worldId}
        )) as waiting
      from lineages as l
      group by l.is_bot
    `,
  );
  const human = places.find((row) => row.is_bot === false);
  const bot = places.find((row) => row.is_bot === true);

  // Turns: a person alive in a year either chose (a row in actions) or played their default.
  const first = year === null ? 1 : Math.max(1, year - RECENT_YEARS);
  const turns =
    worldId === null || year === null
      ? []
      : await rows(
          db,
          sql`
            select y.year,
              count(c.id) as eligible,
              count(a.id) as submitted
            from generate_series(${first}::int, ${year}::int) as y(year)
            left join characters as c
              on c.world_id = ${worldId}
              and c.born_year <= y.year
              and (c.died_year is null or c.died_year >= y.year)
              and exists (select 1 from lineages l where l.id = c.lineage_id and not l.is_bot)
            left join actions as a on a.character_id = c.id and a.year = y.year
            group by y.year
            order by y.year desc
          `,
        );
  const byYear = turns.map((row) => ({
    year: n(row.year),
    eligible: n(row.eligible),
    submitted: n(row.submitted),
  }));
  const current = byYear.find((row) => row.year === year) ?? null;

  const [idle] = await rows(
    db,
    sql`
      select
        count(*) filter (where c.missed_turns >= 1) as one,
        count(*) filter (where c.missed_turns >= 3) as three,
        count(*) filter (where c.missed_turns >= 7) as seven
      from characters as c
      join lineages as l on l.id = c.lineage_id and not l.is_bot
      where c.world_id = ${worldId} and c.died_year is null
    `,
  );

  const [resolved] = await rows(
    db,
    sql`
      select year, resolved_at, summary->'population' as population
      from year_results where world_id = ${worldId} order by year desc limit 1
    `,
  );
  const population = (resolved?.population ?? null) as { births?: number; deaths?: number } | null;

  const [emails] = await rows(
    db,
    sql`
      select
        count(*) filter (where status = 'sent') as sent,
        count(*) filter (where status = 'failed') as failed,
        count(*) filter (where status = 'pending') as pending
      from turn_emails where world_id = ${worldId} and year = ${year}
    `,
  );

  const names = await rows(
    db,
    sql`select name from lineages where not is_bot and retired_at is null order by id`,
  );
  const flaggedNames = names
    .map((row) => String(row.name))
    .filter((name) => isOffensiveLineageName(name))
    .slice(0, FLAGGED_LIMIT);

  const reported = await rows<{ name: string; reports: number; reasons: string[] }>(
    db,
    sql`
      select l.name, count(*)::int as reports,
        (array_agg(r.reason order by r.created_at desc))[1:3] as reasons
      from lineage_reports as r
      join lineages as l on l.id = r.lineage_id
      where r.status = 'open'
      group by l.id, l.name
      order by reports desc, l.id
      limit ${FLAGGED_LIMIT}
    `,
  );
  const [openReports] = await rows<{ open: number }>(
    db,
    sql`select count(*)::int as open from lineage_reports where status = 'open'`,
  );

  return {
    generatedAt: now.toISOString(),
    world: world
      ? {
          number: n(world.number),
          year: n(world.current_year),
          era: n(world.era),
          stability: Math.round(n(world.stability)),
          knowledge: n(world.knowledge),
          living: n(world.living),
          lastResolvedAt: resolved?.resolved_at
            ? new Date(resolved.resolved_at as string).toISOString()
            : null,
          lastYear: resolved
            ? {
                year: n(resolved.year),
                births: n(population?.births),
                deaths: n(population?.deaths),
              }
            : null,
        }
      : null,
    humans: {
      accounts: n(people?.accounts),
      named: n(people?.named),
      living: n(human?.living),
      waiting: n(human?.waiting),
      unnamed: n(people?.unnamed),
      newLastDay: n(people?.new_day),
      newLastWeek: n(people?.new_week),
      deleted: n(people?.deleted),
      emailsOff: n(people?.emails_off),
    },
    bots: {
      active: n(bot?.active),
      living: n(bot?.living),
      waiting: n(bot?.waiting),
      retired: n(bot?.retired),
    },
    turns: {
      thisYear: current,
      recent: byYear
        .filter((row) => row.year !== year)
        .map((row) => ({ ...row, skipped: row.eligible - row.submitted })),
      idle: { one: n(idle?.one), three: n(idle?.three), seven: n(idle?.seven) },
    },
    emails:
      year === null
        ? null
        : { year, sent: n(emails?.sent), failed: n(emails?.failed), pending: n(emails?.pending) },
    flaggedNames,
    reports: {
      open: n(openReports?.open),
      lineages: reported.map((row) => ({
        name: row.name,
        reports: n(row.reports),
        reasons: row.reasons ?? [],
      })),
    },
  };
}
