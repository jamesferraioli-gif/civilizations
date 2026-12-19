import { eq, sql } from "drizzle-orm";
import { DEPARTED } from "./bots";
import type { Database } from "./client";
import { lineages, magicLinkTokens, sessions, turnEmails, users } from "./schema";

/** The name a deleted account's lineage is left with. A player cannot type the "#". */
export const departedName = (lineageId: number) => `Departed #${lineageId}`;

export type DeleteAccountResult = { status: "deleted" } | { status: "not_found" };

/**
 * Deletes a player's account, for good.
 *
 * What goes: the email address, the Google link, every session, every emailed
 * link and code, and the lineage's name (the one thing a player writes, and so
 * the one thing that could be personal). The player's living character leaves
 * the world at once and they leave the queue.
 *
 * What stays, with no way back to the person: the account row, emptied and
 * marked deleted, and the lineage's past lives and moves under a placeholder
 * name, so the world's history and counts still add up. The lineage is retired:
 * it is not listed, searched or shown anywhere.
 *
 * The same email address can sign up again afterwards. It gets a new account
 * and a new lineage; nothing carries over.
 */
export async function deleteAccount(
  db: Database,
  input: { userId: number; now: Date },
): Promise<DeleteAccountResult> {
  return db.transaction(async (tx) => {
    const [user] = await tx
      .select({ id: users.id, email: users.email, deletedAt: users.deletedAt })
      .from(users)
      .where(eq(users.id, input.userId))
      .for("update");
    if (!user || user.deletedAt) return { status: "not_found" };

    const [lineage] = await tx
      .select({ id: lineages.id })
      .from(lineages)
      .where(eq(lineages.userId, user.id))
      .for("update");
    if (lineage) {
      await tx.execute(sql`delete from queue_entries where lineage_id = ${lineage.id}`);
      await tx.execute(sql`
        update characters as c
        set died_year = greatest(w.current_year, c.born_year), cause_of_death = ${DEPARTED}
        from worlds as w
        where w.id = c.world_id and c.lineage_id = ${lineage.id} and c.died_year is null
      `);
      await tx
        .update(lineages)
        .set({ name: departedName(lineage.id), retiredAt: input.now })
        .where(eq(lineages.id, lineage.id));
    }

    // Who they followed and what they reported was theirs alone.
    await tx.execute(sql`delete from follows where user_id = ${user.id}`);
    await tx.execute(sql`delete from lineage_reports where reporter_user_id = ${user.id}`);
    if (lineage) await tx.execute(sql`delete from follows where lineage_id = ${lineage.id}`);
    await tx.delete(sessions).where(eq(sessions.userId, user.id));
    await tx.delete(turnEmails).where(eq(turnEmails.userId, user.id));
    if (user.email) {
      await tx
        .delete(magicLinkTokens)
        .where(sql`lower(${magicLinkTokens.email}) = lower(${user.email})`);
    }
    await tx
      .update(users)
      .set({ email: null, googleId: null, reminderOptIn: false, deletedAt: input.now })
      .where(eq(users.id, user.id));
    return { status: "deleted" };
  });
}

/** Records that the account holder confirmed they are old enough and accepted the terms. */
export async function confirmAge(db: Database, userId: number, now: Date): Promise<void> {
  await db
    .update(users)
    .set({ ageConfirmedAt: now })
    .where(sql`${users.id} = ${userId} and ${users.ageConfirmedAt} is null`);
}
