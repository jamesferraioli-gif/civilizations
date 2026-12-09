import { loadWebEnv } from "@civ/config";
import { cookies } from "next/headers";

export interface Me {
  email: string;
  hasLineage: boolean;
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
