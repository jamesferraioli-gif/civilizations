"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  type Capability,
  MIN_CORES,
  lowerTier,
  probeCapability,
  startingTier,
  verdict,
} from "../quality";
import { useView } from "../store";
import { useBurial, useFigures, useScene } from "../use-scene";
import { ZOOM_TEXT } from "../zoom";
import { CameraButtons } from "./camera-buttons";
import { FilterBar, QualityMenu, SearchBox } from "./controls";
import { PanelButtons, PanelWindow, type Viewer, panelNavigator, usePanels } from "./windows";
import { FrameReport } from "./frame-report";
import { LiveFeed } from "./live-feed";
import { SelectionPanel, TwoDNotice } from "./panels";
import { Scrubber } from "./scrubber";
import { ModeToggle, modeHref, savedMode, useAddressParam, useWorldAddress } from "./shell";

// The 3D code is large and needs a browser: it loads only here, and only when wanted.
const WorldCanvas = dynamic(
  () => import("../scene/world-canvas").then((module) => module.WorldCanvas),
  {
    ssr: false,
    loading: () => <LoadingScreen text="Loading the 3D view…" />,
  },
);

function LoadingScreen({ text }: { text: string }) {
  return (
    <div
      role="status"
      className="absolute inset-0 grid place-items-center bg-stone-900 text-stone-300"
    >
      <p>{text}</p>
    </div>
  );
}

let probed: Capability | null = null;
const never = () => () => undefined;

/** What this device can draw. Null on the server; measured once in the browser. */
function useCapability(): Capability | null {
  return useSyncExternalStore(
    never,
    () => (probed ??= probeCapability()),
    () => null,
  );
}

export interface WorldViewProps {
  /** Null for the living world, or the id of an ended one. */
  worldId: number | null;
  /** "/world", or "/worlds/3" for an ended world. */
  basePath: string;
  /** Whether the address may ask for an effect preview. Never in production. */
  allowDebug: boolean;
  /** Who is looking: which windows they can open. Spectators when left out. */
  viewer?: Viewer;
}

const SPECTATOR: Viewer = { signedIn: false, living: false };

/**
 * The world in 3D, with its panels: search and filters, whatever is selected,
 * the timeline, the live feed and the dashboard. Open to everyone; it reads
 * public data only and never asks who is looking.
 */
export function WorldView({ worldId, basePath, allowDebug, viewer = SPECTATOR }: WorldViewProps) {
  const router = useRouter();
  const debugEffect = useWorldAddress(String(worldId), allowDebug);
  const source = useScene(worldId, debugEffect);
  const { scene, current } = source;

  const capability = useCapability();
  const [slow, setSlow] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [panels, openPanel] = usePanels();
  const closePanel = useCallback(() => openPanel({ panel: null, year: null }), [openPanel]);
  const navigate = useMemo(() => panelNavigator(openPanel), [openPanel]);
  const [feedOpen, setFeedOpen] = useState(true);
  const asked = Number(useAddressParam("measure"));
  const measure = Number.isInteger(asked) && asked >= 1 && asked <= 600 ? asked : 0;

  const tier = useView((state) => state.tier);
  const setTier = useView((state) => state.setTier);
  const zoom = useView((state) => state.zoom);
  const focusedRegionId = useView((state) => state.focusedRegionId);
  const selection = useView((state) => state.selection);
  const filtering = useView((state) => state.filter !== null);

  useEffect(() => {
    // Someone who chose 2D last time gets 2D again, unless they asked for 3D just now.
    const asked3d = new URLSearchParams(window.location.search).get("view") === "3d";
    if (!asked3d && savedMode() === "2d") {
      router.replace(modeHref(basePath, "2d"));
      return;
    }
  }, [basePath, router]);

  // Start on the tier that suits the device. The viewer can change it afterwards.
  useEffect(() => {
    if (capability) setTier(startingTier(capability));
  }, [capability, setTier]);

  const close = zoom === "settlement" || zoom === "person";
  const figures = useFigures(
    focusedRegionId,
    source.replaying && scene ? scene.year : null,
    !!scene && (close || filtering),
  );
  const burial = useBurial(focusedRegionId, !!scene && close && !source.replaying);

  const onSlow = useCallback(() => setSlow(true), []);
  const onReady = useCallback(() => undefined, []);
  const state = capability ? verdict(capability) : null;
  const twoD = modeHref(basePath, "2d");
  const lower = lowerTier(tier);
  const live = !!scene && scene.world.status === "active";

  return (
    <div className="flex flex-col gap-3 lg:flex-row">
      <div className="min-w-0 flex-1 space-y-3">
        <div className="relative h-[68vh] min-h-[420px] overflow-hidden rounded-lg border border-stone-800 bg-stone-900">
          {state === "needs_2d" ? (
            <div className="grid h-full place-items-center p-6">
              <TwoDNotice href={twoD}>
                This browser cannot draw the 3D world. Everything in it is also in the 2D view.
              </TwoDNotice>
            </div>
          ) : !scene || !capability ? (
            source.error ? (
              <div role="alert" className="grid h-full place-items-center p-6 text-center">
                <div className="space-y-3">
                  <p>
                    {source.error.status === 404
                      ? "There is no world to show yet."
                      : source.error.message}
                  </p>
                  <button
                    type="button"
                    onClick={source.retry}
                    className="rounded-md border border-stone-600 px-3 py-2 text-sm"
                  >
                    Try again
                  </button>
                </div>
              </div>
            ) : (
              <LoadingScreen text="Loading the world…" />
            )
          ) : (
            <WorldCanvas
              scene={scene}
              tier={tier}
              figures={figures.data ?? null}
              burial={burial.data ?? null}
              onSlow={onSlow}
              onReady={onReady}
            />
          )}

          {scene && state !== "needs_2d" && (
            <>
              <div className="absolute left-3 right-3 top-3 z-10 space-y-2 sm:right-auto sm:w-60">
                <SearchBox scene={scene} />
                {live && !source.replaying && <FilterBar scene={scene} />}
              </div>
              {/* On a phone these sit at the bottom, so the search box has the top to itself. */}
              {/* On a phone a bar along the bottom of the screen, like an app's, always in
                  reach above any window. On larger screens, top right of the view. */}
              <div className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-center gap-1 overflow-x-auto border-t border-stone-800 bg-stone-950/95 px-2 py-2 sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-3 sm:top-3 sm:justify-end sm:gap-2 sm:border-0 sm:bg-transparent sm:p-0">
                <p
                  data-testid="zoom-level"
                  className="hidden rounded-md bg-stone-950/90 px-2 py-1 text-xs text-stone-200 sm:block"
                  title="How close you are: world, region, settlement, person"
                >
                  {ZOOM_TEXT[zoom]}
                </p>
                <PanelButtons
                  viewer={viewer}
                  live={worldId === null}
                  state={panels}
                  open={openPanel}
                />
                <ModeToggle basePath={basePath} mode="3d" />
              </div>
              <CameraButtons />
              {selection && (
                <div className="absolute bottom-16 right-3 z-20 max-h-[70%] w-80 max-w-[calc(100%-1.5rem)] overflow-y-auto sm:bottom-3">
                  <SelectionPanel
                    scene={scene}
                    selection={selection}
                    replaying={source.replaying}
                  />
                </div>
              )}
              <p className="pointer-events-none absolute bottom-3 left-3 z-10 hidden rounded bg-stone-950/70 px-2 py-1 text-xs text-stone-300 sm:block">
                Drag to move · two fingers to turn and tilt · pinch or scroll to zoom · tap anything
              </p>
            </>
          )}

          <PanelWindow state={panels} navigate={navigate} onClose={closePanel} />
        </div>

        {state === "offer_2d" && !dismissed && !slow && (
          <TwoDNotice href={twoD}>
            {capability?.cores !== null && (capability?.cores ?? MIN_CORES) < MIN_CORES
              ? "This device may find the 3D world slow."
              : "This device is drawing the 3D world without a graphics chip, which is slow."}{" "}
            <button
              type="button"
              onClick={() => setDismissed(true)}
              className="underline underline-offset-4"
            >
              Stay in 3D
            </button>{" "}
            or
          </TwoDNotice>
        )}
        {slow && (
          <TwoDNotice href={twoD}>
            The 3D world is running slowly.{" "}
            {lower && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setTier(lower);
                    setSlow(false);
                  }}
                  className="font-medium underline underline-offset-4"
                >
                  Lower the detail
                </button>{" "}
                or
              </>
            )}
          </TwoDNotice>
        )}

        {measure > 0 && scene && capability && (
          <FrameReport
            seconds={measure}
            tier={tier}
            capability={capability}
            people={scene.regions.reduce((sum, region) => sum + region.population, 0)}
          />
        )}

        {current && (
          <Scrubber
            current={current}
            loading={source.loading}
            problem={source.replaying && source.error ? source.error.message : null}
          />
        )}
      </div>

      <aside className="space-y-3 lg:w-80">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={feedOpen}
            onClick={() => setFeedOpen(!feedOpen)}
            className="rounded-md border border-stone-600 px-3 py-1.5 text-sm"
          >
            {feedOpen ? "Hide live feed" : "Show live feed"}
          </button>
          <QualityMenu />
        </div>
        {feedOpen && (
          <section
            aria-label="Live feed panel"
            className="max-h-[70vh] overflow-y-auto rounded-lg border border-stone-800 p-3"
          >
            <h2 className="mb-2 font-semibold">Live feed</h2>
            {live ? (
              <LiveFeed paused={source.replaying} />
            ) : (
              <p className="text-sm text-stone-400">
                This world has ended. Its story is in the timeline.
              </p>
            )}
          </section>
        )}
      </aside>
    </div>
  );
}
