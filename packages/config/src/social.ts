/**
 * Limits on what one person may ask of the public parts of the game. These are
 * about load and abuse, not game rules, so they live here and not in the ruleset.
 */
export const SOCIAL = {
  /** Reports one player may make in an hour. */
  reportsPerHour: 5,
  /** The longest reason a report may give. */
  reportReasonMax: 500,
  /** Searches one IP address may make in a minute. */
  searchPerMinute: 30,
  /** The fewest letters a search needs. */
  searchMinLength: 2,
} as const;
