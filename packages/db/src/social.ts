import { and, eq, gte, isNull, sql } from "drizzle-orm";
import type { Database, Executor } from "./client";
import { follows, lineageReports, lineages } from "./schema";

/**
 * Following and reporting a lineage. Following only changes what the follower
 * is told in the live feed. A report is read by the admin and nobody else.
 */

export type FollowResult =
  | { status: "ok" }
  | { status: "not_found" }
  /** Nobody follows their own lineage. */
  | { status: "own" };

async function target(
  db: Executor,
  lineageId: number,
): Promise<{ id: number; userId: number } | null> {
  const [lineage] = await db
    .select({ id: lineages.id, userId: lineages.userId })
    .from(lineages)
    .where(and(eq(lineages.id, lineageId), isNull(lineages.retiredAt)))
    .limit(1);
  return lineage ?? null;
}

/** Follows a lineage. Following one already followed changes nothing. */
export async function followLineage(
  db: Database,
  input: { userId: number; lineageId: number },
): Promise<FollowResult> {
  const lineage = await target(db, input.lineageId);
  if (!lineage) return { status: "not_found" };
  if (lineage.userId === input.userId) return { status: "own" };
  await db
    .insert(follows)
    .values({ userId: input.userId, lineageId: input.lineageId })
    .onConflictDoNothing();
  return { status: "ok" };
}

/** Stops following. Unfollowing one not followed changes nothing. */
export async function unfollowLineage(
  db: Database,
  input: { userId: number; lineageId: number },
): Promise<void> {
  await db
    .delete(follows)
    .where(and(eq(follows.userId, input.userId), eq(follows.lineageId, input.lineageId)));
}

export async function isFollowing(
  db: Executor,
  input: { userId: number; lineageId: number },
): Promise<boolean> {
  const [row] = await db
    .select({ id: follows.id })
    .from(follows)
    .where(and(eq(follows.userId, input.userId), eq(follows.lineageId, input.lineageId)))
    .limit(1);
  return row !== undefined;
}

/** The lineages a user follows. */
export async function loadFollowedIds(db: Executor, userId: number): Promise<number[]> {
  const found = await db
    .select({ lineageId: follows.lineageId })
    .from(follows)
    .where(eq(follows.userId, userId));
  return found.map((row) => row.lineageId);
}

/** The lineage a user owns, if any. */
export async function ownLineageId(db: Executor, userId: number): Promise<number | null> {
  const [lineage] = await db
    .select({ id: lineages.id })
    .from(lineages)
    .where(eq(lineages.userId, userId))
    .limit(1);
  return lineage?.id ?? null;
}

export interface ReportView {
  id: number;
  status: string;
  createdAt: Date;
}

export type ReportResult =
  | { status: "ok"; report: ReportView }
  /** This player already has an open report about this lineage. */
  | { status: "exists"; report: ReportView }
  | { status: "not_found" }
  | { status: "own" }
  | { status: "too_many" };

/**
 * Reports a lineage. A second report while the first is still open returns the
 * first. More than `maxPerHour` reports in an hour are refused.
 */
export async function reportLineage(
  db: Database,
  input: { userId: number; lineageId: number; reason: string; now: Date; maxPerHour: number },
): Promise<ReportResult> {
  const lineage = await target(db, input.lineageId);
  if (!lineage) return { status: "not_found" };
  if (lineage.userId === input.userId) return { status: "own" };

  const shape = {
    id: lineageReports.id,
    status: lineageReports.status,
    createdAt: lineageReports.createdAt,
  };
  const open = and(
    eq(lineageReports.reporterUserId, input.userId),
    eq(lineageReports.lineageId, input.lineageId),
    eq(lineageReports.status, "open"),
  );
  const [existing] = await db.select(shape).from(lineageReports).where(open).limit(1);
  if (existing) return { status: "exists", report: existing };

  const hourAgo = new Date(input.now.getTime() - 60 * 60 * 1000);
  const [recent] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(lineageReports)
    .where(
      and(eq(lineageReports.reporterUserId, input.userId), gte(lineageReports.createdAt, hourAgo)),
    );
  if ((recent?.count ?? 0) >= input.maxPerHour) return { status: "too_many" };

  const [made] = await db
    .insert(lineageReports)
    .values({
      reporterUserId: input.userId,
      lineageId: input.lineageId,
      reason: input.reason,
      createdAt: input.now,
    })
    .onConflictDoNothing()
    .returning(shape);
  if (made) return { status: "ok", report: made };
  // Two at once: the other one won, and is the open report.
  const [winner] = await db.select(shape).from(lineageReports).where(open).limit(1);
  return { status: "exists", report: winner! };
}

export interface FollowedRecord {
  lineageId: number;
  name: string;
  /** How long the present life has lasted. */
  years: number;
  regionId: number;
  regionName: string;
  skill: string | null;
  skillLevel: number | null;
  lives: number;
  longestLife: number;
}

/**
 * The public record of each of these lineages that is living now. Exactly what
 * the public card shows, for telling a follower how the year left them.
 */
export async function loadFollowedRecords(
  db: Executor,
  lineageIds: number[],
): Promise<FollowedRecord[]> {
  if (lineageIds.length === 0) return [];
  const found = (await db.execute(sql`
    select l.id, l.name, greatest(w.current_year - c.born_year, 0)::int as years, c.region_id,
      r.name as region_name, s.name as skill, c.skill_level, l.lives, l.longest_life
    from lineages as l
    join characters as c on c.lineage_id = l.id and c.died_year is null
    join worlds as w on w.id = c.world_id and w.status = 'active'
    join regions as r on r.id = c.region_id
    left join skills as s on s.id = c.skill_id
    where l.retired_at is null and l.id in (${sql.join(
      lineageIds.map((id) => sql`${id}`),
      sql`, `,
    )})
    order by l.id
  `)) as unknown as {
    id: string;
    name: string;
    years: number;
    region_id: string;
    region_name: string;
    skill: string | null;
    skill_level: number;
    lives: number;
    longest_life: number;
  }[];
  return found.map((row) => ({
    lineageId: Number(row.id),
    name: row.name,
    years: row.years,
    regionId: Number(row.region_id),
    regionName: row.region_name,
    skill: row.skill,
    skillLevel: row.skill ? row.skill_level : null,
    lives: row.lives,
    longestLife: row.longest_life,
  }));
}
