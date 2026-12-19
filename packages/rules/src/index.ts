/**
 * The rules engine: every game formula, as pure functions with no database, clock or
 * global random state.
 *
 * So far it holds the ruleset (the shape and starting values of every tunable
 * number), the seeded random generator, and the step order a year resolves in.
 * The formulas that fill those steps arrive with their own parts.
 *
 * The version is stored with each resolved year so any year can be replayed.
 */
export const RULES_VERSION = "0.1.0";

export * from "./rng";
export * from "./ruleset";
export * from "./ruleset-defaults";
export * from "./year";
export * from "./skills";
export * from "./goals";
export * from "./politics";
export * from "./bots";
export * from "./eras";
export * from "./deployed-registry";
export * from "./gold";
export * from "./lineage-record";
export * from "./situations";
export * from "./projects";
export * from "./regions";
export * from "./chronicle";
export * from "./predictions";
