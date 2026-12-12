import {
  type YearStepRegistry,
  attrition,
  births,
  cataclysm,
  createStepRegistry,
  neglectSickness,
  registerStep,
  tally,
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
  registerStep(registry, "births", births);
  // The die-off first, then sickness among whoever it left.
  registerStep(registry, "attrition", attrition);
  registerStep(registry, "attrition", neglectSickness);
  registerStep(registry, "cataclysmAndWindfall", cataclysm);
  return registry;
}
