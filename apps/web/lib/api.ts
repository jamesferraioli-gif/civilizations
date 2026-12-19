import { loadWebEnv } from "@civ/config";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { AttritionCalculation, Dashboard, YearReview } from "./world";

export interface Me {
  email: string;
  hasLineage: boolean;
  lineage: { name: string } | null;
  /** Present, and true, only for the owner. */
  admin?: boolean;
}

/** A signed-in player who has named their lineage. */
export type Player = Me & { lineage: { name: string } };

/**
 * For every signed-in page except the naming page itself. Sends a visitor who is
 * not signed in to sign in, and a player with no lineage to name one. Returns
 * only for a player who has done both.
 */
export async function requirePlayer(): Promise<Player> {
  // A server that does not answer throws here, to the error page. It must never
  // look like being signed out: that would send a signed-in player to sign in.
  const me = await getMeOrThrow();
  if (!me) redirect("/sign-in");
  if (!me.lineage) redirect("/lineage/new");
  return me as Player;
}

/** The game server did not answer, so nobody can say whether the visitor is signed in. */
export class ApiUnavailableError extends Error {
  constructor() {
    super("The game server did not answer.");
  }
}

/**
 * How long to wait for the game server. A server that has been idle can take
 * most of a minute to start; waiting for it beats telling a signed-in player
 * they are signed out.
 */
export const ME_TIMEOUT_MS = 45_000;

/**
 * The signed-in player, or null when the server says nobody is signed in.
 * Throws ApiUnavailableError when the server does not answer.
 */
export async function getMeOrThrow(): Promise<Me | null> {
  const { apiUrl } = loadWebEnv();
  const cookie = (await cookies()).toString();
  if (!cookie) return null;
  let response: Response;
  try {
    response = await fetch(`${apiUrl}/api/me`, {
      headers: { cookie },
      cache: "no-store",
      signal: AbortSignal.timeout(ME_TIMEOUT_MS),
    });
  } catch {
    throw new ApiUnavailableError();
  }
  if (response.ok) return (await response.json()) as Me;
  if (response.status === 401) return null;
  throw new ApiUnavailableError();
}

/**
 * The signed-in player, or null. For pages anyone may see: when the server does
 * not answer they show as signed out, and nothing is lost by it, since the
 * sign-in page asks again and sends a signed-in player straight on.
 */
export async function getMe(): Promise<Me | null> {
  try {
    return await getMeOrThrow();
  } catch {
    return null;
  }
}

/** Which sign-in methods are switched on. */
export async function getProviders(): Promise<{ email: boolean; google: boolean }> {
  const { apiUrl } = loadWebEnv();
  try {
    const response = await fetch(`${apiUrl}/api/auth/providers`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) return (await response.json()) as { email: boolean; google: boolean };
  } catch {
    // Fall through: with the API unreachable, nothing can be offered.
  }
  return { email: false, google: false };
}

/** True when the signed-in player has a living character in the world. For server components. */
export async function hasLivingCharacter(options: { whenUnsure?: boolean } = {}): Promise<boolean> {
  const whenUnsure = options.whenUnsure ?? true;
  const { apiUrl } = loadWebEnv();
  const cookie = (await cookies()).toString();
  try {
    const response = await fetch(`${apiUrl}/api/me/turn`, {
      headers: { cookie },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    // Only a clear answer moves the player. If the API is having trouble, the
    // page they asked for loads and shows its own error with a retry.
    if (response.status === 200) return true;
    if (response.status === 404) return false;
    return whenUnsure;
  } catch {
    return whenUnsure;
  }
}

/** The public state of the world, or null if there is none or the API cannot be reached. */
export async function getDashboard(): Promise<Dashboard | null> {
  const { apiUrl } = loadWebEnv();
  try {
    const response = await fetch(`${apiUrl}/api/world/dashboard`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    return response.ok ? ((await response.json()) as Dashboard) : null;
  } catch {
    return null;
  }
}

export type ReviewResult =
  | { status: "ok"; review: YearReview }
  /** No year, or not that year, has been resolved. */
  | { status: "none"; lastYear: number | null }
  | { status: "error" };

/** One resolved year as the signed-in player lived it. `year` defaults to the latest. */
export async function getReview(year: number | null): Promise<ReviewResult> {
  const { apiUrl } = loadWebEnv();
  const cookie = (await cookies()).toString();
  try {
    const response = await fetch(`${apiUrl}/api/me/review${year ? `?year=${year}` : ""}`, {
      headers: { cookie },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) return { status: "ok", review: (await response.json()) as YearReview };
    if (response.status === 404) {
      const body = (await response.json().catch(() => null)) as {
        last_year?: number | null;
      } | null;
      return { status: "none", lastYear: body?.last_year ?? null };
    }
    return { status: "error" };
  } catch {
    return { status: "error" };
  }
}

export type AttritionResult =
  | { status: "ok"; calculation: AttritionCalculation }
  | { status: "not_found" }
  | { status: "error" };

/** One die-off's published calculation. Public: nobody need be signed in. */
export async function getAttritionCalculation(id: string): Promise<AttritionResult> {
  if (!/^\d{1,12}$/.test(id)) return { status: "not_found" };
  const { apiUrl } = loadWebEnv();
  try {
    const response = await fetch(`${apiUrl}/api/attrition/${id}`, {
      // Never cached: a page asked for before its die-off was stored must not stay empty.
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 404) return { status: "not_found" };
    if (!response.ok) return { status: "error" };
    return { status: "ok", calculation: (await response.json()) as AttritionCalculation };
  } catch {
    return { status: "error" };
  }
}
