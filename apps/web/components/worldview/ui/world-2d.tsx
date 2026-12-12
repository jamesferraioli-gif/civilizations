"use client";

import { useMemo, useState } from "react";
import { label } from "../../../lib/worldview";
import { plural } from "../../../lib/world";
import { activeEffects } from "../effects/registry";
import { ACTIVITY_TEXT, activityOf } from "../motion";
import { settlementAsset, settlementText } from "../mapping";
import { useView } from "../store";
import { useFigures, useScene } from "../use-scene";
import { FilterBar, SearchBox } from "./controls";
import { LiveFeed } from "./live-feed";
import { SelectionPanel } from "./panels";
import { Scrubber } from "./scrubber";
import {
  PANEL_TITLES,
  PanelButtons,
  PanelContent,
  type Viewer,
  panelNavigator,
  usePanels,
} from "./windows";
import { ModeToggle, useWorldAddress } from "./shell";
import type { WorldViewProps } from "./world-view";

/** How many names a region lists before it says how many more there are. */
const NAMES_SHOWN = 300;

/**
 * The same world as the 3D view, as lists: for screen readers, slow devices,
 * and anyone who would rather read. It reads the same data through the same
 * hooks, so the two never disagree, and everything in it can be opened.
 */
const SPECTATOR: Viewer = { signedIn: false, living: false };

export function World2D({ worldId, basePath, allowDebug, viewer = SPECTATOR }: WorldViewProps) {
  const debugEffect = useWorldAddress(String(worldId), allowDebug);
  const source = useScene(worldId, debugEffect);
  const { scene, current } = source;
  const selection = useView((state) => state.selection);
  const select = useView((state) => state.select);
  const filter = useView((state) => state.filter);
  const [regionId, setRegionId] = useState<number | null>(null);
  const [panels, openPanel] = usePanels();
  const navigate = useMemo(() => panelNavigator(openPanel), [openPanel]);

  const discovered = scene?.regions.filter((region) => region.discovered) ?? [];
  const hidden = (scene?.regions.length ?? 0) - discovered.length;
  const peopleOf = discovered.find((region) => region.id === regionId) ?? discovered[0] ?? null;
  const figures = useFigures(
    peopleOf?.id ?? null,
    source.replaying && scene ? scene.year : null,
    !!scene,
  );

  if (!scene) {
    return source.error ? (
      <div role="alert" className="space-y-3 py-16 text-center">
        <p>
          {source.error.status === 404 ? "There is no world to show yet." : source.error.message}
        </p>
        <button
          type="button"
          onClick={source.retry}
          className="rounded-md border border-stone-600 px-3 py-2 text-sm"
        >
          Try again
        </button>
      </div>
    ) : (
      <p role="status" className="py-16 text-center text-stone-400">
        Loading the world…
      </p>
    );
  }

  const live = scene.world.status === "active";
  const effects = activeEffects(scene);
  const highlighted = new Set(filter?.lineageIds ?? []);
  const names = figures.data ?? [];

  return (
    <div className="flex flex-col gap-4 lg:flex-row">
      <div className="min-w-0 flex-1 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              World {scene.world.number}, year {scene.year}
            </h1>
            <p className="text-stone-400">
              Era {scene.world.era} · {plural(discovered.length, "region")} discovered
              {hidden > 0 && `, ${hidden} still unknown`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <PanelButtons viewer={viewer} live={worldId === null} state={panels} open={openPanel} />
            <ModeToggle basePath={basePath} mode="2d" />
          </div>
        </div>

        {panels.panel && (
          <section
            id="panel-window"
            aria-label={PANEL_TITLES[panels.panel]}
            className="rounded-lg border border-stone-800 p-4"
          >
            <PanelContent state={panels} navigate={navigate} />
          </section>
        )}

        {current && (
          <Scrubber
            current={current}
            loading={source.loading}
            problem={source.replaying && source.error ? source.error.message : null}
          />
        )}

        <div className="grid gap-2 sm:grid-cols-2">
          <SearchBox scene={scene} />
          {live && !source.replaying && <FilterBar scene={scene} />}
        </div>

        {effects.length > 0 && (
          <section aria-label="Happening now">
            <h2 className="mb-1 font-semibold">Happening now</h2>
            <ul className="space-y-1 text-sm text-amber-200">
              {effects.map((effect) => (
                <li key={effect.key}>
                  {effect.entry.name}:{" "}
                  {effect.regionIds.length === discovered.length && discovered.length > 1
                    ? "everywhere"
                    : effect.regionIds
                        .map((id) => discovered.find((region) => region.id === id)?.name)
                        .join(", ")}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-label="Regions">
          <h2 className="mb-1 font-semibold">Regions</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-stone-400">
                <tr>
                  <th className="py-1 pr-3 font-normal">Region</th>
                  <th className="py-1 pr-3 font-normal">Terrain</th>
                  <th className="py-1 pr-3 font-normal">People</th>
                  <th className="py-1 pr-3 font-normal">Cap</th>
                  <th className="py-1 font-normal">Settlement</th>
                </tr>
              </thead>
              <tbody>
                {discovered.map((region) => (
                  <tr key={region.id} className="border-t border-stone-800">
                    <td className="py-1.5 pr-3">
                      <button
                        type="button"
                        className="underline underline-offset-4"
                        onClick={() => {
                          setRegionId(region.id);
                          select({ kind: "region", id: region.id });
                        }}
                      >
                        {region.name}
                      </button>
                    </td>
                    <td className="py-1.5 pr-3">{label(region.terrain ?? "unknown")}</td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {region.population.toLocaleString("en")}
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums">{region.cap.toLocaleString("en")}</td>
                    <td className="py-1.5">
                      {settlementText(settlementAsset(region, scene.world.era, scene.mapping))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {peopleOf && (
          <section aria-label="People">
            <h2 className="mb-1 font-semibold">
              People of {peopleOf.name}{" "}
              <span className="font-normal text-stone-400">
                ({peopleOf.population.toLocaleString("en")})
              </span>
            </h2>
            {figures.isPending ? (
              <p role="status" className="text-sm text-stone-400">
                Loading…
              </p>
            ) : names.length === 0 ? (
              <p className="text-sm text-stone-400">Nobody lives here.</p>
            ) : (
              <ul className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
                {names.slice(0, NAMES_SHOWN).map((figure) => (
                  <li key={figure.id}>
                    <button
                      type="button"
                      onClick={() => select({ kind: "lineage", id: figure.id })}
                      className={`underline-offset-4 hover:underline ${
                        highlighted.has(figure.id) ? "font-semibold text-amber-300" : ""
                      }`}
                    >
                      {figure.lineage_name}
                    </button>
                    {scene.mapping.showLastActions && (
                      <span className="text-stone-500">
                        {" "}
                        · {ACTIVITY_TEXT[activityOf(figure.last_action)].toLowerCase()}
                      </span>
                    )}
                  </li>
                ))}
                {names.length > NAMES_SHOWN && (
                  <li className="text-stone-500">
                    and {(names.length - NAMES_SHOWN).toLocaleString("en")} more: search to find one
                  </li>
                )}
              </ul>
            )}
          </section>
        )}

        {scene.projects.length > 0 && (
          <section aria-label="Projects">
            <h2 className="mb-1 font-semibold">Projects</h2>
            <ul className="space-y-1 text-sm">
              {scene.projects.map((project) => (
                <li key={project.id}>
                  <button
                    type="button"
                    className="underline underline-offset-4"
                    onClick={() => select({ kind: "project", id: project.id })}
                  >
                    {label(project.type)}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-label="Monuments">
          <h2 className="mb-1 font-semibold">Monuments</h2>
          {scene.monuments.length === 0 ? (
            <p className="text-sm text-stone-400">
              None. A monument is raised when more than{" "}
              {Math.round(scene.mapping.monumentToll * 100)}% of the living die in one year.
            </p>
          ) : (
            <ul className="space-y-1 text-sm">
              {scene.monuments.map((monument) => (
                <li key={monument.id}>
                  <button
                    type="button"
                    className="underline underline-offset-4"
                    onClick={() => select({ kind: "monument", id: monument.id })}
                  >
                    Year {monument.year}
                  </button>
                  <span className="text-stone-400"> · {plural(monument.deaths, "death")}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <aside className="space-y-3 lg:w-80">
        {selection && (
          <SelectionPanel scene={scene} selection={selection} replaying={source.replaying} />
        )}
        <section aria-label="Live feed panel" className="rounded-lg border border-stone-800 p-3">
          <h2 className="mb-2 font-semibold">Live feed</h2>
          {live ? (
            <LiveFeed paused={source.replaying} />
          ) : (
            <p className="text-sm text-stone-400">
              This world has ended. Its story is in the timeline.
            </p>
          )}
        </section>
      </aside>
    </div>
  );
}
