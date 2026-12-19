import { eraCheck } from "./eras/advance";
import { collapse } from "./eras/collapse";
import { upkeepFloor } from "./eras/regression";
import { politicalChange, politicalScales } from "./politics/steps";
import { projectDestruction, projectLabour, projectSpawn, projectUpkeep } from "./projects/steps";
import { dilemma } from "./situations/dilemma";
import { adoption } from "./skills/adoption";
import { attrition } from "./year/attrition";
import { births } from "./year/births";
import { cataclysm } from "./year/cataclysm";
import { neglectSickness } from "./year/neglect";
import { type YearStepRegistry, createStepRegistry, registerStep } from "./year/pipeline";
import { migration } from "./regions/steps";
import { starvation } from "./year/starvation";
import { tally } from "./year/tally";
import { windfall } from "./year/windfall";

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
  // Build labour goes into the shared projects, and finished ones complete.
  registerStep(registry, "tally", projectLabour);
  // Migrants move, so that every later step finds them where they went.
  registerStep(registry, "tally", migration);
  // This year's dilemma: count the answers and apply the outcome, before
  // anything else reads the year's food and stability.
  registerStep(registry, "tally", dilemma);
  // Each skill's share of the living, against its band, for the dashboard.
  registerStep(registry, "tally", adoption);
  // The three political scales move with what everyone did this year.
  registerStep(registry, "tally", politicalScales);
  registerStep(registry, "births", births);
  // Step 3: after births, before die-offs. Enter the next era if all three conditions hold.
  registerStep(registry, "eraCheck", eraCheck);
  // The era's shared projects open, then the standing ones are kept up or decay.
  registerStep(registry, "eraCheck", projectSpawn);
  registerStep(registry, "eraCheck", projectUpkeep);
  // Hunger first, then the die-off, then sickness among whoever they left.
  registerStep(registry, "attrition", starvation);
  registerStep(registry, "attrition", attrition);
  registerStep(registry, "attrition", neglectSickness);
  // Last of the year's own die-offs: a political structure drifts or breaks.
  registerStep(registry, "attrition", politicalChange);
  registerStep(registry, "cataclysmAndWindfall", cataclysm);
  // What a cataclysm does to the buildings where it struck.
  registerStep(registry, "cataclysmAndWindfall", projectDestruction);
  // Rolled apart from the cataclysm: a year can bring both, either or neither.
  registerStep(registry, "cataclysmAndWindfall", windfall);
  // After everything that kills: are enough left to keep the civilization going at all?
  registerStep(registry, "cataclysmAndWindfall", collapse);
  // And if so: is it still above its era's upkeep floor?
  registerStep(registry, "cataclysmAndWindfall", upkeepFloor);
  return registry;
}
