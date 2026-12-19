"use client";

import { useEffect, useSyncExternalStore } from "react";
import { EFFECT_TYPES } from "../effects/registry";
import { useReplay, useView } from "../store";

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

/**
 * Wires the page's address to what is being looked at. On arrival, a year or
 * lineage in the address is shown. From then on the address follows the
 * viewer, so sharing the link, or coming back to it, keeps both.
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
