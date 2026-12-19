import { loadWebEnv } from "@civ/config";

/** The day the privacy policy and terms last changed. Change it whenever their words do. */
export const LEGAL_UPDATED = "December 18, 2026";

export { MINIMUM_AGE } from "@civ/config/age";

/** Where the policy pages tell people to write, or null when no address is set. */
export function contactEmail(): string | null {
  try {
    return loadWebEnv().contactEmail;
  } catch {
    return null;
  }
}
