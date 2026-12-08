import { randomInt } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Database } from "./client";
import { regions, rulesetVersions, worlds } from "./schema";

/**
 * What a brand-new database starts with. The homeland's terrain and capacity are
 * playtest starting values; once the ruleset loader exists, new worlds take
 * them from the active ruleset instead.
 */
export const FIRST_WORLD = {
  rulesetVersion: 1,
  worldNumber: 1,
  homeland: { name: "Homeland", terrain: "river_valley", capacity: 150 },
} as const;

// Largest range node:crypto's randomInt supports, and safely inside a JS number.
const MAX_SEED = 2 ** 48 - 1;

export interface SeedResult {
  rulesetVersionCreated: boolean;
  worldCreated: boolean;
  homelandCreated: boolean;
}

/**
 * Creates the placeholder ruleset version, world number 1 in year 1 of era 1,
 * and its homeland region. Safe to run any number of times: it only ever adds
 * what is missing, and never touches a database that already has a world.
 */
export async function seedFirstWorld(db: Database): Promise<SeedResult> {
  return db.transaction(async (tx) => {
    const [activeRuleset] = await tx
      .select({ id: rulesetVersions.id })
      .from(rulesetVersions)
      .where(eq(rulesetVersions.active, true))
      .limit(1);
    const insertedRulesets = await tx
      .insert(rulesetVersions)
      .values({
        version: FIRST_WORLD.rulesetVersion,
        // Never displace a ruleset that is already active.
        active: !activeRuleset,
        activatedAt: activeRuleset ? null : new Date(),
        notes: "Placeholder. The ruleset loader part fills in the tunable numbers.",
      })
      .onConflictDoNothing({ target: rulesetVersions.version })
      .returning({ id: rulesetVersions.id });

    // The first world is created only in a database that has never had one.
    const [anyWorld] = await tx.select({ id: worlds.id }).from(worlds).limit(1);
    let worldCreated = false;
    if (!anyWorld) {
      await tx.insert(worlds).values({
        number: FIRST_WORLD.worldNumber,
        seed: randomInt(1, MAX_SEED),
      });
      worldCreated = true;
    }

    const [firstWorld] = await tx
      .select({ id: worlds.id })
      .from(worlds)
      .where(eq(worlds.number, FIRST_WORLD.worldNumber))
      .limit(1);
    let homelandCreated = false;
    if (firstWorld) {
      const [anyRegion] = await tx
        .select({ id: regions.id })
        .from(regions)
        .where(eq(regions.worldId, firstWorld.id))
        .limit(1);
      if (!anyRegion) {
        await tx.insert(regions).values({
          worldId: firstWorld.id,
          ...FIRST_WORLD.homeland,
          discovered: true,
        });
        homelandCreated = true;
      }
    }

    return {
      rulesetVersionCreated: insertedRulesets.length > 0,
      worldCreated,
      homelandCreated,
    };
  });
}
