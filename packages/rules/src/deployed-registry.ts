import { eraCheck } from "./eras/advance";
import { collapse } from "./eras/collapse";
import { upkeepFloor } from "./eras/regression";
import { politicalChange, politicalScales } from "./politics/steps";
import { adoption } from "./skills/adoption";
import { attrition } from "./year/attrition";
import { births } from "./year/births";
import { cataclysm } from "./year/cataclysm";
import { neglectSickness } from "./year/neglect";
import { type YearStepRegistry, createStepRegistry, registerStep } from "./year/pipeline";
import { starvation } from "./year/starvation";
import { tally } from "./year/tally";

/**
 * The step handlers a year is resolved with, in the order they run.
 *
 * The deployed worker and the balance simulator both build their registry
 * here, so a world played by the simulator is resolved by exactly the rules a
 * real one is. The order of the steps themselves is fixed in YEAR_STEP_ORDER.
 */
export function deployedRegistry(): YearStepRegistry {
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
  // After everything that kills: are enough left to keep the civilization going at all?
  registerStep(registry, "cataclysmAndWindfall", collapse);
  // And if so: is it still above its era's upkeep floor?
  registerStep(registry, "cataclysmAndWindfall", upkeepFloor);
  return registry;
}
