"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { DashboardLoader } from "../../world/dashboard-screen";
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
import { FilterBar, QualityMenu, SearchBox } from "./controls";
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
}

/**
 * The world in 3D, with its panels: search and filters, whatever is selected,
 * the timeline, the live feed and the dashboard. Open to everyone; it reads
 * public data only and never asks who is looking.
 */
export function WorldView({ worldId, basePath, allowDebug }: WorldViewProps) {
  const router = useRouter();
  const debugEffect = useWorldAddress(String(worldId), allowDebug);
  const source = useScene(worldId, debugEffect);
  const { scene, current } = source;

  const capability = useCapability();
  const [slow, setSlow] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [dashboardOpen, setDashboardOpen] = useState(false);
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
              <div className="absolute left-3 top-3 z-10 w-60 space-y-2">
                <SearchBox scene={scene} />
                {live && !source.replaying && <FilterBar scene={scene} />}
              </div>
              <div className="absolute right-3 top-3 z-10 flex items-center gap-2">
                <p
                  data-testid="zoom-level"
                  className="rounded-md bg-stone-950/90 px-2 py-1 text-xs text-stone-200"
                  title="How close you are: world, region, settlement, person"
                >
                  {ZOOM_TEXT[zoom]}
                </p>
                <ModeToggle basePath={basePath} mode="3d" />
              </div>
              {selection && (
                <div className="absolute bottom-3 right-3 z-10 max-h-[70%] w-80 max-w-[calc(100%-1.5rem)] overflow-y-auto">
                  <SelectionPanel
                    scene={scene}
                    selection={selection}
                    replaying={source.replaying}
                  />
                </div>
              )}
              <p className="pointer-events-none absolute bottom-3 left-3 z-10 hidden rounded bg-stone-950/70 px-2 py-1 text-xs text-stone-300 sm:block">
                Drag to move · scroll to zoom · right-drag to turn · click anything
              </p>
            </>
          )}

          {dashboardOpen && (
            <div className="absolute inset-0 z-20 overflow-y-auto bg-stone-950/97 p-4">
              <button
                type="button"
                onClick={() => setDashboardOpen(false)}
                className="float-right rounded-md border border-stone-600 px-3 py-1 text-sm"
              >
                Close dashboard
              </button>
              <DashboardLoader />
            </div>
          )}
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
          <button
            type="button"
            aria-expanded={dashboardOpen}
            onClick={() => setDashboardOpen(!dashboardOpen)}
            className="rounded-md border border-stone-600 px-3 py-1.5 text-sm"
          >
            {dashboardOpen ? "Close dashboard" : "Dashboard"}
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
