import { createHash, randomBytes, randomInt } from "node:crypto";
import { and, eq, gt, isNull, lt, lte, sql } from "drizzle-orm";
import type { Database } from "./client";
import { lineages, magicLinkTokens, sessions, users } from "./schema";

/**
 * Data access for sign-in: emailed links, accounts and sessions.
 *
 * Tokens are 32 random bytes. Only their SHA-256 hash is stored, and a token is
 * found by looking up its hash, so neither a copy of the database nor the time
 * a lookup takes reveals a usable token.
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** A new unguessable token, safe to put in a URL or a cookie. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Emails are compared in lowercase, with surrounding spaces removed. */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** How many sign-in links were requested since `since`, by this email and by this IP. */
export async function countRecentMagicLinks(
  db: Database,
  input: { email: string; ip: string | null; since: Date },
): Promise<{ byEmail: number; byIp: number }> {
  const count = async (condition: ReturnType<typeof eq>) => {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(magicLinkTokens)
      .where(and(condition, gt(magicLinkTokens.createdAt, input.since)));
    return row?.count ?? 0;
  };
  return {
    byEmail: await count(eq(magicLinkTokens.email, normaliseEmail(input.email))),
    byIp: input.ip ? await count(eq(magicLinkTokens.requestedIp, input.ip)) : 0,
  };
}

/** A new sign-in code: `digits` random digits, leading zeros kept. */
export function newSignInCode(digits: number): string {
  return String(randomInt(0, 10 ** digits)).padStart(digits, "0");
}

/** A code is stored hashed with its email, so equal codes for different people never match. */
function hashCode(email: string, code: string): string {
  return hashToken(`${normaliseEmail(email)}:${code}`);
}

/**
 * Stores a new sign-in link with its code. Returns both; they exist nowhere
 * else. Either one signs in, once.
 */
export async function createMagicLink(
  db: Database,
  input: { email: string; ip: string | null; now: Date; ttlMinutes: number; codeDigits: number },
): Promise<{ token: string; code: string }> {
  const token = newToken();
  const code = newSignInCode(input.codeDigits);
  await db.insert(magicLinkTokens).values({
    email: normaliseEmail(input.email),
    tokenHash: hashToken(token),
    codeHash: hashCode(input.email, code),
    requestedIp: input.ip,
    createdAt: input.now,
    expiresAt: new Date(input.now.getTime() + input.ttlMinutes * MINUTE_MS),
  });
  return { token, code };
}

/**
 * Signs in with a typed code. Returns the email, or null when the code is
 * wrong, expired, already used, or has had too many wrong guesses. A wrong
 * guess counts against every live code for that email, so guessing cannot be
 * spread across several requested codes.
 */
export async function consumeSignInCode(
  db: Database,
  input: { email: string; code: string; now: Date; maxAttempts: number },
): Promise<string | null> {
  const email = normaliseEmail(input.email);
  const live = and(
    eq(magicLinkTokens.email, email),
    isNull(magicLinkTokens.usedAt),
    gt(magicLinkTokens.expiresAt, input.now),
  );
  const [row] = await db
    .update(magicLinkTokens)
    .set({ usedAt: input.now })
    .where(
      and(
        live,
        eq(magicLinkTokens.codeHash, hashCode(email, input.code)),
        lt(magicLinkTokens.codeAttempts, input.maxAttempts),
      ),
    )
    .returning({ email: magicLinkTokens.email });
  if (row) return row.email;
  await db
    .update(magicLinkTokens)
    .set({ codeAttempts: sql`${magicLinkTokens.codeAttempts} + 1` })
    .where(live);
  return null;
}

/**
 * Uses up a sign-in link. Returns the email it was sent to, or null if the link
 * is unknown, expired or already used. A single statement does the check and
 * the update, so two requests with the same link cannot both succeed.
 */
export async function consumeMagicLink(
  db: Database,
  input: { token: string; now: Date },
): Promise<string | null> {
  const [row] = await db
    .update(magicLinkTokens)
    .set({ usedAt: input.now })
    .where(
      and(
        eq(magicLinkTokens.tokenHash, hashToken(input.token)),
        isNull(magicLinkTokens.usedAt),
        gt(magicLinkTokens.expiresAt, input.now),
      ),
    )
    .returning({ email: magicLinkTokens.email });
  return row?.email ?? null;
}

export interface SignedInUser {
  id: number;
  email: string;
}

export type FindOrCreateUserResult =
  | { status: "ok"; user: SignedInUser; created: boolean }
  /** The account was deleted. It cannot be signed in to. */
  | { status: "deleted" };

/**
 * Finds the account for an email, or creates it. One email is always one account,
 * whichever way the person signs in: a Google sign-in is matched by its email
 * first, and only then by its Google id.
 */
export async function findOrCreateUser(
  db: Database,
  input: { email: string; googleId?: string },
): Promise<FindOrCreateUserResult> {
  const email = normaliseEmail(input.email);
  const byEmail = sql`lower(${users.email}) = ${email}`;

  const [existing] = await db.select().from(users).where(byEmail).limit(1);
  if (existing) {
    if (existing.deletedAt) return { status: "deleted" };
    if (input.googleId && !existing.googleId) {
      await db.update(users).set({ googleId: input.googleId }).where(eq(users.id, existing.id));
    }
    return { status: "ok", user: { id: existing.id, email }, created: false };
  }

  if (input.googleId) {
    // The same Google account, whose email address has since changed.
    const [byGoogle] = await db
      .select()
      .from(users)
      .where(eq(users.googleId, input.googleId))
      .limit(1);
    if (byGoogle) {
      if (byGoogle.deletedAt || !byGoogle.email) return { status: "deleted" };
      return { status: "ok", user: { id: byGoogle.id, email: byGoogle.email }, created: false };
    }
  }

  // Two first sign-ins at the same moment: the unique index lets one insert win,
  // and the other finds the row the winner made.
  const inserted = await db
    .insert(users)
    .values({ email, googleId: input.googleId ?? null })
    .onConflictDoNothing()
    .returning({ id: users.id });
  if (inserted[0]) return { status: "ok", user: { id: inserted[0].id, email }, created: true };

  const [raced] = await db.select().from(users).where(byEmail).limit(1);
  if (!raced || raced.deletedAt) return { status: "deleted" };
  return { status: "ok", user: { id: raced.id, email }, created: false };
}

/** Starts a session and returns its token, for the cookie. */
export async function createSession(
  db: Database,
  input: { userId: number; now: Date; ttlDays: number },
): Promise<string> {
  const token = newToken();
  await db.insert(sessions).values({
    userId: input.userId,
    tokenHash: hashToken(token),
    createdAt: input.now,
    expiresAt: new Date(input.now.getTime() + input.ttlDays * DAY_MS),
  });
  return token;
}

/**
 * Pushes a live session's expiry back to `ttlDays` from now, if it has not been
 * pushed back in the last day. Returns whether it was, so the caller can renew
 * the browser's cookie to match.
 */
export async function renewSession(
  db: Database,
  input: { token: string; now: Date; ttlDays: number },
): Promise<boolean> {
  const renewed = new Date(input.now.getTime() + input.ttlDays * DAY_MS);
  const due = new Date(renewed.getTime() - DAY_MS);
  const rows = await db
    .update(sessions)
    .set({ expiresAt: renewed })
    .where(
      and(
        eq(sessions.tokenHash, hashToken(input.token)),
        gt(sessions.expiresAt, input.now),
        lt(sessions.expiresAt, due),
      ),
    )
    .returning({ id: sessions.id });
  return rows.length > 0;
}

/** The user a session token belongs to, or null if it is unknown, expired or the account is deleted. */
export async function findSessionUser(
  db: Database,
  input: { token: string; now: Date },
): Promise<SignedInUser | null> {
  const [row] = await db
    .select({ id: users.id, email: users.email })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, hashToken(input.token)),
        gt(sessions.expiresAt, input.now),
        isNull(users.deletedAt),
      ),
    )
    .limit(1);
  return row?.email ? { id: row.id, email: row.email } : null;
}

/** Ends a session. Does nothing if the token is unknown. */
export async function deleteSession(db: Database, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
}

export async function userHasLineage(db: Database, userId: number): Promise<boolean> {
  const [row] = await db
    .select({ id: lineages.id })
    .from(lineages)
    .where(eq(lineages.userId, userId))
    .limit(1);
  return !!row;
}

/** Removes expired sessions and sign-in links. Run nightly by the worker. */
export async function sweepExpiredAuth(
  db: Database,
  now: Date,
): Promise<{ sessions: number; magicLinks: number }> {
  const deletedSessions = await db
    .delete(sessions)
    .where(lte(sessions.expiresAt, now))
    .returning({ id: sessions.id });
  const deletedLinks = await db
    .delete(magicLinkTokens)
    .where(lte(magicLinkTokens.expiresAt, now))
    .returning({ id: magicLinkTokens.id });
  return { sessions: deletedSessions.length, magicLinks: deletedLinks.length };
}
