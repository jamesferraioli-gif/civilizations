import Link from "next/link";
import { eraName } from "../../lib/turn";
import { type Dashboard, plural } from "../../lib/world";

/** The public front page: what the game is, how the world stands, and the two ways in. */
export function LandingView({
  world,
  player,
}: {
  /** The live world, or null when it could not be read. */
  world: Dashboard | null;
  /** The signed-in visitor, if any. */
  player: { email: string; hasLineage: boolean } | null;
}) {
  const points: [string, string][] = [
    [
      "One world, shared by everyone",
      "Every player is one person in the same civilization. It starts in the Stone Age and goes as far as you can all carry it.",
    ],
    [
      "One action a day",
      "Each real day is one year. Choose to work, explore, build, rest, learn or move before 00:00 UTC. Nobody sees what anyone else chose.",
    ],
    [
      "You will die. Your lineage goes on",
      "Hunger, sickness and disasters take people every year. When you die you lose your gold and wait in line to be born again, into whatever the world has become.",
    ],
  ];

  return (
    <div className="space-y-10">
      <header className="space-y-4">
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Civilizations</h1>
        <p className="max-w-xl text-lg text-stone-300">
          One shared civilization. One action a day. See how far it gets before it falls.
        </p>
        <div className="flex flex-wrap gap-3">
          {player ? (
            <Link
              href={player.hasLineage ? "/home" : "/lineage/new"}
              className="rounded-md bg-stone-100 px-4 py-2 font-medium text-stone-900"
            >
              {player.hasLineage ? "Go to your turn" : "Name your lineage"}
            </Link>
          ) : (
            <Link
              href="/sign-in"
              className="rounded-md bg-stone-100 px-4 py-2 font-medium text-stone-900"
            >
              Sign in to play
            </Link>
          )}
          <Link href="/dashboard" className="rounded-md border border-stone-700 px-4 py-2">
            Watch the world
          </Link>
        </div>
        {player && <p className="text-sm text-stone-500">Signed in as {player.email}</p>}
      </header>

      <section aria-labelledby="now-heading" className="rounded-lg border border-stone-800 p-5">
        <h2 id="now-heading" className="text-sm text-stone-400">
          The world right now
        </h2>
        {world ? (
          <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {(
              [
                ["Era", eraName(world.world.era)],
                ["Year", String(world.world.year)],
                ["Living", world.population.living.toLocaleString("en")],
                ["Waiting to be born", world.queue.length.toLocaleString("en")],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-sm text-stone-500">{label}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="mt-2 text-sm text-stone-400">The world cannot be reached at the moment.</p>
        )}
        {world?.last_year && (
          <p className="mt-4 text-sm text-stone-400">
            Last year: {plural(world.last_year.births, "birth")},{" "}
            {plural(world.last_year.deaths, "death")}.
          </p>
        )}
      </section>

      <section aria-labelledby="how-heading" className="space-y-4">
        <h2 id="how-heading" className="text-lg font-semibold">
          How it works
        </h2>
        <dl className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {points.map(([title, text]) => (
            <div key={title} className="rounded-lg border border-stone-800 p-4">
              <dt className="font-medium">{title}</dt>
              <dd className="mt-2 text-sm text-stone-400">{text}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-stone-400">
          You do not need an account to watch. Anyone can follow the world&rsquo;s totals. To take
          part, sign in and name your lineage.
        </p>
      </section>

      <footer className="text-xs text-stone-500">
        <Link href="/status" className="underline">
          System status
        </Link>
      </footer>
    </div>
  );
}
