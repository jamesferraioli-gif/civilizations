import type { PublicLineage } from "../../lib/skills";

const RECORD_ROWS: [keyof PublicLineage["record"], string][] = [
  ["lives", "Lives lived"],
  ["longest_life", "Longest life"],
  ["eras_witnessed", "Eras witnessed"],
  ["die_offs_survived", "Die-offs survived"],
  ["goals_completed", "Goals completed"],
  ["discoveries", "Discoveries"],
  ["projects_contributed", "Projects contributed to"],
];

/**
 * What anyone may see of a lineage: where its character lives, their skill, how
 * long this life has lasted, and the lineage's record. It takes only the public
 * fields, so gold, actions and dilemma answers cannot reach it. The owner's
 * profile and the public card both use this one component.
 */
export function PublicLineageCard({ lineage }: { lineage: PublicLineage }) {
  const { character, record } = lineage;
  return (
    <section
      aria-label={`The ${lineage.name} lineage`}
      className="rounded-lg border border-stone-700 bg-stone-900/60 p-4"
    >
      <h3 className="text-xl font-semibold text-amber-200">{lineage.name}</h3>
      {character ? (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-stone-500">This life</dt>
            <dd>Year {character.years_lived + 1} of this life</dd>
          </div>
          <div>
            <dt className="text-stone-500">Region</dt>
            <dd>{character.region}</dd>
          </div>
          <div>
            <dt className="text-stone-500">Skill</dt>
            <dd>
              {character.skill
                ? `${character.skill.name}, level ${character.skill_level}`
                : "None yet"}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="mt-2 text-sm text-stone-400">Not living at the moment.</p>
      )}
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-stone-800 pt-3 text-sm sm:grid-cols-4">
        {RECORD_ROWS.map(([field, label]) => (
          <div key={field}>
            <dt className="text-stone-500">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">
              {record[field].toLocaleString("en")}
              {field === "longest_life" && (
                <span className="text-sm font-normal text-stone-400">
                  {" "}
                  {record[field] === 1 ? "year" : "years"}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
