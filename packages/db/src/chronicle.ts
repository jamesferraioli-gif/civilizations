import {
  CHRONICLE_KINDS,
  type ChronicleKind,
  type FinalRecord,
  PROJECT_NAMES,
  type Ruleset,
  type YearState,
  buildEntries,
  homelandOf,
  isThousandYearRecord,
} from "@civ/rules";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Executor, Transaction } from "./client";
import {
  characters,
  chronicleEntries,
  eras,
  lineages,
  monuments,
  projectContributions,
  regions,
  worldArchives,
  worlds,
} from "./schema";

/**
 * The chronicle in the database: writing a resolved year into it, reading it
 * back a page at a time, and archiving a world when it ends.
 *
 * Everything is written inside the transaction that resolves the year, from
 * what the year's steps already worked out. Nothing is read from a player's
 * private state.
 */

type Record_ = "oldest_living" | "longest_life_world" | "longest_life_ever";

/** The latest holder of a notable-life record, from the chronicle itself. */
async function lastNotable(
  tx: Executor,
  record: Record_,
  worldId: number | null,
): Promise<{ lineageId: number; years: number } | null> {
  const [row] = await tx
    .select({ lineageIds: chronicleEntries.lineageIds, data: chronicleEntries.data })
    .from(chronicleEntries)
    .where(
      and(
        eq(chronicleEntries.kind, "notable_life"),
        eq(chronicleEntries.eventRef, record),
        worldId === null ? undefined : eq(chronicleEntries.worldId, worldId),
      ),
    )
    .orderBy(desc(chronicleEntries.id))
    .limit(1);
  if (!row) return null;
  return { lineageId: row.lineageIds[0] ?? 0, years: Number(row.data.years ?? 0) };
}

/**
 * Writes one resolved year into the chronicle, with any monument it left.
 * Called inside the year's transaction. A year written twice adds nothing: each
 * entry has one place, by world, year, kind and what it is about.
 */
export async function writeChronicleForYear(
  tx: Transaction,
  input: { before: YearState; after: YearState; ruleset: Ruleset },
): Promise<{ entries: number; monuments: number }> {
  const { before, after, ruleset } = input;
  const worldId = before.world.id;
  const year = before.world.year;
  const wasAlive = new Set(
    before.characters.filter((character) => character.alive).map((character) => character.id),
  );
  const deaths = after.characters
    .filter((character) => !character.alive && wasAlive.has(character.id))
    .map((character) => ({
      characterId: character.id,
      lineageId: character.lineageId,
      cause: character.causeOfDeath ?? "unknown",
      regionId: character.regionId,
      age: Math.max(year - character.bornYear, 0),
    }));

  // Projects finished this year, with their rolls as they now stand.
  const finished = (after.projectList ?? []).filter(
    (project) => project.completedYear === year && project.id !== null,
  );
  const given =
    finished.length > 0
      ? await tx
          .select({
            projectId: projectContributions.projectId,
            lineageId: projectContributions.lineageId,
            total:
              sql<number>`sum(${projectContributions.labour} + ${projectContributions.gold})`.mapWith(
                Number,
              ),
          })
          .from(projectContributions)
          .where(
            inArray(
              projectContributions.projectId,
              finished.map((project) => project.id!),
            ),
          )
          .groupBy(projectContributions.projectId, projectContributions.lineageId)
      : [];

  // Notable lives: only when a record changes hands.
  const notable: { record: Record_; lineageId: number; years: number }[] = [];
  // Bots hold no records: they are passed over for every notable life.
  const bots = new Set(
    (await tx.select({ id: lineages.id }).from(lineages).where(eq(lineages.isBot, true))).map(
      (row) => row.id,
    ),
  );
  const living = after.characters.filter(
    (character) => character.alive && !bots.has(character.lineageId),
  );
  const oldest = [...living].sort((a, b) => a.bornYear - b.bornYear || a.id - b.id)[0];
  if (oldest) {
    const held = await lastNotable(tx, "oldest_living", worldId);
    if (!held || held.lineageId !== oldest.lineageId) {
      notable.push({
        record: "oldest_living",
        lineageId: oldest.lineageId,
        years: year - oldest.bornYear,
      });
    }
  }
  const longest = deaths
    .filter((death) => !bots.has(death.lineageId))
    .sort((a, b) => b.age - a.age || a.characterId - b.characterId)[0];
  if (longest && longest.age > 0) {
    const inWorld = await lastNotable(tx, "longest_life_world", worldId);
    if (!inWorld || longest.age > inWorld.years) {
      notable.push({
        record: "longest_life_world",
        lineageId: longest.lineageId,
        years: longest.age,
      });
    }
    // Across every world: against the best any lineage has on record, and the last one written.
    const ever = await lastNotable(tx, "longest_life_ever", null);
    const [best] = await tx
      .select({ years: sql<number>`coalesce(max(${lineages.longestLife}), 0)`.mapWith(Number) })
      .from(lineages)
      .where(sql`${lineages.id} <> ${longest.lineageId}`);
    if (longest.age > (ever?.years ?? 0) && longest.age >= (best?.years ?? 0)) {
      notable.push({
        record: "longest_life_ever",
        lineageId: longest.lineageId,
        years: longest.age,
      });
    }
  }

  const named = new Set<number>([
    ...deaths.map((death) => death.lineageId),
    ...(after.discoveries ?? []).map((discovery) => discovery.lineageId),
    ...given.map((row) => row.lineageId),
    ...notable.map((entry) => entry.lineageId),
  ]);
  const nameRows =
    named.size > 0
      ? await tx
          .select({ id: lineages.id, name: lineages.name })
          .from(lineages)
          .where(inArray(lineages.id, [...named]))
      : [];
  const eraRows = await tx.select({ number: eras.number, name: eras.name }).from(eras);
  const struck = after.summary.cataclysm as { living?: number; deaths?: number } | undefined;

  const built = buildEntries(
    {
      year,
      era: {
        before: before.world.era,
        after: after.world.era,
        names: new Map(eraRows.map((row) => [row.number, row.name])),
      },
      attrition: after.attrition ?? null,
      cataclysm: after.cataclysm ?? null,
      cataclysmCount:
        after.cataclysm && typeof struck?.living === "number" && typeof struck.deaths === "number"
          ? { living: struck.living, deaths: struck.deaths }
          : null,
      deaths,
      discoveries: (after.discoveries ?? []).map(({ characterId, lineageId, kind }) => ({
        characterId,
        lineageId,
        kind,
      })),
      completedProjects: finished.map((project) => ({
        id: project.id,
        type: project.type,
        name: PROJECT_NAMES[project.type],
        regionId: project.regionId,
        roll: given.filter((row) => row.projectId === project.id),
      })),
      notable,
      lineageNames: new Map(nameRows.map((row) => [row.id, row.name])),
      regionNames: new Map(after.regions.map((region) => [region.id, region.name])),
      homelandId: homelandOf(after.regions)?.id ?? after.regions[0]?.id ?? 0,
    },
    ruleset,
  );

  // In batches: a bad year can hold thousands of deaths.
  const BATCH = 500;
  for (let start = 0; start < built.entries.length; start += BATCH) {
    await tx
      .insert(chronicleEntries)
      .values(
        built.entries.slice(start, start + BATCH).map((entry) => ({
          worldId,
          year,
          kind: entry.kind,
          eventRef: entry.eventRef,
          text: entry.text,
          lineageIds: entry.lineageIds,
          data: entry.data as unknown as Record<string, unknown>,
        })),
      )
      .onConflictDoNothing();
  }
  if (built.monuments.length > 0) {
    await tx
      .insert(monuments)
      .values(built.monuments.map((monument) => ({ worldId, year, ...monument })))
      .onConflictDoNothing();
  }
  return { entries: built.entries.length, monuments: built.monuments.length };
}

export interface ChronicleRow {
  id: number;
  worldId: number;
  year: number;
  kind: ChronicleKind;
  text: string;
  lineageIds: number[];
  /** The lineages among them that can still be linked to: not deleted, not anonymised. */
  linkable: number[];
  data: Record<string, unknown>;
  /** For a die-off or cataclysm that left a monument: its id. */
  monumentId: number | null;
}

export const CHRONICLE_PAGE = 50;
export const CHRONICLE_PAGE_MAX = 100;

/**
 * A page of the chronicle, in year order, then in the order written. The
 * cursor is the last (year, id) seen, so a page never shifts as new years are
 * added. Null world: the active one.
 */
export async function loadChronicle(
  db: Executor,
  filter: {
    worldId?: number | null;
    from?: number | null;
    to?: number | null;
    kind?: ChronicleKind | null;
    /** Leave out single deaths and discoveries: the events of the world, not of each life. */
    highlights?: boolean;
    /** Newest years first. The chronicle's own order is oldest first. */
    newestFirst?: boolean;
    cursor?: { year: number; id: number } | null;
    limit?: number;
  },
): Promise<{
  world: { id: number; number: number; year: number; status: string } | null;
  entries: ChronicleRow[];
  next: { year: number; id: number } | null;
}> {
  const [world] = await db
    .select({
      id: worlds.id,
      number: worlds.number,
      year: worlds.currentYear,
      status: worlds.status,
    })
    .from(worlds)
    .where(filter.worldId ? eq(worlds.id, filter.worldId) : eq(worlds.status, "active"))
    .limit(1);
  if (!world) return { world: null, entries: [], next: null };
  const limit = Math.min(Math.max(filter.limit ?? CHRONICLE_PAGE, 1), CHRONICLE_PAGE_MAX);
  const after = filter.cursor;
  const down = filter.newestFirst === true;
  const beyond = after
    ? down
      ? or(
          sql`${chronicleEntries.year} < ${after.year}`,
          and(eq(chronicleEntries.year, after.year), gt(chronicleEntries.id, after.id)),
        )
      : or(
          gt(chronicleEntries.year, after.year),
          and(eq(chronicleEntries.year, after.year), gt(chronicleEntries.id, after.id)),
        )
    : undefined;
  const rows = await db
    .select()
    .from(chronicleEntries)
    .where(
      and(
        eq(chronicleEntries.worldId, world.id),
        filter.from ? gte(chronicleEntries.year, filter.from) : undefined,
        filter.to ? lte(chronicleEntries.year, filter.to) : undefined,
        filter.kind ? eq(chronicleEntries.kind, filter.kind) : undefined,
        filter.highlights && !filter.kind
          ? sql`${chronicleEntries.kind} not in ('death', 'discovery')`
          : undefined,
        beyond,
      ),
    )
    .orderBy(
      down ? desc(chronicleEntries.year) : asc(chronicleEntries.year),
      asc(chronicleEntries.id),
    )
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    world,
    entries: await decorate(db, page),
    next: rows.length > limit && last ? { year: last.year, id: last.id } : null,
  };
}

/** Adds what a reader needs to each stored entry: which names can be linked, and any monument. */
async function decorate(
  db: Executor,
  page: (typeof chronicleEntries.$inferSelect)[],
): Promise<ChronicleRow[]> {
  if (page.length === 0) return [];
  const ids = [...new Set(page.flatMap((row) => row.lineageIds))];
  const alive =
    ids.length > 0
      ? await db
          .select({ id: lineages.id })
          .from(lineages)
          .where(and(inArray(lineages.id, ids), isNull(lineages.retiredAt)))
      : [];
  const linkable = new Set(alive.map((row) => row.id));
  const stones = await db
    .select({
      id: monuments.id,
      worldId: monuments.worldId,
      year: monuments.year,
      eventRef: monuments.eventRef,
    })
    .from(monuments)
    .where(
      and(
        inArray(monuments.worldId, [...new Set(page.map((row) => row.worldId))]),
        inArray(monuments.year, [...new Set(page.map((row) => row.year))]),
      ),
    );
  return page.map((row) => ({
    id: row.id,
    worldId: row.worldId,
    year: row.year,
    kind: row.kind,
    text: row.text,
    lineageIds: row.lineageIds,
    linkable: row.lineageIds.filter((id) => linkable.has(id)),
    data: row.data,
    monumentId:
      stones.find(
        (stone) =>
          stone.worldId === row.worldId &&
          stone.year === row.year &&
          stone.eventRef === row.eventRef,
      )?.id ?? null,
  }));
}

/**
 * Entries in the order they were written, after a given one. For the live feed:
 * a year's entries once it is saved, and what a reader missed while away.
 */
export async function loadChronicleAfter(
  db: Executor,
  filter: { afterId: number; worldId?: number; year?: number; limit: number },
): Promise<ChronicleRow[]> {
  const rows = await db
    .select()
    .from(chronicleEntries)
    .where(
      and(
        gt(chronicleEntries.id, filter.afterId),
        filter.worldId ? eq(chronicleEntries.worldId, filter.worldId) : undefined,
        filter.year ? eq(chronicleEntries.year, filter.year) : undefined,
      ),
    )
    .orderBy(asc(chronicleEntries.id))
    .limit(filter.limit);
  return decorate(db, rows);
}

export interface MonumentView {
  id: number;
  worldId: number;
  worldNumber: number;
  year: number;
  regionId: number | null;
  regionName: string | null;
  tollPct: number;
  /** The chronicle's sentence for the event it remembers. */
  text: string | null;
  kind: ChronicleKind | null;
  /** Every lineage lost, with its name as it is now. Gone lineages are not named. */
  lost: { lineageId: number; name: string }[];
  lostCount: number;
}

/** One monument: where it stands, what it remembers and who was lost. */
export async function loadMonument(db: Executor, id: number): Promise<MonumentView | null> {
  const [stone] = await db
    .select({
      id: monuments.id,
      worldId: monuments.worldId,
      worldNumber: worlds.number,
      year: monuments.year,
      eventRef: monuments.eventRef,
      regionId: monuments.regionId,
      tollPct: monuments.tollPct,
      lineageIds: monuments.lineageIds,
    })
    .from(monuments)
    .innerJoin(worlds, eq(worlds.id, monuments.worldId))
    .where(eq(monuments.id, id));
  if (!stone) return null;
  const [entry] = await db
    .select({ text: chronicleEntries.text, kind: chronicleEntries.kind })
    .from(chronicleEntries)
    .where(
      and(
        eq(chronicleEntries.worldId, stone.worldId),
        eq(chronicleEntries.year, stone.year),
        eq(chronicleEntries.eventRef, stone.eventRef),
        sql`${chronicleEntries.kind} in ('die_off', 'cataclysm')`,
      ),
    )
    .limit(1);
  const [region] = stone.regionId
    ? await db.select({ name: regions.name }).from(regions).where(eq(regions.id, stone.regionId))
    : [];
  const named =
    stone.lineageIds.length > 0
      ? await db
          .select({ id: lineages.id, name: lineages.name })
          .from(lineages)
          .where(and(inArray(lineages.id, stone.lineageIds), isNull(lineages.retiredAt)))
          .orderBy(asc(lineages.name))
      : [];
  return {
    id: stone.id,
    worldId: stone.worldId,
    worldNumber: stone.worldNumber,
    year: stone.year,
    regionId: stone.regionId,
    regionName: region?.name ?? null,
    tollPct: stone.tollPct,
    text: entry?.text ?? null,
    kind: entry?.kind ?? null,
    lost: named.map((row) => ({ lineageId: row.id, name: row.name })),
    lostCount: stone.lineageIds.length,
  };
}

/** The notable lives of the active world as they stand: the latest holder of each record. */
export async function loadNotableLives(
  db: Executor,
): Promise<{ record: Record_; lineageId: number; name: string; years: number; year: number }[]> {
  const [world] = await db
    .select({ id: worlds.id, year: worlds.currentYear })
    .from(worlds)
    .where(eq(worlds.status, "active"))
    .limit(1);
  const out: { record: Record_; lineageId: number; name: string; years: number; year: number }[] =
    [];
  for (const record of ["oldest_living", "longest_life_world", "longest_life_ever"] as const) {
    const [row] = await db
      .select({
        year: chronicleEntries.year,
        lineageIds: chronicleEntries.lineageIds,
        data: chronicleEntries.data,
        text: chronicleEntries.text,
      })
      .from(chronicleEntries)
      .where(
        and(
          eq(chronicleEntries.kind, "notable_life"),
          eq(chronicleEntries.eventRef, record),
          record === "longest_life_ever" || !world
            ? undefined
            : eq(chronicleEntries.worldId, world.id),
        ),
      )
      .orderBy(desc(chronicleEntries.id))
      .limit(1);
    if (!row) continue;
    const lineageId = row.lineageIds[0] ?? 0;
    const [lineage] = await db
      .select({ name: lineages.name })
      .from(lineages)
      .where(eq(lineages.id, lineageId));
    let years = Number(row.data.years ?? 0);
    if (record === "oldest_living") {
      // The entry holds the age when the record changed hands; the holder has aged since.
      // The open year has not been lived yet, so the age is counted to the last one resolved.
      if (!world) continue;
      const [alive] = await db
        .select({ bornYear: characters.bornYear })
        .from(characters)
        .where(
          and(
            eq(characters.lineageId, lineageId),
            eq(characters.worldId, world.id),
            isNull(characters.diedYear),
          ),
        );
      if (!alive) continue;
      years = Math.max(years, world.year - 1 - alive.bornYear);
    }
    out.push({ record, lineageId, name: lineage?.name ?? "", years, year: row.year });
  }
  return out;
}

/**
 * Archives a world as it ends. Called in the transaction that closes it. One
 * row a world: closing it twice writes nothing more. Planets are counted from
 * the Planets part once it exists; until then a world has none.
 */
export async function archiveWorld(
  tx: Executor,
  input: {
    worldId: number;
    record: FinalRecord;
    ruleset: Ruleset;
    planets?: { settled: number; alive: number };
  },
): Promise<void> {
  const planets = input.planets ?? { settled: 0, alive: 0 };
  await tx
    .insert(worldArchives)
    .values({
      worldId: input.worldId,
      furthestEra: input.record.furthest_era,
      yearsLasted: input.record.years_lasted,
      cause: input.record.cause,
      planetsSettled: planets.settled,
      planetsAlive: planets.alive,
      thousandYear: isThousandYearRecord(
        { yearsLasted: input.record.years_lasted, planetsAlive: planets.alive },
        input.ruleset,
      ),
    })
    .onConflictDoNothing();
}

/** Archives every ended world that has no archive yet, from the record written on it. Run on deploy. */
export async function backfillWorldArchives(tx: Executor, ruleset: Ruleset): Promise<number> {
  const missing = await tx
    .select({
      id: worlds.id,
      finalRecord: worlds.finalRecord,
      year: worlds.currentYear,
      era: worlds.era,
    })
    .from(worlds)
    .leftJoin(worldArchives, eq(worldArchives.worldId, worlds.id))
    .where(and(eq(worlds.status, "ended"), isNull(worldArchives.id)));
  for (const world of missing) {
    const stored = (world.finalRecord ?? {}) as Partial<FinalRecord>;
    await archiveWorld(tx, {
      worldId: world.id,
      record: {
        years_lasted: stored.years_lasted ?? world.year,
        furthest_era: stored.furthest_era ?? world.era,
        cause: stored.cause ?? "unknown",
        last_population: stored.last_population ?? 0,
        knowledge: stored.knowledge ?? 0,
      },
      ruleset,
    });
  }
  return missing.length;
}

export interface HallWorld {
  worldId: number;
  number: number;
  furthestEra: number;
  furthestEraName: string;
  yearsLasted: number;
  cause: string;
  planetsSettled: number;
  planetsAlive: number;
  thousandYear: boolean;
  endedAt: Date | null;
}

/** The hall of worlds: every ended world, newest first, and the records kept across them all. */
export async function loadHall(db: Executor): Promise<{
  worlds: HallWorld[];
  records: {
    longestLivedLineage: {
      lineageId: number;
      name: string;
      years: number;
      linkable: boolean;
    } | null;
    longestWorld: { number: number; years: number } | null;
    furthestEra: { number: number; era: number; eraName: string } | null;
  };
}> {
  const rows = await db
    .select({
      archive: worldArchives,
      number: worlds.number,
      endedAt: worlds.endedAt,
      eraName: eras.name,
    })
    .from(worldArchives)
    .innerJoin(worlds, eq(worlds.id, worldArchives.worldId))
    .leftJoin(eras, eq(eras.number, worldArchives.furthestEra))
    .orderBy(desc(worlds.number));
  const list: HallWorld[] = rows.map((row) => ({
    worldId: row.archive.worldId,
    number: row.number,
    furthestEra: row.archive.furthestEra,
    furthestEraName: row.eraName ?? `Era ${row.archive.furthestEra}`,
    yearsLasted: row.archive.yearsLasted,
    cause: row.archive.cause,
    planetsSettled: row.archive.planetsSettled,
    planetsAlive: row.archive.planetsAlive,
    thousandYear: row.archive.thousandYear,
    endedAt: row.endedAt,
  }));
  // The longest life is read from each lineage's own record, so a deleted
  // character still counts. Bots hold no records.
  const [oldest] = await db
    .select({
      id: lineages.id,
      name: lineages.name,
      years: lineages.longestLife,
      retiredAt: lineages.retiredAt,
    })
    .from(lineages)
    .where(and(eq(lineages.isBot, false), gt(lineages.longestLife, 0)))
    .orderBy(desc(lineages.longestLife), asc(lineages.id))
    .limit(1);
  const longest = [...list].sort((a, b) => b.yearsLasted - a.yearsLasted || a.number - b.number)[0];
  const furthest = [...list].sort(
    (a, b) => b.furthestEra - a.furthestEra || a.number - b.number,
  )[0];
  return {
    worlds: list,
    records: {
      longestLivedLineage: oldest
        ? {
            lineageId: oldest.id,
            name: oldest.name,
            years: oldest.years,
            linkable: oldest.retiredAt === null,
          }
        : null,
      longestWorld: longest ? { number: longest.number, years: longest.yearsLasted } : null,
      furthestEra: furthest
        ? { number: furthest.number, era: furthest.furthestEra, eraName: furthest.furthestEraName }
        : null,
    },
  };
}

export { CHRONICLE_KINDS };
