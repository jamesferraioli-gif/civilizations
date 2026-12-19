"use client";

import { useEffect, useState } from "react";
import type { WorldScene } from "../../../lib/worldview";
import { REGION_APPROACH } from "../locate";
import { useView } from "../store";
import { flyToRegion } from "./controls";

type State = "idle" | "looking" | "not_living" | "failed";

const MESSAGES: Partial<Record<State, string>> = {
  not_living: "You have no living character right now.",
  failed: "Could not find you. Try again in a moment.",
};
const MESSAGE_MS = 4000;

/**
 * Takes the camera to the viewer's own character and marks it.
 *
 * It asks the server which lineage is theirs and which region it lives in,
 * and flies to that region. Once the region's people have loaded, the scene
 * flies on to the figure itself and keeps a marker over it (see locate.ts).
 */
export function FindMeButton({ scene }: { scene: WorldScene }) {
  const [state, setState] = useState<State>("idle");

  useEffect(() => {
    if (state !== "not_living" && state !== "failed") return;
    const timer = setTimeout(() => setState("idle"), MESSAGE_MS);
    return () => clearTimeout(timer);
  }, [state]);

  async function find() {
    setState("looking");
    try {
      const response = await fetch("/api/me/whereabouts", { cache: "no-store" });
      if (!response.ok) return setState(response.status === 404 ? "not_living" : "failed");
      const me = (await response.json()) as { lineage_id: number; region_id: number | null };
      const regionId = me.region_id;
      // Not living, or living somewhere this view does not show (another world's replay).
      if (
        regionId === null ||
        !scene.regions.some((region) => region.id === regionId && region.discovered)
      ) {
        return setState("not_living");
      }
      const view = useView.getState();
      // Whatever card is open would sit over the very spot the camera is going to.
      view.select(null);
      flyToRegion(scene, regionId, REGION_APPROACH);
      view.requestLocate(me.lineage_id);
      setState("idle");
    } catch {
      setState("failed");
    }
  }

  const message = MESSAGES[state];
  return (
    <div className="relative">
      <button
        type="button"
        onClick={find}
        disabled={state === "looking"}
        title="Go to your character"
        className="whitespace-nowrap rounded-md border border-sky-700 bg-stone-950/90 px-2 py-1.5 text-xs text-sky-200 hover:border-sky-300 disabled:opacity-60 sm:px-3 sm:text-sm"
      >
        {state === "looking" ? "Finding…" : "Find me"}
      </button>
      {message && (
        <p
          role="status"
          className="absolute bottom-full right-0 z-30 mb-2 w-56 rounded-md border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-200 shadow-lg sm:bottom-auto sm:top-full sm:mb-0 sm:mt-2"
        >
          {message}
        </p>
      )}
    </div>
  );
}
