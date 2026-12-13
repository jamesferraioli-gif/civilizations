import { percent } from "../../lib/skills";
import type { PoliticalScale, Politics } from "../../lib/world";

/**
 * The political structure, the three scales it follows from, and the strain on
 * it. Nobody chooses the structure: it is wherever the scales sit.
 *
 * Neither end of any scale is the good one, so nothing here is coloured as
 * right or wrong. Only strain is coloured, as the other warning signs are.
 */

const STRAIN_STYLE = {
  high: "border-red-800 bg-red-950/30 text-red-200",
  elevated: "border-amber-800 bg-amber-950/30 text-amber-200",
} as const;

const SCALE_NAMES: Record<PoliticalScale["id"], string> = {
  power: "Power",
  economy: "Economy",
  rule: "Rule",
};

/** Where a reading sits, in words: "balanced", "leaning ordered", "ordered", "very ordered". */
export function scaleWords(scale: PoliticalScale): string {
  const size = Math.abs(scale.value);
  const end = (scale.value >= 0 ? scale.high : scale.low).toLowerCase();
  if (size < 0.15) return "balanced";
  if (size < 0.4) return `leaning ${end}`;
  if (size < 0.85) return end;
  return `very ${end}`;
}

function Scale({ scale }: { scale: PoliticalScale }) {
  // The marker's place along the bar: 0 at the low end, 100 at the high end.
  const place = Math.min(Math.max((scale.value + 1) * 50, 0), 100);
  return (
    <li data-scale={scale.id} data-value={scale.value.toFixed(2)}>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-stone-400">{scale.low}</span>
        <span className="text-stone-200">
          {SCALE_NAMES[scale.id]}: {scaleWords(scale)}
        </span>
        <span className="text-stone-400">{scale.high}</span>
      </div>
      <svg
        viewBox="0 0 100 6"
        preserveAspectRatio="none"
        className="mt-1 h-2.5 w-full rounded bg-stone-800"
        aria-hidden="true"
      >
        {/* The middle of the scale, and where the society sits on it. */}
        <rect x="49.75" width="0.5" height="6" className="fill-stone-600" />
        <rect
          x={Math.min(Math.max(place - 1.5, 0), 97)}
          width="3"
          height="6"
          className="fill-stone-200"
        />
      </svg>
    </li>
  );
}

export function PoliticsPanel({ politics, year }: { politics: Politics; year: number }) {
  const { structure, strain } = politics;
  const years = Math.max(year - structure.since_year, 0);
  return (
    <section aria-labelledby="politics-heading" className="space-y-3">
      <h3 id="politics-heading" className="text-sm text-stone-400">
        Political structure
      </h3>
      <div className="rounded-lg border border-stone-800 p-4">
        <p className="text-lg text-stone-100" data-structure={structure.id}>
          {structure.name}
        </p>
        <p className="text-xs text-stone-500">
          {years === 0 ? "New this year" : `For ${years} ${years === 1 ? "year" : "years"}`}. Nobody
          chooses it: it follows from what everyone does.
        </p>
        <div className="mt-3 grid gap-3 text-sm @2xl:grid-cols-2">
          <div>
            <p className="text-xs text-stone-400">What it does well</p>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-stone-300">
              {structure.strengths.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <div>
            <p className="text-xs text-stone-400">What it costs</p>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-stone-300">
              {structure.costs.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      <ul className="space-y-3" aria-label="The three scales">
        {politics.scales.map((scale) => (
          <Scale key={scale.id} scale={scale} />
        ))}
      </ul>
      <p className="text-xs text-stone-500">
        Neither end of a scale is the right one. Too far either way strains any structure.
        {politics.turnout !== null && (
          <> Last year {percent(politics.turnout)} of the living submitted a turn.</>
        )}
      </p>

      {politics.readings.length > 0 && (
        <ul className="space-y-1 text-sm text-stone-300">
          {politics.readings.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}

      {strain.level === "none" ? (
        <p className="text-sm text-stone-400" data-strain="none">
          {politics.can_break
            ? "No strain. This structure fits how people are living."
            : "No structure can break in the Stone Age: there is nothing else to become. The scales still move."}
        </p>
      ) : (
        <div
          role="status"
          data-strain={strain.level}
          className={`rounded-lg border p-3 text-sm ${STRAIN_STYLE[strain.level]}`}
        >
          <span className="font-semibold">
            {strain.level === "high" ? "High" : "Elevated"} strain
          </span>{" "}
          · {strain.reason}
          <p className="mt-1 text-xs opacity-80">
            While strain lasts, the structure may break in any year. How it ends depends on hunger,
            stability, weapons, institutions and turnout. There is never a date.
          </p>
        </div>
      )}
    </section>
  );
}
