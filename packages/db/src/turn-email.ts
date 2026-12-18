import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { hashToken, newToken } from "./auth";
import type { Database } from "./client";
import { characters, lineages, turnEmails, users, worlds } from "./schema";

/**
 * The daily email's bookkeeping: who is due one, the token in its links, and
 * turning the emails off.
 *
 * What the email says is not decided here. This only makes sure each player
 * gets at most one for each year, however many servers are sending, and that a
 * link from an email can be traced back to the player and year it was sent for.
 */

export interface TurnEmailRecipient {
  /** The row that records this email. */
  id: number;
  userId: number;
  email: string;
  lineageName: string;
  /** The token for this email's links. Shown once, here: only its hash is kept. */
  token: string;
}

/** The active world's id and open year, or null when there is no world. */
export async function openYear(
  db: Database,
): Promise<{ worldId: number; number: number; year: number } | null> {
  const [world] = await db
    .select({ worldId: worlds.id, number: worlds.number, year: worlds.currentYear })
    .from(worlds)
    .where(eq(worlds.status, "active"))
    .limit(1);
  return world ?? null;
}

/**
 * Claims the next players who are due this year's email, up to `limit`.
 *
 * Due: a player with an address, who has not turned the emails off or deleted
 * their account, who has named a lineage that a person plays (never a
 * computer-run one), and who has no email recorded for this world and year.
 *
 * Claiming writes the record first. Two servers asking at once never get the
 * same player: the second one's insert finds the first one's row and skips it.
 */
export async function claimTurnEmails(
  db: Database,
  input: { worldId: number; year: number; limit: number },
): Promise<TurnEmailRecipient[]> {
  const due = await db
    .select({ userId: users.id, email: users.email, lineageName: lineages.name })
    .from(users)
    .innerJoin(lineages, eq(lineages.userId, users.id))
    .where(
      and(
        eq(users.reminderOptIn, true),
        isNull(users.deletedAt),
        sql`${users.email} is not null`,
        eq(lineages.isBot, false),
        isNull(lineages.retiredAt),
        sql`not exists (
          select 1 from ${turnEmails}
          where ${turnEmails.userId} = ${users.id}
            and ${turnEmails.worldId} = ${input.worldId}
            and ${turnEmails.year} = ${input.year}
        )`,
      ),
    )
    .orderBy(users.id)
    .limit(input.limit);

  const claimed: TurnEmailRecipient[] = [];
  for (const row of due) {
    const token = newToken();
    const [made] = await db
      .insert(turnEmails)
      .values({
        userId: row.userId,
        worldId: input.worldId,
        year: input.year,
        tokenHash: hashToken(token),
      })
      .onConflictDoNothing({
        target: [turnEmails.userId, turnEmails.worldId, turnEmails.year],
      })
      .returning({ id: turnEmails.id });
    // Another server claimed this one in the meantime.
    if (!made) continue;
    claimed.push({
      id: made.id,
      userId: row.userId,
      email: row.email!,
      lineageName: row.lineageName,
      token,
    });
  }
  return claimed;
}

/** Records whether each claimed email went out. A failed one is not tried again that year. */
export async function markTurnEmails(
  db: Database,
  ids: readonly number[],
  status: "sent" | "failed",
  at: Date,
): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(turnEmails)
    .set({ status, sentAt: status === "sent" ? at : null })
    .where(inArray(turnEmails.id, [...ids]));
}

/** Who an email's token belongs to, and the year it was sent for. Null for an unknown token. */
export async function findTurnEmail(
  db: Database,
  token: string,
): Promise<{ userId: number; worldId: number; year: number; lineageName: string | null } | null> {
  const [row] = await db
    .select({
      userId: turnEmails.userId,
      worldId: turnEmails.worldId,
      year: turnEmails.year,
      lineageName: lineages.name,
    })
    .from(turnEmails)
    .leftJoin(lineages, eq(lineages.userId, turnEmails.userId))
    .where(eq(turnEmails.tokenHash, hashToken(token)))
    .limit(1);
  return row ?? null;
}

/** Whether a player gets the daily email. Null when there is no such player. */
export async function reminderOptIn(db: Database, userId: number): Promise<boolean | null> {
  const [row] = await db
    .select({ optIn: users.reminderOptIn })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row?.optIn ?? null;
}

/** Turns a player's daily email on or off. */
export async function setReminderOptIn(
  db: Database,
  userId: number,
  optIn: boolean,
): Promise<void> {
  await db.update(users).set({ reminderOptIn: optIn }).where(eq(users.id, userId));
}

/** True when the player has a living character in the world. */
export async function hasLivingCharacter(
  db: Database,
  userId: number,
  worldId: number,
): Promise<boolean> {
  const [row] = await db
    .select({ id: characters.id })
    .from(characters)
    .innerJoin(lineages, eq(lineages.id, characters.lineageId))
    .where(
      and(
        eq(lineages.userId, userId),
        eq(characters.worldId, worldId),
        isNull(characters.diedYear),
      ),
    )
    .limit(1);
  return !!row;
}
