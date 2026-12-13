import type { TurnGoal } from "../../lib/turn";

/**
 * "4 / 10 years" for a goal counted in years; "1 / 2" for one counted in events.
 * Being among the first is a place in line, not a count, so it says so in words.
 */
export function goalProgress(goal: TurnGoal): string {
  if (goal.type === "gateway_first_n") return goal.completed ? "Done" : "Not yet";
  const unit = goal.type === "survive_years" ? " years" : "";
  return `${goal.progress} / ${goal.target}${unit}`;
}

/**
 * One goal, wherever it is shown: on the turn screen and in the year in review.
 * A completed goal is marked with a tick and words, not by colour alone.
 */
export function GoalRow({ goal, reward }: { goal: TurnGoal; reward?: number }) {
  return (
    <li className="flex items-baseline justify-between gap-3">
      <span className={goal.completed ? "text-emerald-200" : undefined}>
        {goal.completed ? "✓ " : ""}
        {goal.description}
        {goal.completed && (
          <span className="text-stone-400">
            {" "}
            · completed{goal.completed_year ? ` in year ${goal.completed_year}` : ""}
            {goal.completed_this_year && reward ? `, +${reward} gold` : ""}
          </span>
        )}
      </span>
      <span className="shrink-0 font-mono text-stone-400">{goalProgress(goal)}</span>
    </li>
  );
}

/** A life's goals as a list. */
export function GoalList({ goals, reward }: { goals: TurnGoal[]; reward?: number }) {
  return (
    <ul className="mt-2 space-y-2 text-sm">
      {goals.map((goal) => (
        <GoalRow key={goal.id} goal={goal} reward={reward} />
      ))}
    </ul>
  );
}
