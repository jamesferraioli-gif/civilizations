import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { Ruleset } from "@civ/rules";
import { makeRoomForHuman } from "./bots";
import type { Database } from "./client";
import { characters, lineages, queueEntries, worlds } from "./schema";

/**
 * Data access for lineages. The `lineages` row is the only place a lineage's
 * name is stored; everything that shows a name reads it from there.
 */

export type CreateLineageResult =
  | { status: "created"; lineage: { id: number; name: string }; queuePosition: number }
  /** Another lineage has this name, ignoring upper and lower case. */
  | { status: "name_taken" }
  /** This user has already named their lineage. */
  | { status: "already_named" }
  /** There is no active world to queue for. Nothing was created. */
  | { status: "no_active_world" };

/** The name of a unique rule a failed insert broke, or null for any other error. */
function uniqueViolation(error: unknown): string | null {
  for (let current = error, depth = 0; current && depth < 5; depth++) {
    const candidate = current as { code?: unknown; constraint_name?: unknown; cause?: unknown };
    if (candidate.code === "23505") {
      return typeof candidate.constraint_name === "string" ? candidate.constraint_name : "";
    }
    current = candidate.cause;
  }
  return null;
}

class NoActiveWorld extends Error {}

/**
 * Names a user's lineage and puts it at the back of the active world's queue.
 *
 * Both rows are written in one transaction, so a player never ends up with a name
 * and no place in the queue. Whether a name is free is decided by the database's
 * unique index when the row is inserted, not by looking first: two people asking
 * for the same name at the same moment cannot both get it.
 *
 * `name` must already be validated and tidied.
 */
export async function createLineage(
  db: Database,
  input: {
    userId: number;
    name: string;
    now: Date;
    /** The active ruleset. Without it, no computer-run lineage makes room. */
    ruleset?: Ruleset;
  },
): Promise<CreateLineageResult> {
  // A friendlier answer for the common case. The unique rule on user_id below
  // still decides if two requests from one user arrive together.
  if (await findLineageForUser(db, input.userId)) return { status: "already_named" };

  try {
    return await db.transaction(async (tx) => {
      const [lineage] = await tx
        .insert(lineages)
        .values({ userId: input.userId, name: input.name, createdAt: input.now })
        .returning({ id: lineages.id, name: lineages.name });

      const [world] = await tx
        .select({ id: worlds.id, year: worlds.currentYear })
        .from(worlds)
        .where(eq(worlds.status, "active"))
        .limit(1);
      if (!world) throw new NoActiveWorld();

      const [entry] = await tx
        .insert(queueEntries)
        .values({ lineageId: lineage!.id, worldId: world.id, joinedAt: input.now })
        .returning({ id: queueEntries.id, joinedAt: queueEntries.joinedAt });

      // First in, first out: by joining time, then by id for the same instant.
      const [ahead] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(queueEntries)
        .innerJoin(lineages, eq(lineages.id, queueEntries.lineageId))
        .where(
          and(
            eq(queueEntries.worldId, world.id),
            // Humans go before computer-run lineages, so only humans are ahead.
            eq(lineages.isBot, false),
            or(
              lt(queueEntries.joinedAt, entry!.joinedAt),
              and(eq(queueEntries.joinedAt, entry!.joinedAt), lt(queueEntries.id, entry!.id)),
            ),
          ),
        );

      // Past the most the world holds, a computer-run lineage leaves at once.
      if (input.ruleset) {
        await makeRoomForHuman(tx, {
          worldId: world.id,
          year: world.year,
          ruleset: input.ruleset,
          now: input.now,
        });
      }

      return {
        status: "created" as const,
        lineage: lineage!,
        queuePosition: (ahead?.count ?? 0) + 1,
      };
    });
  } catch (error) {
    if (error instanceof NoActiveWorld) return { status: "no_active_world" };
    const constraint = uniqueViolation(error);
    if (constraint === "lineages_name_lower_key") return { status: "name_taken" };
    if (constraint === "lineages_user_id_key") return { status: "already_named" };
    throw error;
  }
}

export async function findLineageForUser(
  db: Database,
  userId: number,
): Promise<{ id: number; name: string } | null> {
  const [row] = await db
    .select({ id: lineages.id, name: lineages.name })
    .from(lineages)
    .where(eq(lineages.userId, userId))
    .limit(1);
  return row ?? null;
}

/**
 * Where a player's own character is: their lineage, and the region its living
 * character is in. The region is null when they have no living character in
 * the active world. For taking the world view's camera to them.
 */
export async function findWhereabouts(
  db: Database,
  userId: number,
): Promise<{ lineageId: number; name: string; regionId: number | null } | null> {
  const lineage = await findLineageForUser(db, userId);
  if (!lineage) return null;
  const [living] = await db
    .select({ regionId: characters.regionId })
    .from(characters)
    .innerJoin(worlds, eq(worlds.id, characters.worldId))
    .where(
      and(
        eq(characters.lineageId, lineage.id),
        isNull(characters.diedYear),
        eq(worlds.status, "active"),
      ),
    )
    .limit(1);
  return { lineageId: lineage.id, name: lineage.name, regionId: living?.regionId ?? null };
}
