import { loadYearProjects } from "./projects";
import { sql } from "drizzle-orm";
import type { Database } from "./client";

/**
 * Public, read-only views for the world view: the world as it stands or as it
 * stood at the end of a past year, the figures in a region, a lineage's public
 * card, a region's burial ground, rankings and search.
 *
 * Everything here is public. Nothing reads an action, a dilemma answer or gold,
 * and no function here may ever return one.
 */

async function rows<T>(db: Database, query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(query)) as unknown as T[];
}

export interface ViewWorld {
  id: number;
  number: number;
  status: "active" | "ended";
  /** The year being lived now, or the last year of an ended world. */
  currentYear: number;
  /** The last year that has been resolved. 0 when none has. */
  lastResolvedYear: number;
  era: number;
}

export interface ViewRegion {
  id: number;
  discovered: boolean;
  /** Null while the region is undiscovered: nothing about it is public yet. */
  name: string | null;
  terrain: string | null;
  /** "land" today. Colonies and ships arrive with the space eras. */
  kind: string;
  population: number;
  capacity: number;
}

export interface ViewCataclysm {
  id: number;
  year: number;
  tier: string;
  type: string;
  regionIds: number[];
  effectYears: number;
  /** The last year its effect is felt. */
  endsYear: number;
}

export interface ViewMonument {
  /** The year of the die-off. One monument per year at most. */
  id: number;
  year: number;
  regionId: number;
  cause: string;
  deaths: number;
  /** Share of the living who died, 0 to 1. */
  toll: number;
}

export interface WorldSnapshot {
  world: ViewWorld;
  /** The year shown. Equal to the world's current year when live. */
  year: number;
  live: boolean;
  regions: ViewRegion[];
  /** Cataclysms whose effect covers the year shown. */
  cataclysms: ViewCataclysm[];
  /** Die-offs of more than the given share, up to the year shown. */
  monuments: ViewMonument[];
  /** Years with a cataclysm, for the timeline's marks. */
  cataclysmYears: number[];
  /**
   * The shared projects standing in the year shown. Live: every project as it
   * is now. A past year: those that had been finished by then.
   */
  projects: ViewProject[];
}

export interface ViewProject {
  id: number;
  type: string;
  regionId: number;
  progress: number;
  labourRequired: number;
  state: "building" | "finished" | "decayed" | "destroyed";
}

const SCENE_STATE = {
  open: "building",
  complete: "finished",
  decaying: "decayed",
  ruined: "decayed",
  destroyed: "destroyed",
} as const;

/** The projects to draw for a year of a world. */
async function viewProjects(
  db: Database,
  worldId: number,
  year: number,
  live: boolean,
): Promise<ViewProject[]> {
  const rows = await loadYearProjects(db, worldId);
  return rows
    .filter((row) => live || (row.completedYear !== null && row.completedYear <= year))
    .map((row) => ({
      id: row.id!,
      type: row.type,
      regionId: row.regionId,
      progress: row.progress,
      labourRequired: row.labourRequired,
      state: live ? SCENE_STATE[row.state] : "finished",
    }));
}

async function findWorld(db: Database, worldId: number | null): Promise<ViewWorld | null> {
  const found = await rows<{
    id: string;
    number: number;
    status: "active" | "ended";
    current_year: number;
    era: number;
    last_resolved: number;
  }>(
    db,
    sql`
      select w.id, w.number, w.status, w.current_year, w.era,
        coalesce((select max(year) from year_results where world_id = w.id), 0)::int as last_resolved
      from worlds as w
      where ${worldId === null ? sql`true` : sql`w.id = ${worldId}`}
      order by (w.status = 'active') desc, w.number desc
      limit 1
    `,
  );
  const world = found[0];
  if (!world) return null;
  return {
    id: Number(world.id),
    number: world.number,
    status: world.status,
    currentYear: world.current_year,
    lastResolvedYear: world.last_resolved,
    era: world.era,
  };
}

export type SnapshotResult =
  | { status: "ok"; snapshot: WorldSnapshot }
  | { status: "no_world" }
  | { status: "no_such_year"; lastYear: number };

/**
 * The world as it stood at the end of `year`, or as it stands now when `year`
 * is null. Built from the permanent record (characters are never deleted, and
 * each cataclysm has its own row), so any past year can be rebuilt exactly.
 *
 * `monumentToll` is the share of the living that must die in one year for the
 * year to leave a monument.
 */
export async function loadWorldSnapshot(
  db: Database,
  options: { worldId?: number | null; year?: number | null; monumentToll: number },
): Promise<SnapshotResult> {
  const world = await findWorld(db, options.worldId ?? null);
  if (!world) return { status: "no_world" };

  const liveYear = world.currentYear;
  // An ended world stops at the last year it resolved.
  const lastYear = world.status === "active" ? liveYear : Math.max(world.lastResolvedYear, 1);
  const year = options.year ?? lastYear;
  if (year < 1 || year > lastYear) return { status: "no_such_year", lastYear };
  const live = world.status === "active" && year === liveYear;

  const regionRows = await rows<{
    id: string;
    name: string;
    terrain: string;
    capacity: number;
    discovered: boolean;
    population: number;
  }>(
    db,
    sql`
      select r.id, r.name, r.terrain, r.capacity, r.discovered,
        (
          select count(*)::int from characters as c
          where c.region_id = r.id and c.born_year <= ${year}
            and (c.died_year is null or c.died_year > ${year})
        ) as population
      from regions as r
      where r.world_id = ${world.id}
      order by r.id
    `,
  );

  const cataclysmRows = await rows<{
    id: string;
    year: number;
    tier: string;
    type: string;
    region_ids: string[];
    effect_years: number;
  }>(
    db,
    sql`
      select id, year, tier, type, region_ids, effect_years
      from cataclysms
      where world_id = ${world.id} and year <= ${year}
      order by year
    `,
  );
  const cataclysms: ViewCataclysm[] = cataclysmRows.map((row) => ({
    id: Number(row.id),
    year: row.year,
    tier: row.tier,
    type: row.type,
    regionIds: row.region_ids.map(Number),
    effectYears: row.effect_years,
    endsYear: row.year + row.effect_years,
  }));

  const dieOffs = await rows<{ year: number; summary: unknown }>(
    db,
    sql`
      select year, summary from year_results
      where world_id = ${world.id} and year <= ${year}
        and (summary #>> '{population,start}')::float8 > 0
        and (summary #>> '{population,deaths}')::float8
          > ${options.monumentToll} * (summary #>> '{population,start}')::float8
      order by year
    `,
  );
  const homeland = regionRows.find((region) => region.discovered) ?? regionRows[0];
  const monuments: ViewMonument[] = homeland
    ? dieOffs.map((row) => {
        const summary = row.summary as {
          population?: { start?: number; deaths?: number };
          deathsByCause?: Record<string, number>;
        };
        const deaths = summary.population?.deaths ?? 0;
        const start = summary.population?.start ?? 1;
        const struck = cataclysms.find((cataclysm) => cataclysm.year === row.year);
        const [worstCause] = Object.entries(summary.deathsByCause ?? {}).sort(
          ([, a], [, b]) => b - a,
        );
        return {
          id: row.year,
          year: row.year,
          regionId: struck?.regionIds[0] ?? Number(homeland.id),
          cause: struck?.type ?? worstCause?.[0] ?? "unknown",
          deaths,
          toll: deaths / start,
        };
      })
    : [];

  return {
    status: "ok",
    snapshot: {
      world,
      year,
      live,
      regions: regionRows.map((row) => ({
        id: Number(row.id),
        discovered: row.discovered,
        name: row.discovered ? row.name : null,
        terrain: row.discovered ? row.terrain : null,
        kind: "land",
        population: row.discovered ? row.population : 0,
        capacity: row.discovered ? row.capacity : 0,
      })),
      cataclysms: cataclysms.filter((cataclysm) => cataclysm.endsYear >= year),
      monuments,
      cataclysmYears: cataclysms.map((cataclysm) => cataclysm.year),
      projects: await viewProjects(db, world.id, year, live),
    },
  };
}

export interface ViewFigure {
  /** The lineage's id: what the card and follow routes take. */
  id: number;
  name: string;
  /** Null until skills exist. */
  skillId: string | null;
  /** Fixed for the character's whole life: where the figure lives, and how it moves. */
  seed: number;
  /**
   * What the character did in the last year that has been resolved: the action
   * chosen, or the default it fell back on when the turn was missed. Null for
   * someone born too recently to have had a turn. Today's choice is never
   * here: it stays secret until the year resolves.
   */
  lastAction: string | null;
}

/** The most figures one region returns. Beyond it the scene shows a crowd. */
export const FIGURE_LIMIT = 2500;

/**
 * The living lineages in a discovered region: who stands there, and nothing
 * else. With `year`, those who were alive at the end of that year.
 * Returns null for a region that does not exist or is still undiscovered.
 */
export async function loadRegionFigures(
  db: Database,
  regionId: number,
  year: number | null,
  /**
   * A lineage that must be in the answer if it lives here, however crowded the
   * region is: the one the viewer asked to be taken to.
   */
  include: number | null = null,
): Promise<ViewFigure[] | null> {
  const region = await rows<{ discovered: boolean; current_year: number }>(
    db,
    sql`
      select r.discovered, w.current_year from regions as r
      join worlds as w on w.id = r.world_id
      where r.id = ${regionId}
    `,
  );
  if (!region[0]?.discovered) return null;
  // Live, the last resolved year is the one before the year now being lived.
  // Looking back at year n, it is year n itself: the world as that year ended.
  const actedIn = year ?? region[0].current_year - 1;
  const found = await rows<{
    lineage_id: string;
    name: string;
    character_id: string;
    last_action: string | null;
  }>(
    db,
    sql`
      select c.lineage_id, l.name, c.id as character_id,
        case when c.born_year <= ${actedIn}
          then coalesce(a.action_type, c.default_action)
        end as last_action
      from characters as c
      join lineages as l on l.id = c.lineage_id
      left join actions as a on a.character_id = c.id and a.year = ${actedIn}
      where c.region_id = ${regionId}
        and ${
          year === null
            ? sql`c.died_year is null`
            : sql`c.born_year <= ${year} and (c.died_year is null or c.died_year > ${year})`
        }
      order by ${include === null ? sql`` : sql`(c.lineage_id = ${include}) desc,`} c.id
      limit ${FIGURE_LIMIT}
    `,
  );
  return found.map((row) => ({
    id: Number(row.lineage_id),
    name: row.name,
    skillId: null,
    seed: positionSeed(Number(row.character_id)),
    lastAction: row.last_action,
  }));
}

/** A fixed, well-spread 31-bit number for a character id. */
export function positionSeed(characterId: number): number {
  let hash = Math.imul(characterId ^ 0x9e3779b9, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash & 0x7fffffff;
}

export interface LineageCard {
  id: number;
  name: string;
  status: "living" | "queued" | "dead" | "unborn";
  /** The current life, or the life being lived in the year asked for. */
  life: {
    worldNumber: number;
    bornYear: number;
    years: number;
    regionId: number;
    regionName: string;
    /** Null until skills exist. */
    skill: string | null;
    skillLevel: number | null;
  } | null;
  /** Place in the line, counted from 1. Null unless queued. */
  queuePosition: number | null;
  record: {
    lives: number;
    longestLife: number;
    erasWitnessed: number;
    dieOffsSurvived: number;
    goalsCompleted: number;
    discoveries: number;
    /** 0 until shared projects exist. */
    projectsContributed: number;
  };
  /** Lives already ended, newest first. */
  pastLives: {
    worldNumber: number;
    bornYear: number;
    diedYear: number;
    cause: string;
    regionName: string;
  }[];
}

/**
 * A lineage's public card. With `at`, the card as of the end of that year in
 * that world: the life shown is the one being lived then, and later lives are
 * left out. Never holds an action, a dilemma answer or gold.
 */
export async function loadLineageCard(
  db: Database,
  lineageId: number,
  at: { worldId: number; year: number } | null = null,
): Promise<LineageCard | null> {
  const found = await rows<{
    id: string;
    name: string;
    lives: number;
    longest_life: number;
    eras_witnessed: number;
    die_offs_survived: number;
    goals_completed: number;
    discoveries: number;
  }>(
    db,
    sql`
      select id, name, lives, longest_life, eras_witnessed, die_offs_survived,
        goals_completed, discoveries
      from lineages where id = ${lineageId} and retired_at is null
    `,
  );
  const lineage = found[0];
  if (!lineage) return null;

  const lifeRows = await rows<{
    world_id: string;
    world_number: number;
    current_year: number;
    born_year: number;
    died_year: number | null;
    cause_of_death: string | null;
    region_id: string;
    region_name: string;
  }>(
    db,
    sql`
      select c.world_id, w.number as world_number, w.current_year, c.born_year, c.died_year,
        c.cause_of_death, c.region_id, r.name as region_name
      from characters as c
      join worlds as w on w.id = c.world_id
      join regions as r on r.id = c.region_id
      where c.lineage_id = ${lineageId}
      order by w.number desc, c.born_year desc
    `,
  );

  const atWorld = at
    ? (
        await rows<{ number: number }>(db, sql`select number from worlds where id = ${at.worldId}`)
      )[0]
    : undefined;
  // In replay, forget everything that had not happened yet.
  const known = lifeRows.filter(
    (row) =>
      !at ||
      !atWorld ||
      row.world_number < atWorld.number ||
      (Number(row.world_id) === at.worldId && row.born_year <= at.year),
  );
  const alive = (row: (typeof lifeRows)[number]) =>
    at && Number(row.world_id) === at.worldId
      ? row.died_year === null || row.died_year > at.year
      : row.died_year === null;
  const current = known.find(alive);
  const asOfYear = (row: (typeof lifeRows)[number]) =>
    at && Number(row.world_id) === at.worldId ? at.year : row.current_year;

  let queuePosition: number | null = null;
  if (!current && !at) {
    const place = await rows<{ position: number }>(
      db,
      sql`
        select (
          select count(*)::int from queue_entries as ahead
          join lineages as other on other.id = ahead.lineage_id
          where ahead.world_id = mine.world_id
            and (other.is_bot, ahead.joined_at, ahead.id)
              <= (own.is_bot, mine.joined_at, mine.id)
        ) as position
        from queue_entries as mine
        join lineages as own on own.id = mine.lineage_id
        join worlds as w on w.id = mine.world_id and w.status = 'active'
        where mine.lineage_id = ${lineageId}
      `,
    );
    queuePosition = place[0]?.position ?? null;
  }

  const past = known.filter((row) => row !== current && row.died_year !== null);
  return {
    id: Number(lineage.id),
    name: lineage.name,
    status: current
      ? "living"
      : queuePosition !== null
        ? "queued"
        : past.length > 0
          ? "dead"
          : "unborn",
    life: current
      ? {
          worldNumber: current.world_number,
          bornYear: current.born_year,
          years: Math.max(0, asOfYear(current) - current.born_year),
          regionId: Number(current.region_id),
          regionName: current.region_name,
          skill: null,
          skillLevel: null,
        }
      : null,
    queuePosition,
    record: {
      lives: lineage.lives,
      longestLife: lineage.longest_life,
      erasWitnessed: lineage.eras_witnessed,
      dieOffsSurvived: lineage.die_offs_survived,
      goalsCompleted: lineage.goals_completed,
      discoveries: lineage.discoveries,
      projectsContributed: 0,
    },
    pastLives: past.map((row) => ({
      worldNumber: row.world_number,
      bornYear: row.born_year,
      diedYear: row.died_year!,
      cause: row.cause_of_death ?? "unknown",
      regionName: row.region_name,
    })),
  };
}

export interface BurialGround {
  /** Lineages whose last life ended in this region and who are not living now. Newest first. */
  dead: { lineageId: number; name: string; diedYear: number; cause: string; queued: boolean }[];
  /** How many more there are than were returned. */
  more: number;
}

export const BURIAL_LIMIT = 300;

/** A region's burial ground. Null for a region that does not exist or is undiscovered. */
export async function loadBurialGround(
  db: Database,
  regionId: number,
): Promise<BurialGround | null> {
  const region = await rows<{ discovered: boolean; world_id: string }>(
    db,
    sql`select discovered, world_id from regions where id = ${regionId}`,
  );
  if (!region[0]?.discovered) return null;
  const found = await rows<{
    lineage_id: string;
    name: string;
    died_year: number;
    cause_of_death: string;
    queued: boolean;
    total: number;
  }>(
    db,
    sql`
      with last_death as (
        select distinct on (c.lineage_id) c.lineage_id, c.died_year, c.cause_of_death
        from characters as c
        where c.region_id = ${regionId} and c.died_year is not null
          and not exists (
            select 1 from characters as living
            where living.lineage_id = c.lineage_id and living.died_year is null
          )
        order by c.lineage_id, c.died_year desc
      )
      select d.lineage_id, l.name, d.died_year, d.cause_of_death,
        exists (
          select 1 from queue_entries as q
          where q.lineage_id = d.lineage_id and q.world_id = ${Number(region[0].world_id)}
        ) as queued,
        (count(*) over ())::int as total
      from last_death as d
      join lineages as l on l.id = d.lineage_id and l.retired_at is null
      order by d.died_year desc, d.lineage_id
      limit ${BURIAL_LIMIT}
    `,
  );
  return {
    dead: found.map((row) => ({
      lineageId: Number(row.lineage_id),
      name: row.name,
      diedYear: row.died_year,
      cause: row.cause_of_death,
      queued: row.queued,
    })),
    more: Math.max(0, (found[0]?.total ?? 0) - found.length),
  };
}

export const RANKING_KINDS = [
  "oldest_living",
  "longest_life",
  "most_lives",
  "most_discoveries",
] as const;
export type RankingKind = (typeof RANKING_KINDS)[number];

export interface RankingEntry {
  lineageId: number;
  name: string;
  value: number;
  /** Where the lineage stands now. Null when it has no living character. */
  regionId: number | null;
}

/** The top lineages of one kind, among those living in the active world. */
export async function loadRanking(
  db: Database,
  kind: RankingKind,
  limit: number,
): Promise<RankingEntry[]> {
  const value = {
    oldest_living: sql`(w.current_year - c.born_year)`,
    longest_life: sql`greatest(l.longest_life, w.current_year - c.born_year)`,
    most_lives: sql`l.lives`,
    most_discoveries: sql`l.discoveries`,
  }[kind];
  const found = await rows<{ lineage_id: string; name: string; value: number; region_id: string }>(
    db,
    sql`
      select l.id as lineage_id, l.name, (${value})::int as value, c.region_id
      from characters as c
      join worlds as w on w.id = c.world_id and w.status = 'active'
      join lineages as l on l.id = c.lineage_id
      -- Records are for people: a computer-run lineage never holds one.
      where c.died_year is null and not l.is_bot
      order by value desc, l.id
      limit ${limit}
    `,
  );
  return found.map((row) => ({
    lineageId: Number(row.lineage_id),
    name: row.name,
    value: row.value,
    regionId: Number(row.region_id),
  }));
}

export interface SearchHit {
  kind: "lineage";
  id: number;
  name: string;
  /** Where to fly to. Null when the lineage has no living character. */
  regionId: number | null;
}

/** Lineages whose name starts with, or failing that contains, the text. */
export async function searchWorld(db: Database, text: string, limit: number): Promise<SearchHit[]> {
  const escaped = text.replace(/[\\%_]/g, (char) => `\\${char}`);
  const found = await rows<{ id: string; name: string; region_id: string | null }>(
    db,
    sql`
      select l.id, l.name, (
        select c.region_id from characters as c
        join worlds as w on w.id = c.world_id and w.status = 'active'
        where c.lineage_id = l.id and c.died_year is null
        limit 1
      ) as region_id
      from lineages as l
      where l.name ilike ${`%${escaped}%`} and l.retired_at is null
      order by (l.name ilike ${`${escaped}%`}) desc, length(l.name), l.name
      limit ${limit}
    `,
  );
  return found.map((row) => ({
    kind: "lineage",
    id: Number(row.id),
    name: row.name,
    regionId: row.region_id === null ? null : Number(row.region_id),
  }));
}

export interface WorldListing {
  id: number;
  number: number;
  status: "active" | "ended";
  lastYear: number;
  era: number;
}

/** Every world there has been, newest first. */
export async function listWorlds(db: Database): Promise<WorldListing[]> {
  const found = await rows<{
    id: string;
    number: number;
    status: "active" | "ended";
    current_year: number;
    era: number;
  }>(db, sql`select id, number, status, current_year, era from worlds order by number desc`);
  return found.map((row) => ({
    id: Number(row.id),
    number: row.number,
    status: row.status,
    lastYear: row.current_year,
    era: row.era,
  }));
}
