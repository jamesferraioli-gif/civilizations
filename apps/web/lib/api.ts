import { loadWebEnv } from "@civ/config";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Dashboard, YearReview } from "./world";

export interface Me {
  email: string;
  hasLineage: boolean;
  lineage: { name: string } | null;
}

/** A signed-in player who has named their lineage. */
export type Player = Me & { lineage: { name: string } };

/**
 * For every signed-in page except the naming page itself. Sends a visitor who is
 * not signed in to sign in, and a player with no lineage to name one. Returns
 * only for a player who has done both.
 */
export async function requirePlayer(): Promise<Player> {
  const me = await getMe();
  if (!me) redirect("/sign-in");
  if (!me.lineage) redirect("/lineage/new");
  return me as Player;
}

/** The signed-in player, or null. For server components. */
export async function getMe(): Promise<Me | null> {
  const { apiUrl } = loadWebEnv();
  const cookie = (await cookies()).toString();
  if (!cookie) return null;
  try {
    const response = await fetch(`${apiUrl}/api/me`, {
      headers: { cookie },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    return response.ok ? ((await response.json()) as Me) : null;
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
