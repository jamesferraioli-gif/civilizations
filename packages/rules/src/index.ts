/**
 * The rules engine: every game formula, as pure functions with no database, clock or
 * global random state.
 *
 * So far it holds the ruleset (the shape and starting values of every tunable
 * number) and the seeded random generator. The formulas that use them arrive with
 * their own parts.
 *
 * The version is stored with each resolved year so any year can be replayed.
 */
export const RULES_VERSION = "0.1.0";

export * from "./rng";
export * from "./ruleset";
export * from "./ruleset-defaults";
