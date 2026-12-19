"use client";

import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback, useState } from "react";
import {
  CHRONICLE_KINDS,
  type ChronicleEntry,
  type ChronicleKind,
  type ChroniclePage,
  type Hall,
  type NotableLife,
} from "../../lib/chronicle";
import { type MonumentData, getPublic } from "../../lib/worldview";
import { useYearResolved } from "../world/use-world";
import { useView } from "../worldview/store";

/**
 * The chronicle: the permanent history of the world, newest first, and the
 * hall of worlds that came before. Public to everyone. Nothing here is an
 * action, a dilemma answer or gold, and nothing is sorted or worked out in the
 * browser: the order and the figures are the server's.
 */

type Filter = "highlights" | "all" | ChronicleKind;

const FILTER_LABELS: Record<Filter, string> = {
  highlights: "Highlights",
  all: "Everything",
  era_change: "Era changes",
  regression: "Regressions",
  die_off: "Die-offs",
  cataclysm: "Cataclysms",
  death: "Deaths",
  discovery: "Discoveries",
  project_credit: "Projects",
  notable_life: "Notable lives",
};
const FILTERS: Filter[] = ["highlights", "all", ...CHRONICLE_KINDS];
const KIND_MARKS: Record<ChronicleKind, string> = {
  era_change: "▲",
  regression: "▼",
  die_off: "✝",
  cataclysm: "✹",
  death: "·",
  discovery: "✦",
  project_credit: "▣",
  notable_life: "★",
};
const TRIGGER_NAMES: Record<string, string> = {
  era_transition: "The change of era",
  skill_out_of_band: "A skill out of balance",
  food_shortage_or_surplus: "Food",
  density: "Crowding and disease",
  low_stability: "Unrest",
};
const RECORD_LABELS: Record<NotableLife["record"], string> = {
  oldest_living: "Oldest living",
  longest_life_world: "Longest life in this world",
  longest_life_ever: "Longest life of any world",
};

const percent = (share: number | undefined) =>
  share === undefined ? "" : `${Math.round(share * 1000) / 10}%`;
const isFilter = (value: string | null): value is Filter =>
  value !== null && (FILTERS as string[]).includes(value);

/** A lineage's name: a link to its card while the lineage exists, plain text once it is gone. */
export function LineageName({
  id,
  name,
  linkable,
}: {
  id: number;
  name: string;
  linkable: boolean;
}) {
  if (!linkable) return <span>{name}</span>;
  return (
    <a
      href={`/lineages/${id}`}
      className="underline"
      onClick={(event) => {
        // Already in the world: open the card in place.
        event.preventDefault();
        useView.getState().select({ kind: "lineage", id });
      }}
    >
      {name}
    </a>
  );
}

/** An entry's sentence, with the lineage it names turned into a link. */
function EntryText({ entry }: { entry: ChronicleEntry }) {
  const name = entry.data.lineageName;
  const who = entry.lineages[0];
  if (!name || !who || !entry.text.includes(name)) return <>{entry.text}</>;
  const [before, ...rest] = entry.text.split(name);
  return (
    <>
      {before}
      <LineageName id={who.id} name={name} linkable={who.linkable} />
      {rest.join(name)}
    </>
  );
}

/** The calculation behind a die-off: what set it off, what was expected, and what luck did. */
export function DieOffDetail({ entry }: { entry: ChronicleEntry }) {
  const { factors = [], expectedToll, luck, finalToll, living, deaths } = entry.data;
  return (
    <div className="space-y-2 text-sm">
      <table className="w-full text-left">
        <caption className="sr-only">What set it off</caption>
        <thead className="text-xs text-stone-400">
          <tr>
            <th scope="col" className="font-normal">
              Trigger
            </th>
            <th scope="col" className="text-right font-normal">
              Weight
            </th>
            <th scope="col" className="text-right font-normal">
              Expected toll
            </th>
          </tr>
        </thead>
        <tbody>
          {factors.map((factor) => (
            <tr key={factor.trigger} className="border-t border-stone-800">
              <th scope="row" className="py-1 font-normal">
                {TRIGGER_NAMES[factor.trigger] ?? factor.trigger}
              </th>
              <td className="text-right tabular-nums">
                {Math.round(factor.imbalance * 100) / 100}
              </td>
              <td className="text-right tabular-nums">{percent(factor.expectedToll)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="grid grid-cols-3 gap-2">
        <div>
          <dt className="text-xs text-stone-400">Expected toll</dt>
          <dd className="tabular-nums">{percent(expectedToll)}</dd>
        </div>
        <div>
          <dt className="text-xs text-stone-400">Luck</dt>
          <dd className="tabular-nums">×{Math.round((luck ?? 1) * 100) / 100}</dd>
        </div>
        <div>
          <dt className="text-xs text-stone-400">Final toll</dt>
          <dd className="tabular-nums">{percent(finalToll)}</dd>
        </div>
      </dl>
      <p className="text-xs text-stone-400">
        The triggers set what to expect; luck moved it {(luck ?? 1) >= 1 ? "up" : "down"}. It took{" "}
        {deaths?.toLocaleString("en")} of {living?.toLocaleString("en")}.
      </p>
    </div>
  );
}

function CataclysmDetail({ entry }: { entry: ChronicleEntry }) {
  const { name, tier, toll, living, deaths, effectYears } = entry.data;
  return (
    <dl className="grid grid-cols-2 gap-2 text-sm">
      <div>
        <dt className="text-xs text-stone-400">Event</dt>
        <dd>
          {name} ({tier})
        </dd>
      </div>
      <div>
        <dt className="text-xs text-stone-400">Expected toll</dt>
        <dd className="tabular-nums">{percent(toll)}</dd>
      </div>
      <div>
        <dt className="text-xs text-stone-400">Took</dt>
        <dd className="tabular-nums">
          {deaths?.toLocaleString("en")} of {living?.toLocaleString("en")}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-stone-400">Aftermath</dt>
        <dd>
          {effectYears} {effectYears === 1 ? "year" : "years"}
        </dd>
      </div>
    </dl>
  );
}

/** A finished project's builders, in the order sent: largest contribution first. */
export function CreditRoll({ entry }: { entry: ChronicleEntry }) {
  const builders = entry.data.builders ?? [];
  return (
    <ol aria-label="Roll of builders" className="space-y-0.5 text-sm">
      {builders.map((builder) => (
        <li key={builder.lineageId} className="flex items-baseline justify-between gap-2">
          <span>
            <span className="text-stone-500 tabular-nums">{builder.rank}.</span>{" "}
            <LineageName id={builder.lineageId} name={builder.name} linkable={builder.linkable} />
          </span>
          <span className="text-xs text-stone-400 tabular-nums">
            {Math.round(builder.contribution)}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function EntryCard({ entry }: { entry: ChronicleEntry }) {
  const [open, setOpen] = useState(false);
  const detail: ReactNode =
    entry.kind === "die_off" ? (
      <DieOffDetail entry={entry} />
    ) : entry.kind === "cataclysm" ? (
      <CataclysmDetail entry={entry} />
    ) : entry.kind === "project_credit" ? (
      <CreditRoll entry={entry} />
    ) : null;
  const sentence = entry.text.replace(/^Year \d+: /, "");
  return (
    <li className="border-l-2 border-stone-700 pl-3">
      <p className="text-sm">
        <span aria-hidden className="mr-1.5 text-stone-500">
          {KIND_MARKS[entry.kind]}
        </span>
        <span className="sr-only">{FILTER_LABELS[entry.kind]}: </span>
        <EntryText
          entry={{ ...entry, text: sentence.charAt(0).toUpperCase() + sentence.slice(1) }}
        />
        {entry.monument_id !== null && (
          <span className="ml-2 rounded-full border border-stone-500 px-2 py-0.5 text-xs text-stone-300">
            A monument stands
          </span>
        )}
      </p>
      {detail && (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`entry-${entry.id}`}
            onClick={() => setOpen(!open)}
            className="mt-1 text-xs underline"
          >
            {open
              ? "Hide"
              : entry.kind === "project_credit"
                ? "Show the roll of builders"
                : "Show the calculation"}
          </button>
          {open && (
            <div id={`entry-${entry.id}`} className="mt-2 rounded-md border border-stone-800 p-3">
              {detail}
            </div>
          )}
        </>
      )}
    </li>
  );
}

export function NotableLives({ lives }: { lives: readonly NotableLife[] }) {
  if (lives.length === 0) return null;
  return (
    <section aria-label="Notable lives" className="space-y-1">
      <h2 className="text-sm font-medium text-stone-400">Notable lives</h2>
      <ul className="space-y-1 text-sm">
        {lives.map((life) => (
          <li key={life.record} className="flex items-baseline justify-between gap-2">
            <span className="text-stone-400">{RECORD_LABELS[life.record]}</span>
            <span>
              <LineageName id={life.lineage_id} name={life.name} linkable={life.name !== ""} />,{" "}
              {life.years} years
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function fetchPage(filter: Filter, to: number | null, cursor: string | null) {
  const params = new URLSearchParams({ order: "newest" });
  if (filter === "highlights") params.set("highlights", "1");
  else if (filter !== "all") params.set("kind", filter);
  if (to) params.set("to", String(to));
  if (cursor) params.set("cursor", cursor);
  const response = await fetch(`/api/chronicle?${params}`, { cache: "no-store" });
  if (!response.ok) throw new Error("The chronicle could not be loaded.");
  return (await response.json()) as ChroniclePage;
}

/** Reads the filter from the address and keeps it there, so a link or a reload shows the same thing. */
function useKindFilter(): [Filter, (next: Filter) => void] {
  const [filter, setFilter] = useState<Filter>(() => {
    if (typeof window === "undefined") return "highlights";
    const kind = new URLSearchParams(window.location.search).get("kind");
    return isFilter(kind) ? kind : "highlights";
  });
  const change = useCallback((next: Filter) => {
    setFilter(next);
    const url = new URL(window.location.href);
    if (next === "highlights") url.searchParams.delete("kind");
    else url.searchParams.set("kind", next);
    window.history.replaceState(window.history.state, "", url);
  }, []);
  return [filter, change];
}

/** The Chronicle window. */
/** One monument, opened by its address: what it remembers and who was lost. */
export function MonumentCard({ id }: { id: number }) {
  const query = useQuery<MonumentData, Error>({
    queryKey: ["monument", id],
    queryFn: ({ signal }) => getPublic<MonumentData>(`/api/monuments/${id}`, signal),
    staleTime: Infinity,
    retry: false,
  });
  if (query.isPending) return null;
  if (query.isError) {
    return (
      <p role="alert" className="text-sm text-stone-400">
        That monument could not be found.
      </p>
    );
  }
  const monument = query.data;
  const unnamed = monument.lost_count - monument.lost.length;
  return (
    <section
      aria-label={`Monument of year ${monument.year}`}
      className="space-y-2 rounded-lg border border-amber-800 bg-amber-950/30 p-3 text-sm"
    >
      <h3 className="font-semibold text-amber-100">
        Monument of year {monument.year}
        {monument.region_name ? `, in ${monument.region_name}` : ""}
        <span className="font-normal text-stone-400"> · world {monument.world_number}</span>
      </h3>
      {monument.text && <p className="text-stone-200">{monument.text}</p>}
      <p className="text-stone-300">
        It took {Math.round(monument.toll_pct * 100)}% of everyone alive.{" "}
        {monument.lost_count === 1 ? "1 lineage was" : `${monument.lost_count} lineages were`} lost.
      </p>
      {monument.lost.length > 0 && (
        <ul aria-label="Lineages lost" className="flex flex-wrap gap-x-3 gap-y-1">
          {monument.lost.map((row) => (
            <li key={row.lineage_id}>
              <LineageName id={row.lineage_id} name={row.name} linkable />
            </li>
          ))}
        </ul>
      )}
      {unnamed > 0 && monument.lost.length > 0 && (
        <p className="text-stone-400">And {unnamed} more who can no longer be named.</p>
      )}
    </section>
  );
}

/** The monument named in the address, if one is. */
function monumentInAddress(): number | null {
  if (typeof window === "undefined") return null;
  const id = Number(new URLSearchParams(window.location.search).get("monument"));
  return Number.isInteger(id) && id > 0 ? id : null;
}

export function ChronicleScreen() {
  const client = useQueryClient();
  const [filter, setFilter] = useKindFilter();
  const [jump, setJump] = useState("");
  const [to, setTo] = useState<number | null>(null);
  const [monument] = useState(monumentInAddress);
  const query = useInfiniteQuery<ChroniclePage, Error>({
    queryKey: ["chronicle", filter, to],
    queryFn: ({ pageParam }) => fetchPage(filter, to, pageParam as string | null),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
  });
  useYearResolved(
    useCallback(() => void client.invalidateQueries({ queryKey: ["chronicle"] }), [client]),
  );

  const pages = query.data?.pages ?? [];
  const entries = pages.flatMap((page) => page.entries);
  const years = [...new Set(entries.map((entry) => entry.year))];
  return (
    <div className="space-y-4">
      <p className="text-sm text-stone-400">
        The permanent history of this world.{" "}
        <a href="/world?panel=hall" className="underline">
          Hall of worlds
        </a>
      </p>
      {monument !== null && <MonumentCard id={monument} />}
      {pages[0]?.notable_lives && <NotableLives lives={pages[0].notable_lives} />}

      <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
        {FILTERS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={filter === option}
            onClick={() => setFilter(option)}
            className={`rounded-full border px-2.5 py-1 text-xs ${
              filter === option
                ? "border-amber-200 bg-amber-200 text-stone-900"
                : "border-stone-600 text-stone-200"
            }`}
          >
            {FILTER_LABELS[option]}
          </button>
        ))}
      </div>
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const year = Number(jump);
          setTo(/^[0-9]+$/.test(jump) && year >= 1 ? year : null);
        }}
      >
        <label htmlFor="chronicle-year" className="text-xs text-stone-400">
          Jump to year
        </label>
        <input
          id="chronicle-year"
          inputMode="numeric"
          value={jump}
          onChange={(event) => setJump(event.target.value.trim())}
          className="w-20 rounded-md border border-stone-600 bg-stone-950 px-2 py-1 text-sm"
        />
        <button type="submit" className="rounded-md border border-stone-600 px-2.5 py-1 text-xs">
          Go
        </button>
        {to !== null && (
          <button
            type="button"
            onClick={() => {
              setTo(null);
              setJump("");
            }}
            className="text-xs underline"
          >
            Back to the latest
          </button>
        )}
      </form>

      {query.isPending && <p className="text-stone-400">Loading…</p>}
      {query.isError && (
        <p role="alert" className="text-stone-300">
          {query.error.message}
        </p>
      )}
      {query.isSuccess && entries.length === 0 && (
        <p className="text-stone-300">
          {filter === "highlights" || filter === "all"
            ? "Nothing has been written yet. The chronicle begins when a year resolves."
            : `No ${FILTER_LABELS[filter].toLowerCase()} have been recorded.`}
        </p>
      )}
      {years.map((year) => (
        <section key={year} aria-label={`Year ${year}`} className="space-y-2">
          <h2 className="text-sm font-semibold">Year {year}</h2>
          <ul className="space-y-2">
            {entries
              .filter((entry) => entry.year === year)
              .map((entry) => (
                <EntryCard key={entry.id} entry={entry} />
              ))}
          </ul>
        </section>
      ))}
      {query.hasNextPage && (
        <button
          type="button"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
          className="rounded-md border border-stone-600 px-3 py-1.5 text-sm disabled:opacity-50"
        >
          {query.isFetchingNextPage ? "Loading…" : "Earlier entries"}
        </button>
      )}
    </div>
  );
}

const CAUSE_WORDS: Record<string, string> = {
  attrition: "A die-off",
  starvation: "Hunger",
  sickness: "Sickness",
  collapse: "Collapse",
  unknown: "Unknown",
};
const causeWords = (cause: string) =>
  CAUSE_WORDS[cause] ?? cause.replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase());

export function HallView({ hall }: { hall: Hall }) {
  const {
    longest_lived_lineage: oldest,
    longest_world: longest,
    furthest_era: furthest,
  } = hall.records;
  return (
    <div className="space-y-5">
      <section aria-label="Records across all worlds" className="space-y-1">
        <h2 className="text-sm font-medium text-stone-400">Records across all worlds</h2>
        <dl className="space-y-1 text-sm">
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-stone-400">Longest-lived lineage</dt>
            <dd>
              {oldest ? (
                <>
                  <LineageName
                    id={oldest.lineage_id}
                    name={oldest.name}
                    linkable={oldest.linkable}
                  />
                  , {oldest.years} years
                </>
              ) : (
                "None yet"
              )}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-stone-400">Longest world</dt>
            <dd>{longest ? `World ${longest.number}, ${longest.years} years` : "None yet"}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-stone-400">Furthest era reached</dt>
            <dd>{furthest ? `${furthest.era_name}, by world ${furthest.number}` : "None yet"}</dd>
          </div>
        </dl>
      </section>
      <section aria-label="Ended worlds" className="space-y-2">
        <h2 className="text-sm font-medium text-stone-400">Ended worlds</h2>
        {hall.ended.length === 0 ? (
          <p className="text-stone-300">No world has ended yet. This is the first.</p>
        ) : (
          <ul className="space-y-2">
            {hall.ended.map((world) => (
              <li
                key={world.world_id}
                aria-label={`World ${world.number}`}
                className="rounded-lg border border-stone-700 bg-stone-900/40 p-3 text-sm"
              >
                <p className="font-semibold">
                  World {world.number}
                  {world.thousand_year && (
                    <span className="ml-2 rounded-full border border-amber-300 px-2 py-0.5 text-xs text-amber-200">
                      Thousand-year record
                    </span>
                  )}
                </p>
                <p className="text-stone-300">
                  Lasted {world.years_lasted} {world.years_lasted === 1 ? "year" : "years"}. Reached
                  the {world.furthest_era_name} era. Finished by:{" "}
                  {causeWords(world.cause).toLowerCase()}.
                </p>
                <p className="text-xs text-stone-400">
                  Planets settled: {world.planets_settled}. Alive at the end: {world.planets_alive}.
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** The Hall of worlds window. */
export function HallScreen() {
  const query = useQuery<Hall, Error>({
    queryKey: ["hall"],
    queryFn: async () => {
      const response = await fetch("/api/hall", { cache: "no-store" });
      if (!response.ok) throw new Error("The hall of worlds could not be loaded.");
      return (await response.json()) as Hall;
    },
  });
  if (query.data) return <HallView hall={query.data} />;
  if (query.isError) {
    return (
      <p role="alert" className="text-stone-300">
        {query.error.message}
      </p>
    );
  }
  return <p className="text-stone-400">Loading…</p>;
}
