import { type Ruleset, isOpenForBirth, populationCap } from "@civ/rules";
import { and, asc, count, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "./client";
import { characters, lineages, queueEntries, regions, worlds } from "./schema";
import { peakLiving } from "./world";
import { takeResolverLock } from "./year";

export type BornNowResult =
  /** A new character, playing the current year. */
  | { status: "born"; characterId: number; year: number }
  /** Not in the queue: already living, or never named a lineage. */
  | { status: "not_queued" }
  /** The world is big enough that newcomers wait for the yearly births. */
  | { status: "closed" }
  /** No active world, or it has no discovered land to be born into. */
  | { status: "no_world" };

/**
 * Births a queued lineage now, without waiting for midnight, while the world is
 * young: it has never had `births.openBelow` alive at once, and has fewer now. New players and players whose
 * character died both come through here.
 *
 * The newborn counts as born at the last midnight, exactly like that night's
 * births: the same age, the same first turn (the current year), and the same
 * childhood. It takes the resolver's lock first, so it can never cross a
 * midnight resolution, and two people born at once cannot both take the last
 * place under the limit.
 */
export async function bornNow(
  db: Database,
  input: { lineageId: number; ruleset: Ruleset; now: Date },
): Promise<BornNowResult> {
  const [active] = await db
    .select({ id: worlds.id })
    .from(worlds)
    .where(eq(worlds.status, "active"))
    .limit(1);
  if (!active) return { status: "no_world" };

  return db.transaction(async (tx) => {
    await takeResolverLock(tx, active.id);
    const [world] = await tx
      .select({ id: worlds.id, status: worlds.status, year: worlds.currentYear, era: worlds.era })
      .from(worlds)
      .where(eq(worlds.id, active.id))
      .for("update");
    if (!world || world.status !== "active") return { status: "no_world" as const };

    const [entry] = await tx
      .select({ id: queueEntries.id })
      .from(queueEntries)
      .where(and(eq(queueEntries.worldId, world.id), eq(queueEntries.lineageId, input.lineageId)))
      .limit(1);
    if (!entry) return { status: "not_queued" as const };

    const [living] = await tx
      .select({ count: count() })
      .from(characters)
      .where(and(eq(characters.worldId, world.id), isNull(characters.diedYear)));
    const open = isOpenForBirth(
      {
        living: living?.count ?? 0,
        cap: populationCap(input.ruleset, world.era),
        peakLiving: await peakLiving(tx, world.id),
      },
      input.ruleset,
    );
    if (!open) return { status: "closed" as const };

    // The homeland: the first discovered region, as in the yearly births.
    const [homeland] = await tx
      .select({ id: regions.id })
      .from(regions)
      .where(and(eq(regions.worldId, world.id), eq(regions.discovered, true)))
      .orderBy(asc(regions.id))
      .limit(1);
    if (!homeland) return { status: "no_world" as const };

    // Born at the last midnight; in a world's very first year, there was none.
    const bornYear = Math.max(1, world.year - 1);
    const [character] = await tx
      .insert(characters)
      .values({
        lineageId: input.lineageId,
        worldId: world.id,
        regionId: homeland.id,
        bornYear,
        learnFromYear: bornYear + input.ruleset.births.childhoodYears,
        gold: 0,
        defaultAction: input.ruleset.turn.defaultAction,
        createdAt: input.now,
      })
      .returning({ id: characters.id });
    await tx.delete(queueEntries).where(eq(queueEntries.id, entry.id));
    await tx
      .update(lineages)
      .set({ lives: sql`${lineages.lives} + 1` })
      .where(eq(lineages.id, input.lineageId));

    return { status: "born" as const, characterId: character!.id, year: world.year };
  });
}
