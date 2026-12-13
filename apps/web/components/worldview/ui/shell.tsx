"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { EFFECT_TYPES } from "../effects/registry";
import { useReplay, useView } from "../store";

const MODE_KEY = "civ.world.mode";
export type ViewMode = "3d" | "2d";

/** The viewer's last choice of 3D or 2D. Storage can be blocked: then there is none. */
export function savedMode(): ViewMode | null {
  try {
    const saved = window.localStorage.getItem(MODE_KEY);
    return saved === "3d" || saved === "2d" ? saved : null;
  } catch {
    return null;
  }
}

function saveMode(mode: ViewMode) {
  try {
    window.localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Without storage the choice simply lasts for this visit.
  }
}

const never = () => () => undefined;

/**
 * One value from the page's address, read once the page is in the browser.
 * Null on the server and when the address does not have it.
 */
export function useAddressParam(name: string): string | null {
  return useSyncExternalStore(
    never,
    () => new URLSearchParams(window.location.search).get(name),
    () => null,
  );
}

/** The year and lineage being looked at, as they appear in the address. */
function selectionParams(): string {
  const replay = useReplay.getState();
  const selection = useView.getState().selection;
  const params = new URLSearchParams();
  if (replay.mode === "replay" && replay.year !== null) params.set("year", String(replay.year));
  if (selection?.kind === "lineage") params.set("lineage", String(selection.id));
  return params.toString();
}

/** The address of the other mode, carrying the same year and lineage. */
export function modeHref(basePath: string, to: ViewMode): string {
  const params = new URLSearchParams(selectionParams());
  if (to === "3d") params.set("view", "3d");
  const query = params.toString();
  return `${basePath}${to === "2d" ? "/2d" : ""}${query ? `?${query}` : ""}`;
}

/**
 * Wires the page's address to what is being looked at. On arrival, a year or
 * lineage in the address is shown. From then on the address follows the
 * viewer, so switching between 3D and 2D, or sharing the link, keeps both.
 *
 * Returns the effect to preview, when the address asks for one and previews
 * are allowed.
 */
export function useWorldAddress(worldKey: string, allowDebug: boolean): string | null {
  const asked = useAddressParam("debugEffect");
  const debugEffect = allowDebug && asked && EFFECT_TYPES.includes(asked) ? asked : null;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const year = Number(params.get("year"));
    const lineage = Number(params.get("lineage"));
    if (Number.isInteger(year) && year >= 1) useReplay.getState().showYear(year);
    else useReplay.getState().returnToLive();
    if (Number.isInteger(lineage) && lineage >= 1) {
      useView.getState().select({ kind: "lineage", id: lineage });
    }
    // A different world starts fresh: its years are not the last world's years.
  }, [worldKey]);

  useEffect(() => {
    const write = () => {
      const params = new URLSearchParams(window.location.search);
      params.delete("year");
      params.delete("lineage");
      for (const [name, value] of new URLSearchParams(selectionParams())) params.set(name, value);
      const query = params.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${query ? `?${query}` : ""}`,
      );
    };
    const stopReplay = useReplay.subscribe(write);
    const stopView = useView.subscribe((state, before) => {
      if (state.selection !== before.selection) write();
    });
    return () => {
      stopReplay();
      stopView();
    };
  }, []);

  return debugEffect;
}

/** The switch between the 3D world and the plain 2D view. Always in sight. */
export function ModeToggle({ basePath, mode }: { basePath: string; mode: ViewMode }) {
  const other: ViewMode = mode === "3d" ? "2d" : "3d";
  // Worked out on the click, so it carries whatever is selected at that moment.
  const [href, setHref] = useState(`${basePath}${other === "2d" ? "/2d" : "?view=3d"}`);
  const refresh = () => setHref(modeHref(basePath, other));
  return (
    <Link
      href={href}
      onMouseEnter={refresh}
      onFocus={refresh}
      onTouchStart={refresh}
      onClick={() => saveMode(other)}
      className="whitespace-nowrap rounded-md border border-stone-600 bg-stone-950/90 px-2 py-1.5 text-xs hover:border-stone-300 sm:px-3 sm:text-sm"
    >
      {/* Short on a phone, where the bar along the bottom has six buttons to fit. */}
      <span aria-hidden="true" className="sm:hidden">
        {other === "2d" ? "2D" : "3D"}
      </span>
      <span className="sr-only sm:not-sr-only">{other === "2d" ? "2D view" : "3D view"}</span>
    </Link>
  );
}
