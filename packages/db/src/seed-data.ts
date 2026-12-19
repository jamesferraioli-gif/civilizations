import { randomInt } from "node:crypto";
import { RULESET_DEFAULTS } from "@civ/rules";
import { eq } from "drizzle-orm";
import { renameOffensiveBots } from "./bots";
import type { Database } from "./client";
import { backfillWorldArchives } from "./chronicle";
import { seedSituations } from "./situations";
import { seedCatalogues } from "./catalogue";
import { backfillGoals } from "./progress";
import { loadActiveRuleset, upgradeActiveRuleset } from "./ruleset";
import { regions, rulesetVersions, worlds } from "./schema";

/** What a brand-new database starts with. */
export const FIRST_WORLD = {
  rulesetVersion: 1,
  worldNumber: 1,
  homelandName: "Homeland",
} as const;

// Largest range node:crypto's randomInt supports, and safely inside a JS number.
const MAX_SEED = 2 ** 48 - 1;

export interface SeedResult {
  rulesetVersionCreated: boolean;
  /** Set when the active ruleset lacked parameters this release needs. */
  rulesetUpgradedTo: number | null;
  worldCreated: boolean;
  homelandCreated: boolean;
}

/**
 * Makes sure the database has a valid active ruleset, world number 1 in year 1 of
 * era 1, and its homeland region. Safe to run any number of times: it only ever
 * adds what is missing, and never creates a world in a database that has had one.
 */
export async function seedFirstWorld(db: Database): Promise<SeedResult> {
  // 1. A ruleset. A new database starts at version 1 with the default values.
  const [anyRuleset] = await db.select({ id: rulesetVersions.id }).from(rulesetVersions).limit(1);
  let rulesetVersionCreated = false;
  if (!anyRuleset) {
    await db.insert(rulesetVersions).values({
      version: FIRST_WORLD.rulesetVersion,
      active: true,
      activatedAt: new Date(),
      config: RULESET_DEFAULTS,
      notes: "Starting values from the design document.",
    });
    rulesetVersionCreated = true;
  }

  // 2. An existing ruleset may predate parameters this release added.
  const { upgradedTo } = await upgradeActiveRuleset(db);

  // The skill and goal catalogues, brought up to date with this release.
  await seedCatalogues(db);
  // Every era's situation deck, likewise.
  await seedSituations(db);

  // 3. The first world and its homeland, sized from the active ruleset.
  const { ruleset } = await loadActiveRuleset(db);
  // Worlds that ended before the hall of worlds existed get their archive now.
  await backfillWorldArchives(db, ruleset);
  const { worldCreated, homelandCreated } = await db.transaction(async (tx) => {
    const [anyWorld] = await tx.select({ id: worlds.id }).from(worlds).limit(1);
    let createdWorld = false;
    if (!anyWorld) {
      await tx.insert(worlds).values({
        number: FIRST_WORLD.worldNumber,
        seed: randomInt(1, MAX_SEED),
      });
      createdWorld = true;
    }

    const [firstWorld] = await tx
      .select({ id: worlds.id })
      .from(worlds)
      .where(eq(worlds.number, FIRST_WORLD.worldNumber))
      .limit(1);
    let createdHomeland = false;
    if (firstWorld) {
      const [anyRegion] = await tx
        .select({ id: regions.id })
        .from(regions)
        .where(eq(regions.worldId, firstWorld.id))
        .limit(1);
      if (!anyRegion) {
        await tx.insert(regions).values({
          worldId: firstWorld.id,
          name: FIRST_WORLD.homelandName,
          terrain: ruleset.world.homelandTerrain,
          capacity: ruleset.world.homelandCapacity,
          discovered: true,
        });
        createdHomeland = true;
      }
    }
    return { worldCreated: createdWorld, homelandCreated: createdHomeland };
  });

  // Characters born before goals existed get theirs now.
  await backfillGoals(db);

  // Computer-run lineages named before the family-safe filter get clean names.
  await renameOffensiveBots(db);

  return { rulesetVersionCreated, rulesetUpgradedTo: upgradedTo, worldCreated, homelandCreated };
}
