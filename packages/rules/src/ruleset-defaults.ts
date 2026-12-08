/**
 * Starting values for every tunable number in the game.
 *
 * This is the only file in the rules engine where numbers may be written; a lint
 * rule rejects them anywhere else. Formulas never read this file directly. They
 * read the active ruleset, which is passed in as an argument, and this file
 * supplies the values a new ruleset version starts from.
 *
 * Every value here is a playtest starting point, not a final balance decision.
 * The values are added by the part that builds the ruleset loader.
 */
export const RULESET_DEFAULTS = {} as const;
