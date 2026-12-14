import type { SkillDef } from "../skills/schema";
import { ERA_TABLE } from "./catalogue";
import { type EraDef, EraTableError, eraDefSchema } from "./schema";

/**
 * Reading the era table. Nothing else in the rules names an era by number or
 * holds one of its values: everything asks here.
 */

/** Anything that carries an era table: the year's state does, once loaded. */
export interface EraSource {
  eras?: readonly EraDef[];
}

/** The era table in force: the one loaded with the year, or the built-in table. */
export function getEraTable(source?: EraSource | null): readonly EraDef[] {
  const loaded = source?.eras;
  return loaded && loaded.length > 0 ? loaded : ERA_TABLE;
}

/** One era's row, or undefined past either end of the table. */
export function getEra(source: EraSource | null | undefined, number: number): EraDef | undefined {
  return getEraTable(source).find((era) => era.number === number);
}

/** The era's row, or the first era's for a number the table does not have. */
export function eraOf(source: EraSource | null | undefined, number: number): EraDef {
  const table = getEraTable(source);
  return table.find((era) => era.number === number) ?? table[0]!;
}

/** The last era's number. Nothing comes after it. */
export function lastEra(source?: EraSource | null): number {
  return Math.max(...getEraTable(source).map((era) => era.number));
}

/**
 * Checks an era table against the skill catalogue and against itself. Throws an
 * EraTableError naming the first thing wrong: a table that passes is safe to seed.
 */
export function checkEraTable(eras: readonly unknown[], skills: readonly SkillDef[]): EraDef[] {
  const rows = eras.map((row, index) => {
    const parsed = eraDefSchema.safeParse(row);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new EraTableError(
        `Era row ${index + 1} is not valid: ${issue?.path.join(".") ?? ""} ${issue?.message ?? ""}`,
      );
    }
    return parsed.data;
  });
  const byId = new Map(skills.map((skill) => [skill.id, skill]));
  rows.forEach((era, index) => {
    if (era.number !== index + 1) {
      throw new EraTableError(`Era ${era.name} is numbered ${era.number}, not ${index + 1}`);
    }
    if (!era.transitionRisk.trim()) {
      throw new EraTableError(`Era ${era.number} (${era.name}) has no transition risk`);
    }
    const catalogue = skills
      .filter((skill) => skill.era === era.number)
      .map((skill) => skill.id)
      .sort();
    const listed = [...era.newSkillIds].sort();
    if (catalogue.join() !== listed.join()) {
      throw new EraTableError(
        `Era ${era.number} (${era.name}) lists skills [${listed.join(", ")}] but the skill catalogue has [${catalogue.join(", ")}]`,
      );
    }
    for (const id of era.coreSkillIds) {
      if (!byId.has(id)) {
        throw new EraTableError(`Era ${era.number} (${era.name}) has an unknown core skill: ${id}`);
      }
    }
    const first = index === 0;
    if (first && era.gatewaySkillId !== null) {
      throw new EraTableError(`The first era must have no gateway skill`);
    }
    if (!first) {
      const gateway = era.gatewaySkillId ? byId.get(era.gatewaySkillId) : undefined;
      if (!gateway || gateway.era !== era.number || !gateway.isGateway) {
        throw new EraTableError(
          `Era ${era.number} (${era.name}) names a gateway skill that is not its era's gateway: ${era.gatewaySkillId}`,
        );
      }
    }
    if (era.transitionSizeMin > era.transitionSizeMax) {
      throw new EraTableError(`Era ${era.number} (${era.name}) has its transition sizes reversed`);
    }
  });
  return rows;
}
