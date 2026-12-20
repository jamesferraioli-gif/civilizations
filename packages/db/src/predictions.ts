import {
  type PredictionKind,
  type Ruleset,
  addForesight,
  foresightFor,
  gradePrediction,
  placesFor,
  windowEnd,
} from "@civ/rules";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { Database, Executor, Transaction } from "./client";
import {
  characters,
  chronicleEntries,
  lineages,
  predictions,
  queueEntries,
  worlds,
} from "./schema";

/**
 * Guesses made by people waiting to be born, and the foresight a right one
 * earns. Nothing here writes to a world, a character or a region: a guess can
 * move its maker up the line and do nothing else.
 */

export type SubmitPredictionResult =
  | { status: "ok"; prediction: PredictionView }
  /** One guess a game year. */
  | { status: "already_made"; prediction: PredictionView }
  /** The living play the world; they do not guess at it. */
  | { status: "living" }
  | { status: "not_queued" };

export interface PredictionView {
  id: number;
  year: number;
  kind: PredictionKind;
  answer: boolean;
  resolved: boolean;
  correct: boolean | null;
  /** The last year the guess is about. */
  resolvesByYear: number;
}

const view = (
  row: {
    id: number;
    year: number;
    kind: string;
    answer: boolean;
    resolved: boolean;
    correct: boolean | null;
  },
  ruleset: Ruleset,
): PredictionView => ({
  id: row.id,
  year: row.year,
  kind: row.kind as PredictionKind,
  answer: row.answer,
  resolved: row.resolved,
  correct: row.correct,
  resolvesByYear: windowEnd(
    { year: row.year, kind: row.kind as PredictionKind, answer: row.answer },
    ruleset,
  ),
});

const columns = {
  id: predictions.id,
  year: predictions.year,
  kind: predictions.kind,
  answer: predictions.answer,
  resolved: predictions.resolved,
  correct: predictions.correct,
};

/** Records a guess for the year now being lived. One a year, and only from the line. */
export async function submitPrediction(
  db: Database,
  input: { userId: number; kind: PredictionKind; answer: boolean; ruleset: Ruleset },
): Promise<SubmitPredictionResult> {
  return db.transaction(async (tx) => {
    const [lineage] = await tx
      .select({ id: lineages.id })
      .from(lineages)
      .where(and(eq(lineages.userId, input.userId), isNull(lineages.retiredAt)))
      .limit(1);
    if (!lineage) return { status: "not_queued" };
    const [alive] = await tx
      .select({ id: characters.id })
      .from(characters)
      .where(and(eq(characters.lineageId, lineage.id), isNull(characters.diedYear)))
      .limit(1);
    if (alive) return { status: "living" };

    // The world's row is held while the guess is written, so a guess can never
    // land in a year that has already been resolved.
    const [entry] = await tx
      .select({ id: queueEntries.id, worldId: worlds.id, year: worlds.currentYear })
      .from(queueEntries)
      .innerJoin(worlds, and(eq(worlds.id, queueEntries.worldId), eq(worlds.status, "active")))
      .where(eq(queueEntries.lineageId, lineage.id))
      .for("share", { of: worlds })
      .limit(1);
    if (!entry) return { status: "not_queued" };

    const [made] = await tx
      .insert(predictions)
      .values({
        queueEntryId: entry.id,
        worldId: entry.worldId,
        year: entry.year,
        kind: input.kind,
        answer: input.answer,
      })
      .onConflictDoNothing()
      .returning(columns);
    if (made) return { status: "ok", prediction: view(made, input.ruleset) };
    const [existing] = await tx
      .select(columns)
      .from(predictions)
      .where(and(eq(predictions.queueEntryId, entry.id), eq(predictions.year, entry.year)));
    return { status: "already_made", prediction: view(existing!, input.ruleset) };
  });
}

/**
 * Settles every guess the resolved year can settle, and pays foresight for the
 * right ones. Called inside the year's transaction, after its chronicle is
 * written. Run twice for one year, the second run finds nothing left to settle.
 */
export async function resolvePredictions(
  tx: Transaction,
  input: { worldId: number; year: number; ruleset: Ruleset },
): Promise<{ resolved: number; correct: number }> {
  const { worldId, year, ruleset } = input;
  const happened = await tx
    .select({ kind: chronicleEntries.kind })
    .from(chronicleEntries)
    .where(
      and(
        eq(chronicleEntries.worldId, worldId),
        eq(chronicleEntries.year, year),
        sql`${chronicleEntries.kind} in ('die_off', 'era_change')`,
      ),
    );
  const outcome = {
    year,
    dieOff: happened.some((entry) => entry.kind === "die_off"),
    eraAdvanced: happened.some((entry) => entry.kind === "era_change"),
  };

  const open = await tx
    .select({ ...columns, queueEntryId: predictions.queueEntryId })
    .from(predictions)
    .where(and(eq(predictions.worldId, worldId), eq(predictions.resolved, false)))
    .orderBy(asc(predictions.id));

  const gains = new Map<number, number>();
  const settled: { id: number; correct: boolean }[] = [];
  for (const row of open) {
    const kind = row.kind as PredictionKind;
    // A guess about one year is settled by that year and no other.
    if (kind === "die_off_this_year" && row.year !== year) continue;
    const grade = gradePrediction({ year: row.year, kind, answer: row.answer }, outcome, ruleset);
    if (!grade) continue;
    settled.push({ id: row.id, correct: grade.correct });
    if (grade.correct) {
      gains.set(row.queueEntryId, (gains.get(row.queueEntryId) ?? 0) + foresightFor(kind, ruleset));
    }
  }
  if (settled.length === 0) return { resolved: 0, correct: 0 };

  await tx.execute(sql`
    update predictions as p
    set resolved = true, correct = graded.correct
    from jsonb_to_recordset(${JSON.stringify(settled)}::jsonb) as graded(id bigint, correct boolean)
    where p.id = graded.id and not p.resolved
  `);
  if (gains.size > 0) {
    const held = await tx
      .select({ id: queueEntries.id, foresight: queueEntries.foresight })
      .from(queueEntries)
      .where(eq(queueEntries.worldId, worldId));
    const raised = held
      .filter((entry) => gains.has(entry.id))
      .map((entry) => ({
        id: entry.id,
        foresight: addForesight(entry.foresight, gains.get(entry.id)!, ruleset),
      }));
    await tx.execute(sql`
      update queue_entries as q
      set foresight = raised.foresight
      from jsonb_to_recordset(${JSON.stringify(raised)}::jsonb) as raised(id bigint, foresight double precision)
      where q.id = raised.id
    `);
  }
  return { resolved: settled.length, correct: settled.filter((row) => row.correct).length };
}

export interface PredictionStanding {
  /** The share of the line earned by right guesses. */
  foresight: number;
  foresightCap: number;
  /** What that share is worth in places against the line as it stands. */
  placesNow: number;
  /** The guess made for the year now being lived, if one has been. */
  thisYear: PredictionView | null;
  /** Earlier guesses of this wait, newest first. */
  past: PredictionView[];
}

const PAST_SHOWN = 10;

/** What a queued user has guessed during this wait, and the foresight it has earned. */
export async function loadPredictionStanding(
  db: Executor,
  userId: number,
  ruleset: Ruleset,
): Promise<PredictionStanding | null> {
  const [entry] = await db
    .select({
      id: queueEntries.id,
      worldId: queueEntries.worldId,
      foresight: queueEntries.foresight,
      year: worlds.currentYear,
    })
    .from(queueEntries)
    .innerJoin(lineages, eq(lineages.id, queueEntries.lineageId))
    .innerJoin(worlds, and(eq(worlds.id, queueEntries.worldId), eq(worlds.status, "active")))
    .where(eq(lineages.userId, userId))
    .limit(1);
  if (!entry) return null;
  const [line] = await db
    .select({ waiting: sql<number>`count(*)::int` })
    .from(queueEntries)
    .where(eq(queueEntries.worldId, entry.worldId));
  const made = await db
    .select(columns)
    .from(predictions)
    .where(eq(predictions.queueEntryId, entry.id))
    .orderBy(desc(predictions.year))
    .limit(PAST_SHOWN + 1);
  const views = made.map((row) => view(row, ruleset));
  return {
    foresight: entry.foresight,
    foresightCap: ruleset.foresight.capPerLife,
    placesNow: placesFor(entry.foresight, line?.waiting ?? 0),
    thisYear: views.find((row) => row.year === entry.year) ?? null,
    past: views.filter((row) => row.year !== entry.year).slice(0, PAST_SHOWN),
  };
}
