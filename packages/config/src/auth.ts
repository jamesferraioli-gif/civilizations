/**
 * Sign-in settings. These are security settings, not game rules, so they live
 * here and not in the ruleset.
 */
export const AUTH = {
  /** How long an emailed sign-in link works. */
  magicLinkTtlMinutes: 15,
  /** Digits in the sign-in code sent with each link. */
  codeDigits: 6,
  /** Wrong guesses allowed at one code before it stops working. */
  codeMaxAttempts: 5,
  /** How long a session lasts before the player must sign in again. */
  sessionTtlDays: 30,
  /** Sign-in links one email address, or one IP address, may request per hour. */
  magicLinkMaxPerHour: 5,
  /** Callback requests one IP address may make per minute. */
  callbackMaxPerMinute: 30,
  /** How long a started Google sign-in may take to come back. */
  oauthTtlMinutes: 10,
  sessionCookie: "civ_session",
  oauthCookie: "civ_oauth",
} as const;
