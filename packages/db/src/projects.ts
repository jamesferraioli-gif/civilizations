import {
  PROJECT_BENEFITS,
  PROJECT_NAMES,
  type ProjectState,
  type ProjectType,
  type Ruleset,
  type YearProject,
  type YearProjectLabour,
  builderRoll,
  getModifiers,
  meteorNotice,
  minBuilderShare,
} from "@civ/rules";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database, Executor, Transaction } from "./client";
import { addGoldEntry } from "./progress";
import {
  characters,
  lineages,
  projectContributions,
  projects,
  regions,
  skills,
  worlds,
} from "./schema";

/**
 * Shared projects in the database: loading and saving them with a year, the
 * public list with each roll of builders, and donating gold.
 *
 * Who put labour in during the year still being lived is never read out here:
 * a Build is an action, and actions are blind until the year resolves.
 */

/** A world's projects as a year is resolved with them, oldest first. */
export async function loadYearProjects(tx: Executor, worldId: number): Promise<YearProject[]> {
  const rows = await tx
    .select()
    .from(projects)
    .where(eq(projects.worldId, worldId))
    .orderBy(asc(projects.id));
  if (rows.length === 0) return [];
  const given = await tx
    .selectDistinct({
      projectId: projectContributions.projectId,
      lineageId: projectContributions.lineageId,
    })
    .from(projectContributions)
    .where(
      inArray(
        projectContributions.projectId,
        rows.map((row) => row.id),
      ),
    );
  const contributors = new Map<number, number[]>();
  for (const row of given) {
    contributors.set(row.projectId, [...(contributors.get(row.projectId) ?? []), row.lineageId]);
  }
  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    regionId: row.regionId,
    eraAvailable: row.eraAvailable,
    labourRequired: row.labourRequired,
    progress: row.progress,
    state: row.state,
    completedYear: row.completedYear,
    strength: row.strength,
    contributorLineageIds: (contributors.get(row.id) ?? []).sort((a, b) => a - b),
  }));
}

/**
 * Saves what a year did to the projects: new ones opened, progress, state and
 * strength changed, and the year's labour for each lineage. A project opened
 * twice (the year run again) is kept once, by the standing-project index, and a
 * year's labour row is written whole, so running the year again adds nothing.
 */
export async function saveYearProjects(
  tx: Transaction,
  input: {
    worldId: number;
    year: number;
    projects: readonly YearProject[];
    labour: readonly YearProjectLabour[];
  },
): Promise<void> {
  const ids: (number | null)[] = [];
  for (const project of input.projects) {
    if (project.id !== null) {
      await tx
        .update(projects)
        .set({
          progress: project.progress,
          state: project.state,
          completedYear: project.completedYear,
          strength: project.strength,
        })
        .where(eq(projects.id, project.id));
      ids.push(project.id);
      continue;
    }
    const [made] = await tx
      .insert(projects)
      .values({
        worldId: input.worldId,
        regionId: project.regionId,
        type: project.type,
        eraAvailable: project.eraAvailable,
        labourRequired: project.labourRequired,
        progress: project.progress,
        state: project.state,
        completedYear: project.completedYear,
        strength: project.strength,
      })
      .onConflictDoNothing()
      .returning({ id: projects.id });
    ids.push(made?.id ?? null);
  }
  for (const entry of input.labour) {
    const projectId = ids[entry.projectIndex];
    if (projectId === null || projectId === undefined || entry.labour <= 0) continue;
    await tx
      .insert(projectContributions)
      .values({ projectId, lineageId: entry.lineageId, year: input.year, labour: entry.labour })
      .onConflictDoUpdate({
        target: [
          projectContributions.projectId,
          projectContributions.lineageId,
          projectContributions.year,
        ],
        // The year's labour, whole: gold given that year is left as it is.
        set: { labour: entry.labour },
      });
  }
}

/** A project's upkeep, in the words the screen shows. Null while it is being built. */
export type UpkeepStatus = "healthy" | "decaying" | "ruin";

export interface ProjectView {
  id: number;
  type: ProjectType;
  name: string;
  benefit: string;
  region: { id: number; name: string };
  eraAvailable: number;
  labourRequired: number;
  progress: number;
  state: ProjectState;
  completedYear: number | null;
  strength: number;
  upkeep: {
    status: UpkeepStatus;
    /** The share of the living who must be builders, and the share who are. */
    requiredBuilderShare: number;
    builderShare: number;
  } | null;
  roll: { rank: number; lineageId: number; lineageName: string; labour: number; gold: number }[];
}

const UPKEEP: Partial<Record<ProjectState, UpkeepStatus>> = {
  complete: "healthy",
  decaying: "decaying",
  ruined: "ruin",
};

/**
 * Every project of the active world with its roll of builders, largest first.
 * Public. Labour from the year still being lived is left out of the roll, so
 * nobody's Build can be read from it before the year resolves; gold given this
 * year is in, since a gift is not an action. `resolved` is the last year that
 * has been resolved.
 */
export async function loadProjects(
  db: Executor,
  ruleset: Ruleset,
): Promise<{
  world: { number: number; year: number; era: number };
  projects: ProjectView[];
} | null> {
  const [world] = await db
    .select({ id: worlds.id, number: worlds.number, year: worlds.currentYear, era: worlds.era })
    .from(worlds)
    .where(eq(worlds.status, "active"))
    .limit(1);
  if (!world) return null;
  const rows = await db
    .select({ project: projects, regionName: regions.name })
    .from(projects)
    .innerJoin(regions, eq(regions.id, projects.regionId))
    .where(eq(projects.worldId, world.id))
    .orderBy(asc(projects.id));
  if (rows.length === 0) {
    return { world: { number: world.number, year: world.year, era: world.era }, projects: [] };
  }
  const given = await db
    .select({
      projectId: projectContributions.projectId,
      lineageId: projectContributions.lineageId,
      lineageName: lineages.name,
      // This year's labour is somebody's action: it is not counted until the year is over.
      labour:
        sql<number>`sum(case when ${projectContributions.year} < ${world.year} then ${projectContributions.labour} else 0 end)`.mapWith(
          Number,
        ),
      gold: sql<number>`sum(${projectContributions.gold})`.mapWith(Number),
    })
    .from(projectContributions)
    .innerJoin(lineages, eq(lineages.id, projectContributions.lineageId))
    .where(
      inArray(
        projectContributions.projectId,
        rows.map((row) => row.project.id),
      ),
    )
    .groupBy(projectContributions.projectId, projectContributions.lineageId, lineages.name);

  // The share of builders among the living, for the upkeep line.
  const living = await db
    .select({ role: skills.role })
    .from(characters)
    .leftJoin(skills, eq(skills.id, characters.skillId))
    .where(and(eq(characters.worldId, world.id), isNull(characters.diedYear)));
  const share =
    living.length > 0 ? living.filter((row) => row.role === "builder").length / living.length : 0;

  return {
    world: { number: world.number, year: world.year, era: world.era },
    projects: rows.map(({ project, regionName }) => {
      const names = new Map<number, string>();
      const mine = given.filter((row) => row.projectId === project.id);
      for (const row of mine) names.set(row.lineageId, row.lineageName);
      const status = UPKEEP[project.state];
      return {
        id: project.id,
        type: project.type,
        name: PROJECT_NAMES[project.type],
        benefit: PROJECT_BENEFITS[project.type],
        region: { id: project.regionId, name: regionName },
        eraAvailable: project.eraAvailable,
        labourRequired: project.labourRequired,
        progress: project.progress,
        state: project.state,
        completedYear: project.completedYear,
        strength: project.strength,
        upkeep: status
          ? {
              status,
              requiredBuilderShare: minBuilderShare(project.type, ruleset),
              builderShare: share,
            }
          : null,
        roll: builderRoll(mine.filter((row) => row.labour + row.gold > 0)).map((entry) => ({
          rank: entry.rank,
          lineageId: entry.lineageId,
          lineageName: names.get(entry.lineageId) ?? "",
          labour: entry.labour,
          gold: entry.gold,
        })),
      };
    }),
  };
}

export type DonateResult =
  | { status: "ok"; balance: number; progress: number; labourRequired: number; gold: number }
  | { status: "not_living" }
  | { status: "no_project" }
  | { status: "not_open"; state: ProjectState }
  | { status: "insufficient_gold"; balance: number };

/**
 * Gives gold to a project. One transaction: the giver's character is locked,
 * so two gifts at once cannot spend the same gold; the gold leaves through the
 * ledger; the gift is added to the lineage's row for the year; and the project
 * moves forward by what the gold buys. Gold can go to a project and nowhere
 * else: there is no way to name another player.
 */
export async function donateToProject(
  db: Database,
  input: { userId: number; projectId: number; amount: number; ruleset: Ruleset },
): Promise<DonateResult> {
  return db.transaction(async (tx) => {
    const [giver] = await tx
      .select({
        characterId: characters.id,
        lineageId: characters.lineageId,
        worldId: characters.worldId,
        year: worlds.currentYear,
      })
      .from(characters)
      .innerJoin(lineages, eq(lineages.id, characters.lineageId))
      .innerJoin(worlds, eq(worlds.id, characters.worldId))
      .where(
        and(
          eq(lineages.userId, input.userId),
          isNull(characters.diedYear),
          eq(worlds.status, "active"),
        ),
      )
      .limit(1);
    if (!giver) return { status: "not_living" };
    const [project] = await tx
      .select()
      .from(projects)
      .where(and(eq(projects.id, input.projectId), eq(projects.worldId, giver.worldId)))
      .for("update");
    if (!project) return { status: "no_project" };
    if (project.state !== "open") return { status: "not_open", state: project.state };

    const spent = await addGoldEntry(tx, {
      characterId: giver.characterId,
      year: giver.year,
      amount: -input.amount,
      reason: "donation",
    });
    if (spent.status !== "ok") return spent;

    const [given] = await tx
      .insert(projectContributions)
      .values({
        projectId: project.id,
        lineageId: giver.lineageId,
        year: giver.year,
        gold: input.amount,
      })
      .onConflictDoUpdate({
        target: [
          projectContributions.projectId,
          projectContributions.lineageId,
          projectContributions.year,
        ],
        set: { gold: sql`${projectContributions.gold} + ${input.amount}` },
      })
      .returning({ gold: projectContributions.gold });
    const progress =
      project.progress + input.amount * input.ruleset.projectDefinitions.goldToLabour;
    await tx.update(projects).set({ progress }).where(eq(projects.id, project.id));
    return {
      status: "ok",
      balance: spent.balance,
      progress,
      labourRequired: project.labourRequired,
      gold: given!.gold,
    };
  });
}

/** What one lineage has put into each project of a world. For its owner's own view only. */
export async function loadOwnContributions(
  db: Executor,
  input: { lineageId: number; worldId: number },
): Promise<{ projectId: number; labour: number; gold: number }[]> {
  return db
    .select({
      projectId: projectContributions.projectId,
      labour: sql<number>`sum(${projectContributions.labour})`.mapWith(Number),
      gold: sql<number>`sum(${projectContributions.gold})`.mapWith(Number),
    })
    .from(projectContributions)
    .innerJoin(projects, eq(projects.id, projectContributions.projectId))
    .where(
      and(eq(projectContributions.lineageId, input.lineageId), eq(projects.worldId, input.worldId)),
    )
    .groupBy(projectContributions.projectId);
}

/** The open projects in one region: what a Build there can be aimed at. */
export async function openProjectsIn(
  db: Executor,
  input: { worldId: number; regionId: number },
): Promise<{ id: number; type: ProjectType; name: string }[]> {
  const rows = await db
    .select({ id: projects.id, type: projects.type })
    .from(projects)
    .where(
      and(
        eq(projects.worldId, input.worldId),
        eq(projects.regionId, input.regionId),
        eq(projects.state, "open"),
      ),
    )
    .orderBy(asc(projects.id));
  return rows.map((row) => ({ ...row, name: PROJECT_NAMES[row.type] }));
}

/**
 * The meteor everyone is told of, when a Planetary defence stands. Public: it
 * is the one cataclysm the whole civilization can see coming, and only ever a
 * meteor. Null when no defence stands or none is close enough to be seen.
 */
export async function loadMeteorNotice(
  db: Executor,
  ruleset: Ruleset,
): Promise<{ inYears: number } | null> {
  const [world] = await db
    .select({
      id: worlds.id,
      year: worlds.currentYear,
      seed: worlds.seed,
      warnedEvents: worlds.warnedEvents,
    })
    .from(worlds)
    .where(eq(worlds.status, "active"))
    .limit(1);
  if (!world) return null;
  const built = getModifiers(await loadYearProjects(db, world.id), world.year, ruleset);
  return meteorNotice(world.warnedEvents ?? [], world, built, ruleset);
}
