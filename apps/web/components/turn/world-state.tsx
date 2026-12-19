import { useQuery } from "@tanstack/react-query";
import { type Dashboard, foodText } from "../../lib/world";

/**
 * The state of the world, on the turn screen: only what should change today's
 * choice. Food, stability, any warning sign and any political strain, from the
 * same public totals the Dashboard shows. Everything else stays on the Dashboard.
 *
 * It shows nothing anyone chose this year: the totals are from the last
 * resolved year. If it cannot be loaded it is simply left out, so it never
 * stands between a player and their turn.
 */

const LEVEL_STYLE = {
  severe: "border-red-600 bg-red-950/50 text-red-100",
  high: "border-red-800 bg-red-950/30 text-red-200",
  elevated: "border-amber-800 bg-amber-950/30 text-amber-200",
  low: "border-stone-700 text-stone-300",
} as const;

/** The levels as players read them. */
const LEVEL_WORD = { low: "Low", elevated: "Raised", high: "High", severe: "Severe" } as const;

/** Stability below this holds back births. The Dashboard says the same. */
const LOW_STABILITY = 50;

export function WorldState({
  year,
  onOpenDashboard,
}: {
  /** The year being played: a new year loads the new totals. */
  year: number;
  onOpenDashboard: () => void;
}) {
  const query = useQuery({
    queryKey: ["world-state", year],
    queryFn: async () => {
      const response = await fetch("/api/world/dashboard", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load.");
      return (await response.json()) as Dashboard;
    },
    retry: false,
  });
  const world = query.data;
  if (!world) return null;

  const last = world.last_year?.food ?? null;
  const foodLow = world.risks.food_reserve_low && world.population.living > 0;
  const stability = Math.round(world.stability.value);
  const unstable = stability < LOW_STABILITY;
  const warnings = world.warnings ?? [];
  const strain = world.politics?.strain;
  const strained = !!strain && strain.level !== "none";
  const calm = !foodLow && !unstable && warnings.length === 0 && !strained;

  return (
    <section
      aria-labelledby="world-state-heading"
      className="space-y-3 rounded-lg border border-stone-800 p-4"
    >
      <h2 id="world-state-heading" className="text-sm text-stone-400">
        State of the world
      </h2>

      {foodLow && (
        <p role="alert" className="rounded-lg border border-amber-800 bg-amber-950/30 p-3 text-sm">
          <strong className="text-amber-200">Food is running low.</strong>{" "}
          <span className="text-stone-300">
            There is less in store than everyone eats in a year. If a year falls short, people
            starve and no children are born.
          </span>
        </p>
      )}

      <p className="text-sm text-stone-300" data-world-state={calm ? "calm" : "troubled"}>
        Food in store: {foodText(world.food.reserve)}.{" "}
        {last &&
          (last.shortfall > 0
            ? `Last year fell ${foodText(last.shortfall)} short. `
            : `Last year ${foodText(last.produced)} was gathered and ${foodText(last.consumed)} eaten. `)}
        Stability {stability} of {world.stability.max}
        {unstable ? ": below 50, fewer children are born." : "."}
        {calm && " No warning signs."}
      </p>

      {warnings.length > 0 && (
        <ul className="space-y-2" aria-label="Warning signs">
          {warnings.map((warning) => (
            <li
              key={warning.trigger}
              className={`rounded-lg border p-3 text-sm ${LEVEL_STYLE[warning.level]}`}
            >
              <span className="font-semibold">{LEVEL_WORD[warning.level]}</span> · {warning.reason}
            </li>
          ))}
        </ul>
      )}

      {strained && (
        <p
          data-strain={strain.level}
          className={`rounded-lg border p-3 text-sm ${LEVEL_STYLE[strain.level === "high" ? "high" : "elevated"]}`}
        >
          <span className="font-semibold">
            {strain.level === "high" ? "High" : "Elevated"} strain on the{" "}
            {world.politics!.structure.name}
          </span>{" "}
          · {strain.reason}
        </p>
      )}

      <button
        type="button"
        onClick={onOpenDashboard}
        className="rounded-md border border-stone-700 px-3 py-1.5 text-xs text-stone-300 outline-none hover:border-stone-400 focus-visible:ring-2 focus-visible:ring-stone-200"
      >
        See the whole Dashboard
      </button>
    </section>
  );
}
