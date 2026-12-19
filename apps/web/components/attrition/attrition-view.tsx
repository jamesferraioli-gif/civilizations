import type { AttritionCalculation } from "../../lib/world";

const percent = (share: number, digits = 0) =>
  `${(share * 100).toLocaleString("en", { maximumFractionDigits: digits })}%`;
const times = (value: number) => `×${value.toLocaleString("en", { maximumFractionDigits: 2 })}`;

/** A bar from 0 to 100 percent of the living. */
function TollBar({ label, share, note }: { label: string; share: number; note?: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-stone-200">{label}</span>
        <span className="tabular-nums font-semibold">{percent(share, 1)}</span>
      </div>
      <div className="mt-1 h-2 rounded bg-stone-800" aria-hidden="true">
        <div
          className="h-2 rounded bg-red-500"
          style={{ width: `${Math.min(Math.max(share, 0), 1) * 100}%` }}
        />
      </div>
      {note && <p className="mt-1 text-xs text-stone-500">{note}</p>}
    </div>
  );
}

/**
 * One die-off, as it was worked out. Everything here is about the whole
 * civilization or is the same for everyone: there is no person in it.
 */
export function AttritionView({ calculation }: { calculation: AttritionCalculation }) {
  const fired = calculation.triggers.filter((trigger) => trigger.fired);
  const others = calculation.triggers.filter((trigger) => !trigger.fired);
  return (
    <div className="space-y-8">
      <header>
        <p className="text-sm text-stone-400">World {calculation.world.number}</p>
        <h1 className="text-3xl font-semibold tracking-tight">
          The die-off of year {calculation.year}
        </h1>
        <p className="mt-2 text-stone-300">
          {calculation.deaths.toLocaleString("en")} of {calculation.living.toLocaleString("en")}{" "}
          died. This is how it was worked out.
        </p>
      </header>

      <section aria-labelledby="triggers-heading" className="space-y-3">
        <h2 id="triggers-heading" className="text-lg font-semibold">
          What set it off
        </h2>
        <ul className="space-y-2">
          {fired.map((trigger) => (
            <li
              key={trigger.trigger}
              className="rounded-lg border border-red-900 bg-red-950/30 p-3 text-sm"
            >
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-medium text-red-100">{trigger.name}</span>
                <span className="whitespace-nowrap text-red-200">{trigger.level_label}</span>
              </div>
              {trigger.reason && <p className="mt-1 text-stone-300">{trigger.reason}</p>}
              {trigger.note && <p className="mt-1 text-stone-400">{trigger.note}</p>}
              {trigger.expected_toll !== null && (
                <p className="mt-1 text-xs text-stone-400">
                  Its own share of the expected toll: {percent(trigger.expected_toll, 1)} of the
                  living.
                </p>
              )}
            </li>
          ))}
        </ul>
        <p className="text-sm text-stone-400">
          The other risks that year:{" "}
          {others
            .map((trigger) => `${trigger.name} (${trigger.active ? trigger.level_label : "Low"})`)
            .join(", ")}
          . None of them fired.
        </p>
      </section>

      <section aria-labelledby="size-heading" className="space-y-3">
        <h2 id="size-heading" className="text-lg font-semibold">
          How big it was
        </h2>
        <TollBar
          label="Expected toll"
          share={calculation.expected_toll}
          note="What the risks that fired called for, added together."
        />
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-lg border border-stone-800 p-3">
            <dt className="text-xs text-stone-400">Luck</dt>
            <dd className="text-xl font-semibold tabular-nums">{times(calculation.luck)}</dd>
            <p className="mt-1 text-xs text-stone-500">
              Rolled once for the whole die-off. Above 1 made it worse; below 1, lighter.
            </p>
          </div>
          {calculation.relief !== 1 && (
            <div className="rounded-lg border border-stone-800 p-3">
              <dt className="text-xs text-stone-400">A mild decade</dt>
              <dd className="text-xl font-semibold tabular-nums">{times(calculation.relief)}</dd>
              <p className="mt-1 text-xs text-stone-500">Good fortune made it smaller.</p>
            </div>
          )}
        </dl>
        <TollBar
          label="Final toll"
          share={calculation.final_toll}
          note="The share of the living it was sized to take. Each person then had their own roll, so the number who died is near this, not exactly it."
        />
      </section>

      <section aria-labelledby="weights-heading" className="space-y-3">
        <h2 id="weights-heading" className="text-lg font-semibold">
          How each factor weighed
        </h2>
        <p className="text-sm text-stone-400">
          The toll became one chance for each person. These are the things that moved a
          person&rsquo;s chance up or down. They were the same for everyone.
        </p>
        <table className="w-full text-left text-sm">
          <caption className="sr-only">How each factor weighed in a person&rsquo;s chance</caption>
          <thead className="text-xs text-stone-400">
            <tr>
              <th scope="col" className="py-1 font-normal">
                Factor
              </th>
              <th scope="col" className="py-1 text-right font-normal">
                Weight
              </th>
            </tr>
          </thead>
          <tbody>
            {calculation.weights.map((weight) => (
              <tr key={weight.factor} className="border-t border-stone-800">
                <th scope="row" className="py-1.5 font-normal text-stone-200">
                  {weight.label}
                </th>
                <td className="py-1.5 text-right tabular-nums">
                  {weight.unit === "times"
                    ? `risk ${times(weight.value)}`
                    : weight.factor === "cap" || weight.factor === "floor"
                      ? percent(weight.value, 1)
                      : `up to ${percent(weight.value)} of risk removed`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-sm text-stone-400">
          Across everyone alive, the average chance was {percent(calculation.chances.average, 1)},
          from {percent(calculation.chances.lowest, 1)} for the safest to{" "}
          {percent(calculation.chances.highest, 1)} for the most exposed.{" "}
          {calculation.chances.at_cap > 0 &&
            `${calculation.chances.at_cap.toLocaleString("en")} were at the highest chance anyone can have. `}
          Nobody&rsquo;s own chance or roll is published; yours is in your year in review.
        </p>
      </section>
    </div>
  );
}
