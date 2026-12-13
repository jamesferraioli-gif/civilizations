import Link from "next/link";
import { goldLine } from "../../lib/skills";
import {
  type YearReview,
  cataclysmText,
  causeLabel,
  deathsByCauseText,
  foodText,
  plural,
} from "../../lib/world";
import { GoalList } from "../goals/goal-row";

/**
 * A link to another screen. Inside the world view, `navigate` opens it as a
 * window instead of loading a new page.
 */
function Go({
  to,
  navigate,
  className,
  children,
}: {
  to: string;
  navigate?: (path: string) => void;
  className: string;
  children: React.ReactNode;
}) {
  if (!navigate) {
    return (
      <Link href={to} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <button type="button" onClick={() => navigate(to)} className={className}>
      {children}
    </button>
  );
}

/** What a completed goal pays, for the line that says so. The ledger above has the real amount. */
const GOAL_REWARD = 5;

/** The player's own ledger for the year: every gain, spend and loss, with its reason. */
function GoldLines({ entries }: { entries?: { reason: string; amount: number }[] }) {
  if (!entries || entries.length === 0) return null;
  return (
    <ul aria-label="Your gold that year" className="mt-3 space-y-0.5 text-sm text-stone-300">
      {entries.map((entry) => (
        <li key={entry.reason}>
          <span className={entry.amount > 0 ? "text-amber-200" : "text-red-200"}>
            {goldLine(entry)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One resolved year: what it was for this player, then the world's totals. */
export function ReviewView({
  review,
  navigate,
}: {
  review: YearReview;
  navigate?: (path: string) => void;
}) {
  const { you, world_year: year } = review;

  return (
    <div className="space-y-6">
      <header>
        <p className="text-sm text-stone-400">World {review.world.number}</p>
        <h1 className="text-3xl font-semibold tracking-tight">Year {review.year} in review</h1>
      </header>

      <section aria-labelledby="you-heading" className="rounded-lg border border-stone-800 p-5">
        <h2 id="you-heading" className="text-sm text-stone-400">
          Your year
        </h2>

        {you.outcome === "lived" && (
          <>
            <p className="mt-1 text-xl font-semibold">You survived.</p>
            <dl className="mt-3 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-stone-500">Your action</dt>
                <dd>{you.action.label}</dd>
              </div>
              <div>
                <dt className="text-stone-500">Gold earned</dt>
                <dd>{you.gold_earned}</dd>
              </div>
              <div>
                <dt className="text-stone-500">Age that year</dt>
                <dd>{plural(you.age, "year")}</dd>
              </div>
            </dl>
            <GoldLines entries={you.gold} />
          </>
        )}

        {you.outcome === "died" && (
          <>
            <p className="mt-1 text-xl font-semibold text-red-200">
              You died. Cause: {causeLabel(you.cause_of_death ?? "unknown")}.
            </p>
            <p className="mt-2 text-sm text-stone-400">
              Your action that year was {you.action.label}. Your gold is gone, and your lineage has
              joined the back of the line to be born again.
            </p>
            <GoldLines entries={you.gold} />
            <Go navigate={navigate} to="/queue" className="mt-3 inline-block text-sm underline">
              See your place in line
            </Go>
          </>
        )}

        {(you.outcome === "lived" || you.outcome === "died") && you.missed_turn && (
          <p
            role="note"
            className="mt-3 rounded-md border border-amber-800 p-3 text-sm text-amber-200"
          >
            You did not choose an action that year, so {you.action.label} was played for you and it
            counted as a missed turn.
          </p>
        )}

        {(you.outcome === "lived" || you.outcome === "died") &&
          you.goals &&
          you.goals.length > 0 && (
            <div className="mt-4 border-t border-stone-800 pt-3">
              <h3 className="text-sm font-medium text-stone-300">
                {you.outcome === "died" ? "Your goals, as that life left them" : "Your goals"}
              </h3>
              <GoalList goals={you.goals} reward={GOAL_REWARD} />
            </div>
          )}

        {you.outcome === "born" && (
          <>
            <p className="mt-1 text-xl font-semibold">You were born.</p>
            <p className="mt-2 text-sm text-stone-400">
              Your first action is in the year that followed.
            </p>
          </>
        )}
        {you.outcome === "waiting" && (
          <>
            <p className="mt-1 text-xl font-semibold">You were waiting to be born.</p>
            <Go navigate={navigate} to="/queue" className="mt-2 inline-block text-sm underline">
              See your place in line
            </Go>
          </>
        )}
        {you.outcome === "not_playing" && (
          <p className="mt-1 text-xl font-semibold">You had not joined the world yet.</p>
        )}
      </section>

      <section aria-labelledby="world-heading" className="rounded-lg border border-stone-800 p-5">
        <h2 id="world-heading" className="text-sm text-stone-400">
          The world that year
        </h2>
        <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {(
            [
              ["Alive at the start", year.population_start],
              ["Births", year.births],
              ["Deaths", year.deaths],
              ["Alive at the end", year.population_end],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-stone-500">{label}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{value.toLocaleString("en")}</dd>
            </div>
          ))}
        </dl>
        {year.cataclysm && (
          <p className="mt-3 text-sm font-medium text-amber-200">{cataclysmText(year.cataclysm)}</p>
        )}
        <p className="mt-3 text-sm text-stone-400">
          {year.deaths > 0 ? `Deaths: ${deathsByCauseText(year.deaths_by_cause)}.` : "Nobody died."}
        </p>
        {year.reasons && year.reasons.length > 0 ? (
          <div className="mt-4 border-t border-stone-800 pt-3">
            <h3 className="text-sm font-medium text-stone-300">Why</h3>
            <ul className="mt-2 space-y-1.5 text-sm text-stone-300">
              {year.reasons.map((reason) => (
                <li key={reason} className="flex gap-2">
                  <span aria-hidden="true" className="text-stone-600">
                    •
                  </span>
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          year.food && (
            <p className="mt-1 text-sm text-stone-400">
              Food: {foodText(year.food.produced)} gathered, {foodText(year.food.consumed)} eaten
              {year.food.shortfall > 0 ? `, ${foodText(year.food.shortfall)} short.` : "."}
            </p>
          )
        )}
      </section>

      <nav aria-label="Other years" className="flex items-center justify-between gap-4 text-sm">
        {review.previous_year ? (
          <Go navigate={navigate} to={`/review?year=${review.previous_year}`} className="underline">
            ← Year {review.previous_year}
          </Go>
        ) : (
          <span />
        )}
        {review.next_year ? (
          <Go navigate={navigate} to={`/review?year=${review.next_year}`} className="underline">
            Year {review.next_year} →
          </Go>
        ) : (
          <Go navigate={navigate} to="/home" className="underline">
            Back to your turn
          </Go>
        )}
      </nav>
    </div>
  );
}
