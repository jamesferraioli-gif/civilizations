"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { type Burial, type WorldScene, label } from "../../../lib/worldview";
import { causeLabel, plural } from "../../../lib/world";
import { EFFECTS } from "../effects/registry";
import { projectStateText, settlementAsset, settlementText } from "../mapping";
import { type Selection, useView } from "../store";
import { useBurial, useLineageCard } from "../use-scene";

function Panel({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <section
      aria-label={title}
      className="rounded-lg border border-stone-700 bg-stone-950/95 p-4 text-sm shadow-lg"
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <h2 className="text-lg font-semibold leading-tight">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded border border-stone-700 px-2 py-0.5 text-stone-300 hover:border-stone-400"
        >
          ×
        </button>
      </div>
      {children}
    </section>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
      {rows.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-stone-400">{name}</dt>
          <dd className="tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A lineage's public card. Shows only what the public endpoint returns. */
export function LineageCard({
  lineageId,
  at,
  onClose,
}: {
  lineageId: number;
  /** In replay: the world and year to show the lineage as of. */
  at: { worldId: number; year: number } | null;
  onClose: () => void;
}) {
  const query = useLineageCard(lineageId, at);
  if (query.isPending) {
    return (
      <Panel title="Lineage" onClose={onClose}>
        <p role="status" className="text-stone-400">
          Loading…
        </p>
      </Panel>
    );
  }
  if (query.isError) {
    return (
      <Panel title="Lineage" onClose={onClose}>
        <p role="alert">{query.error.message}</p>
      </Panel>
    );
  }
  const card = query.data;
  const standing = {
    living: card.life
      ? `Living in ${card.life.region_name}, ${plural(card.life.years, "year")} into this life`
      : "Living",
    queued: `Waiting to be born, number ${card.queue_position} in the queue`,
    dead: "Not living, and not in the queue",
    unborn: "Has not lived yet",
  }[card.status];
  return (
    <Panel title={`The ${card.name} lineage`} onClose={onClose}>
      <p className="mb-3 text-stone-300">
        {standing}.{at && <span className="text-stone-500"> As of year {at.year}.</span>}
      </p>
      <Facts
        rows={[
          ...(card.life
            ? ([
                ["Region", card.life.region_name],
                ["Years this life", card.life.years],
                [
                  "Skill",
                  card.life.skill
                    ? `${label(card.life.skill)}, level ${card.life.skill_level ?? 1}`
                    : "None yet",
                ],
              ] as [string, ReactNode][])
            : []),
          ["Lives lived", card.lives],
          ["Longest life", plural(card.longest_life, "year")],
          ["Eras witnessed", card.eras_witnessed],
          ["Die-offs survived", card.die_offs_survived],
          ["Goals completed", card.goals_completed],
          ["Discoveries", card.discoveries],
          ["Projects contributed to", card.projects_contributed],
        ]}
      />
      {card.past_lives.length > 0 && (
        <>
          <h3 className="mb-1 mt-4 font-medium">Past lives</h3>
          <ul className="max-h-40 space-y-1 overflow-y-auto text-stone-300">
            {card.past_lives.map((life) => (
              <li key={`${life.world_number}-${life.born_year}`}>
                World {life.world_number}, years {life.born_year} to {life.died_year}:{" "}
                {causeLabel(life.cause).toLowerCase()}, in {life.region_name}
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

function BurialList({ burial }: { burial: Burial }) {
  const select = useView((state) => state.select);
  if (burial.dead.length === 0) return <p className="text-stone-400">Nobody is buried here yet.</p>;
  return (
    <>
      <ul className="max-h-56 space-y-1 overflow-y-auto">
        {burial.dead.map((entry) => (
          <li key={entry.lineage_id}>
            <button
              type="button"
              onClick={() => select({ kind: "lineage", id: entry.lineage_id })}
              className="text-left underline-offset-4 hover:underline"
            >
              {entry.lineage_name}
            </button>
            <span className="text-stone-400">
              {" "}
              · died year {entry.died_year}, {causeLabel(entry.cause).toLowerCase()}
              {entry.queued && " · in the queue"}
            </span>
          </li>
        ))}
      </ul>
      {burial.more > 0 && (
        <p className="mt-2 text-stone-500">And {burial.more.toLocaleString("en")} more.</p>
      )}
    </>
  );
}

/** A region's dead, as a list. The same list the stones in the 3D plot stand for. */
export function BurialPanel({
  regionId,
  name,
  onClose,
}: {
  regionId: number;
  name: string;
  onClose: () => void;
}) {
  const query = useBurial(regionId);
  return (
    <Panel title={`${name} burial ground`} onClose={onClose}>
      {query.isPending ? (
        <p role="status" className="text-stone-400">
          Loading…
        </p>
      ) : query.isError ? (
        <p role="alert">{query.error.message}</p>
      ) : (
        <BurialList burial={query.data} />
      )}
    </Panel>
  );
}

/** Whatever is selected: a region, a lineage, a monument, a project or a burial ground. */
export function SelectionPanel({
  scene,
  selection,
  replaying,
}: {
  scene: WorldScene;
  selection: Selection;
  replaying: boolean;
}) {
  const select = useView((state) => state.select);
  const close = () => select(null);
  const regionName = (id: number) =>
    scene.regions.find((region) => region.id === id)?.name ?? "Unknown";

  if (selection.kind === "lineage") {
    return (
      <LineageCard
        lineageId={selection.id}
        at={replaying ? { worldId: scene.world.id, year: scene.year } : null}
        onClose={close}
      />
    );
  }

  if (selection.kind === "region") {
    const region = scene.regions.find((r) => r.id === selection.id);
    // An undiscovered region has nothing to tell.
    if (!region?.discovered) return null;
    const events = [...scene.cataclysms, ...scene.windfalls].filter((event) =>
      "tier" in event && event.tier === "extinction" ? true : event.region_ids.includes(region.id),
    );
    return (
      <Panel title={region.name ?? "Region"} onClose={close}>
        <Facts
          rows={[
            ["Terrain", label(region.terrain ?? "unknown")],
            ["Population", region.population.toLocaleString("en")],
            ["Cap", region.cap.toLocaleString("en")],
            ["Settlement", settlementText(settlementAsset(region, scene.world.era, scene.mapping))],
          ]}
        />
        {events.length > 0 && (
          <p className="mt-3 text-amber-200">
            {events.map((event) => EFFECTS[event.type]?.name ?? label(event.type)).join(", ")} until
            year {Math.max(...events.map((event) => event.ends_year))}.
          </p>
        )}
        <button
          type="button"
          onClick={() => select({ kind: "burial", id: region.id })}
          className="mt-3 underline underline-offset-4"
        >
          Burial ground
        </button>
      </Panel>
    );
  }

  if (selection.kind === "burial") {
    return <BurialPanel regionId={selection.id} name={regionName(selection.id)} onClose={close} />;
  }

  if (selection.kind === "monument") {
    const monument = scene.monuments.find((m) => m.id === selection.id);
    if (!monument) return null;
    return (
      <Panel title={`Monument to year ${monument.year}`} onClose={close}>
        <p className="text-stone-300">
          In year {monument.year}, {plural(monument.deaths, "person", "people")} died in{" "}
          {regionName(monument.region_id)}: {Math.round(monument.toll * 100)}% of everyone alive.
        </p>
        <Facts rows={[["Cause", EFFECTS[monument.cause]?.name ?? causeLabel(monument.cause)]]} />
      </Panel>
    );
  }

  const project = scene.projects.find((p) => p.id === selection.id);
  if (!project) return null;
  return (
    <Panel title={label(project.type)} onClose={close}>
      <Facts
        rows={[
          ["Region", regionName(project.region_id)],
          ["State", projectStateText(project)],
          [
            "Progress",
            `${Math.min(100, Math.round((project.progress / Math.max(1, project.labour_required)) * 100))}%`,
          ],
        ]}
      />
    </Panel>
  );
}

/** Shown where the world would be when the device cannot draw it. */
export function TwoDNotice({ href, children }: { href: string; children: ReactNode }) {
  return (
    <div role="status" className="rounded-lg border border-amber-800 bg-amber-950/40 p-3 text-sm">
      {children}{" "}
      <Link href={href} className="font-medium underline underline-offset-4">
        Open the 2D view
      </Link>
    </div>
  );
}
