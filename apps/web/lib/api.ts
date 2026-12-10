import { loadWebEnv } from "@civ/config";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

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
export async function hasLivingCharacter(): Promise<boolean> {
  const { apiUrl } = loadWebEnv();
  const cookie = (await cookies()).toString();
  try {
    const response = await fetch(`${apiUrl}/api/me/turn`, {
      headers: { cookie },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    // Only a clear "no character" sends the player away. If the API is having
    // trouble, the page loads and shows its own error with a retry.
    return response.status !== 404;
  } catch {
    return true;
  }
}
