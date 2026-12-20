import { sql } from "drizzle-orm";
import type { Executor } from "./client";

/**
 * The line for a world, in the order people will be born.
 *
 * Everyone stands where they joined: humans before computer-run lineages, then
 * first in, first out. Foresight then moves its holder up by its share of the
 * line, rounded but never to nothing. With no foresight anywhere this is exactly
 * first in, first out. `queueOrder` and `placesFor` in the rules package are the
 * same order and the same arithmetic, written for a list.
 */
export const queueLineSql = (worldId: number) => sql`
  select line.id, line.lineage_id, line.foresight, line.places,
    row_number() over (
      order by line.place - line.places, (line.foresight = 0), line.place
    )::int as position
  from (
    select q.id, q.lineage_id, q.foresight,
      row_number() over (order by l.is_bot, q.joined_at, q.id) - 1 as place,
      case
        when q.foresight > 0
          then greatest(1, round(q.foresight * count(*) over ()))::int
        else 0
      end as places
    from queue_entries as q
    join lineages as l on l.id = q.lineage_id
    where q.world_id = ${worldId}
  ) as line
`;

export interface QueuePlace {
  id: number;
  lineageId: number;
  /** The share of the line earned by right guesses. */
  foresight: number;
  /** What that share is worth in places against the line as it stands. */
  places: number;
  /** 1 is the front of the line. */
  position: number;
}

/** Everyone waiting for a world, front of the line first. */
export async function loadQueueLine(db: Executor, worldId: number): Promise<QueuePlace[]> {
  const found = (await db.execute(
    sql`select * from (${queueLineSql(worldId)}) as ordered order by position`,
  )) as unknown as {
    id: string;
    lineage_id: string;
    foresight: number;
    places: number;
    position: number;
  }[];
  return found.map((row) => ({
    id: Number(row.id),
    lineageId: Number(row.lineage_id),
    foresight: row.foresight,
    places: row.places,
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
