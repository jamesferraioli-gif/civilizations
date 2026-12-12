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
  /**
   * How long a session lasts without being used. Every visit pushes it back to
   * this again (at most once a day), so a player who keeps playing is never
   * asked to sign in again. Only signing out, or a year away, ends it.
   */
  sessionTtlDays: 365,
  /** Sign-in links one email address, or one IP address, may request per hour. */
  magicLinkMaxPerHour: 5,
  /** Callback requests one IP address may make per minute. */
  callbackMaxPerMinute: 30,
  /** How long a started Google sign-in may take to come back. */
  oauthTtlMinutes: 10,
  sessionCookie: "civ_session",
  /**
   * Marks the browser that asked for a sign-in email. A link opened anywhere
   * else (an email app's own browser, say) can then say so, instead of signing
   * in there, where the player would be forgotten as soon as they leave.
   */
  startedCookie: "civ_signin_started",
  oauthCookie: "civ_oauth",
} as const;
