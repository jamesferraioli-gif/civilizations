import Link from "next/link";
import {
  type YearReview,
  cataclysmText,
  causeLabel,
  deathsByCauseText,
  foodText,
  plural,
} from "../../lib/world";

/** One resolved year: what it was for this player, then the world's totals. */
export function ReviewView({ review }: { review: YearReview }) {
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
            <Link href="/queue" className="mt-3 inline-block text-sm underline">
              See your place in line
            </Link>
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
            <Link href="/queue" className="mt-2 inline-block text-sm underline">
              See your place in line
            </Link>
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
        {year.food && (
          <p className="mt-1 text-sm text-stone-400">
            Food: {foodText(year.food.produced)} gathered, {foodText(year.food.consumed)} eaten
            {year.food.shortfall > 0 ? `, ${foodText(year.food.shortfall)} short.` : "."}
          </p>
        )}
      </section>

      <nav aria-label="Other years" className="flex items-center justify-between gap-4 text-sm">
        {review.previous_year ? (
          <Link href={`/review?year=${review.previous_year}`} className="underline">
            ← Year {review.previous_year}
          </Link>
        ) : (
          <span />
        )}
        {review.next_year ? (
          <Link href={`/review?year=${review.next_year}`} className="underline">
            Year {review.next_year} →
          </Link>
        ) : (
          <Link href="/home" className="underline">
            Back to your turn
          </Link>
        )}
      </nav>
    </div>
  );
}
