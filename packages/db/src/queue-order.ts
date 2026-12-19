import { sql } from "drizzle-orm";
import type { Executor } from "./client";

/**
 * The line for a world, in the order people will be born.
 *
 * Everyone stands where they joined: humans before computer-run lineages, then
 * first in, first out. Each place of foresight then moves its holder past one
 * person ahead. With no foresight anywhere this is exactly first in, first out.
 * `queueOrder` in the rules package is the same order, written for a list.
 */
export const queueLineSql = (worldId: number) => sql`
  select line.id, line.lineage_id, line.foresight,
    row_number() over (
      order by line.place - line.foresight, (line.foresight = 0), line.place
    )::int as position
  from (
    select q.id, q.lineage_id, q.foresight,
      row_number() over (order by l.is_bot, q.joined_at, q.id) - 1 as place
    from queue_entries as q
    join lineages as l on l.id = q.lineage_id
    where q.world_id = ${worldId}
  ) as line
`;

export interface QueuePlace {
  id: number;
  lineageId: number;
  foresight: number;
  /** 1 is the front of the line. */
  position: number;
}

/** Everyone waiting for a world, front of the line first. */
export async function loadQueueLine(db: Executor, worldId: number): Promise<QueuePlace[]> {
  const found = (await db.execute(
    sql`select * from (${queueLineSql(worldId)}) as ordered order by position`,
  )) as unknown as { id: string; lineage_id: string; foresight: number; position: number }[];
  return found.map((row) => ({
    id: Number(row.id),
    lineageId: Number(row.lineage_id),
    foresight: row.foresight,
    position: row.position,
  }));
}

/** One lineage's place in a world's line, counted from 1. Null when it is not waiting. */
export async function queuePosition(
  db: Executor,
  worldId: number,
  lineageId: number,
): Promise<number | null> {
  const found = (await db.execute(
    sql`select position from (${queueLineSql(worldId)}) as ordered where lineage_id = ${lineageId}`,
  )) as unknown as { position: number }[];
  return found[0]?.position ?? null;
}
