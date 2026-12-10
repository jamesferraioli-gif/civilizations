import { type DilemmaAnswer, type Turn, eraName } from "../../lib/turn";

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

/** The three personal goals for this life. Empty until the goals part is built. */
export function GoalsList({ turn }: { turn: Turn }) {
  return (
    <section aria-labelledby="goals-heading" className="rounded-lg border border-stone-800 p-4">
      <h2 id="goals-heading" className="text-sm text-stone-400">
        Your goals this life
      </h2>
      {turn.goals.length === 0 ? (
        <p className="mt-2 text-sm text-stone-500">
          No goals yet. Personal goals arrive in a later update.
        </p>
      ) : (
        <ul className="mt-2 space-y-2 text-sm">
          {turn.goals.map((goal) => (
            <li key={goal.id} className="flex items-baseline justify-between gap-3">
              <span>
                {goal.completed ? "✓ " : ""}
                {goal.title}
              </span>
              <span className="shrink-0 font-mono text-stone-400">
                {goal.progress}/{goal.target}
              </span>
            </li>
          ))}
        </ul>
      )}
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

      {!situation && (
        <>
          <p className="mt-1 text-lg font-semibold">A quiet year</p>
          <p className="mt-1 text-sm text-stone-400">Nothing unusual is happening.</p>
        </>
      )}

      {situation && (
        <>
          <p className="mt-1 text-lg font-semibold">
            {situation.title ??
              (situation.kind === "dilemma" ? "A dilemma" : "Something is happening")}
          </p>
          {situation.description && (
            <p className="mt-1 text-sm text-stone-300">{situation.description}</p>
          )}
        </>
      )}

      {situation?.kind === "dilemma" && (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-stone-500">
            Your answer is sent with your action. Nobody sees how you answered.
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
