import { type YearStepRegistry, deployedRegistry } from "@civ/rules";

/**
 * The step handlers the deployed worker runs.
 *
 * The list lives in the rules package (deployedRegistry), so the balance
 * simulator resolves a year with exactly the same steps. A part that owns a
 * step's rules registers its handler there.
 */
export function buildRegistry(): YearStepRegistry {
  return deployedRegistry();
}
