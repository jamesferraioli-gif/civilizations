import { type DilemmaAnswer, type DilemmaSplit, type Turn, eraName } from "../../lib/turn";
import { GoalList } from "../goals/goal-row";

/** Who the player is this life. All of it comes from their own private turn. */
export function CharacterStatus({ turn }: { turn: Turn }) {
  const { character } = turn;
  const rows: [string, string][] = [
    ["Age", `${character.age} ${character.age === 1 ? "year" : "years"}`],
    ["Region", character.region.name],
    [
      "Skill",
      character.skill ? `${character.skill.name}, level ${character.skill.level}` : "None yet",
    ],
    ["Gold", String(character.gold)],
  ];
  return (
    <section aria-labelledby="status-heading" className="rounded-lg border border-stone-800 p-4">
      <h2 id="status-heading" className="text-sm text-stone-400">
        Your character
      </h2>
      <p className="mt-1 text-xl font-semibold">
        <span className="text-amber-200">{turn.lineage.name}</span>
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-stone-500">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Shown only to a character with at least one missed turn in a row. */
export function MissedTurnWarning({ turn }: { turn: Turn }) {
  const misses = turn.character.missed_turns;
  if (misses < 1) return null;
  return (
    <div role="alert" className="rounded-lg border border-red-800 bg-red-950/40 p-4">
      <p className="font-medium text-red-200">
        You have missed {misses} {misses === 1 ? "turn" : "turns"} in a row.
      </p>
      <p className="mt-1 text-sm text-red-100/80">
        Your risk of sickness and of being caught in a disaster is multiplied by{" "}
        <strong>×{turn.missed_turn_multiplier}</strong>. Choosing any action today resets it.
      </p>
    </div>
  );
}

/** The three personal goals for this life, each with how far it has got. */
export function GoalsList({ turn }: { turn: Turn }) {
  return (
    <section aria-labelledby="goals-heading" className="rounded-lg border border-stone-800 p-4">
      <h2 id="goals-heading" className="text-sm text-stone-400">
        Your goals this life
      </h2>
      {turn.goals.length === 0 ? (
        <p className="mt-2 text-sm text-stone-500">This life has no goals.</p>
      ) : (
        <>
          <GoalList goals={turn.goals} />
          <p className="mt-3 text-xs text-stone-500">
            Each goal pays 5 gold when completed, once the Stone Age is over, and goes on your
            lineage&rsquo;s record for good.
          </p>
        </>
      )}
    </section>
  );
}

const KIND_LABELS: Record<NonNullable<Turn["situation"]>["kind"], string> = {
  quiet: "No special conditions",
  condition: "This year's condition",
  dilemma: "This year's dilemma",
};

const percent = (share: number) => `${Math.round(share * 100)}%`;

/** How a dilemma came out, in a sentence and two bars. Counts and shares only. */
export function DilemmaResult({
  title,
  options,
  split,
  yourAnswer,
}: {
  title?: string | null;
  options: { a: string | null; b: string | null };
  split: DilemmaSplit;
  /** The reader's own answer, when it is theirs to see. */
  yourAnswer?: DilemmaAnswer | null;
}) {
  const answered = split.counts.a + split.counts.b;
  const name = (side: DilemmaAnswer) => options[side] ?? `Answer ${side.toUpperCase()}`;
  return (
    <div className="space-y-2 text-sm">
      {title && <p className="font-medium text-stone-100">{title}</p>}
      {answered === 0 ? (
        <p className="text-stone-400">Nobody answered, so nothing came of it.</p>
      ) : (
        <>
          <ul className="space-y-1.5">
            {(["a", "b"] as const).map((side) => (
              <li key={side}>
                <div className="flex items-baseline justify-between gap-3">
                  <span>
                    {name(side)}
                    {split.carried === side && (
                      <span className="ml-2 rounded bg-emerald-900 px-1.5 py-0.5 text-xs text-emerald-100">
                        Carried
                      </span>
                    )}
                    {yourAnswer === side && (
                      <span className="ml-2 rounded bg-stone-700 px-1.5 py-0.5 text-xs">
                        Your answer
                      </span>
                    )}
                  </span>
                  <span className="tabular-nums text-stone-300">{percent(split.shares[side])}</span>
                </div>
                <div className="mt-1 h-1.5 rounded bg-stone-800" aria-hidden="true">
                  <div
                    className={`h-1.5 rounded ${split.carried === side ? "bg-emerald-400" : "bg-stone-500"}`}
                    style={{ width: percent(split.shares[side]) }}
                  />
                </div>
              </li>
            ))}
          </ul>
          <p className="text-xs text-stone-500">
            {split.carried
              ? `"${name(split.carried)}" carried. Each answer took effect in proportion to its share.`
              : "It was a tie, so neither carried. Each answer took effect in proportion to its share."}
            {split.gold_paid && " Those who chose it earned 1 extra gold."}
          </p>
        </>
      )}
    </div>
  );
}

/** Heads the new year with how last year's dilemma came out. */
export function LastDilemmaPanel({ turn }: { turn: Turn }) {
  const last = turn.last_dilemma;
  if (!last) return null;
  return (
    <section
      aria-labelledby="last-dilemma-heading"
      className="rounded-lg border border-stone-800 p-4"
    >
      <h2 id="last-dilemma-heading" className="mb-2 text-sm text-stone-400">
        How last year&rsquo;s dilemma came out
      </h2>
      <DilemmaResult title={last.title} options={last.options} split={last.split} />
    </section>
  );
}

/** What this character's own skill lets them see coming. Shown to nobody without the skill. */
export function ForewarningPanel({ turn }: { turn: Turn }) {
  const warnings = turn.warnings ?? [];
  if (warnings.length === 0) return null;
  return (
    <section
      role="status"
      aria-label="What your skill lets you see coming"
      className="rounded-lg border border-sky-800 bg-sky-950/40 p-4 text-sm"
    >
      <p className="font-medium text-sky-100">Your skill lets you see what is coming</p>
      <ul className="mt-1 space-y-1 text-sky-200">
        {warnings.map((warning) => (
          <li key={`${warning.type}-${warning.in_years}`}>
            {warning.name}:{" "}
            {warning.in_years === 0
              ? "this year"
              : `in ${warning.in_years} ${warning.in_years === 1 ? "year" : "years"}`}
            .
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-sky-300/80">
        Only those with a skill like yours can see this. It cannot be stopped, only prepared for.
      </p>
    </section>
  );
}

/** What the world faces this year: nothing, a condition, or a dilemma with two answers. */
export function SituationPanel({
  turn,
  answer,
  closed,
  onAnswer,
}: {
  turn: Turn;
  /** The dilemma answer currently chosen, saved or about to be. */
  answer: DilemmaAnswer | null;
  closed: boolean;
  onAnswer: (answer: DilemmaAnswer) => void;
}) {
  const { situation } = turn;
  return (
    <section aria-labelledby="situation-heading" className="rounded-lg border border-stone-800 p-4">
      <h2 id="situation-heading" className="text-sm text-stone-400">
        Year {turn.world.year} of the {eraName(turn.world.era)}
      </h2>

      {(!situation || (situation.kind === "quiet" && !situation.title)) && (
        <>
          <p className="mt-1 text-lg font-semibold">No special conditions</p>
          <p className="mt-1 text-sm text-stone-400">
            Nothing out of the ordinary changes this year&rsquo;s rules. The state of the world is
            below.
          </p>
        </>
      )}

      {situation && (situation.kind !== "quiet" || situation.title) && (
        <>
          <p className="mt-1 text-xs uppercase tracking-wide text-stone-500">
            {KIND_LABELS[situation.kind]}
          </p>
          <p className="text-lg font-semibold">
            {situation.title ??
              (situation.kind === "dilemma" ? "A dilemma" : "Something is happening")}
          </p>
          {situation.description && (
            <p className="mt-1 text-sm text-stone-300">{situation.description}</p>
          )}
          {situation.kind === "quiet" && (
            <p className="mt-2 text-xs text-stone-500">Nothing changes this year&rsquo;s rules.</p>
          )}
        </>
      )}

      {situation?.kind === "condition" && (situation.effects?.length ?? 0) > 0 && (
        <ul aria-label="What this changes" className="mt-3 space-y-1 text-sm text-amber-200">
          {situation.effects!.map((effect) => (
            <li
              key={effect}
              className="rounded border border-amber-900 bg-amber-950/30 px-3 py-1.5"
            >
              {effect}
            </li>
          ))}
        </ul>
      )}

      {situation?.kind === "dilemma" && (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-stone-500">
            Your answer is saved with your action: pick an answer, then choose your action below.
            Nobody sees how you answered. The outcome follows how many chose each, and is published
            when the year is over.
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(["a", "b"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={answer === option}
                aria-disabled={closed}
                onClick={() => !closed && onAnswer(option)}
                className={[
                  "rounded-md border px-3 py-2 text-left text-sm outline-none",
                  "focus-visible:ring-2 focus-visible:ring-stone-200",
                  answer === option
                    ? "border-2 border-emerald-400 bg-emerald-950/40"
                    : "border-stone-700 bg-stone-900",
                  closed ? "cursor-not-allowed opacity-60" : "hover:border-stone-400",
                ].join(" ")}
              >
                {answer === option ? "✓ " : ""}
                {situation.options?.[option] ?? `Answer ${option.toUpperCase()}`}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
