import {
  type YearStepRegistry,
  adoption,
  attrition,
  births,
  cataclysm,
  createStepRegistry,
  eraCheck,
  neglectSickness,
  politicalChange,
  politicalScales,
  starvation,
  registerStep,
  tally,
  upkeepFloor,
} from "@civ/rules";

/**
 * The step handlers the deployed worker runs.
 *
 * Each part that owns a step's rules registers its handler here with
 * registerStep, for example:
 *
 *   registerStep(registry, "attrition", attrition);
 *
 * The order of the steps themselves is fixed in the rules engine
 * (YEAR_STEP_ORDER) and is never edited from here. Until a part registers a
 * handler its step does nothing.
 */
export function buildRegistry(): YearStepRegistry {
  const registry = createStepRegistry();
  registerStep(registry, "tally", tally);
  // Each skill's share of the living, against its band, for the dashboard.
  registerStep(registry, "tally", adoption);
  // The three political scales move with what everyone did this year.
  registerStep(registry, "tally", politicalScales);
  registerStep(registry, "births", births);
  // Step 3: after births, before die-offs. Enter the next era if all three conditions hold.
  registerStep(registry, "eraCheck", eraCheck);
  // Hunger first, then the die-off, then sickness among whoever they left.
  registerStep(registry, "attrition", starvation);
  registerStep(registry, "attrition", attrition);
  registerStep(registry, "attrition", neglectSickness);
  // Last of the year's own die-offs: a political structure drifts or breaks.
  registerStep(registry, "attrition", politicalChange);
  registerStep(registry, "cataclysmAndWindfall", cataclysm);
  // After everything that kills: is the civilization still above its era's upkeep floor?
  registerStep(registry, "cataclysmAndWindfall", upkeepFloor);
  return registry;
}
