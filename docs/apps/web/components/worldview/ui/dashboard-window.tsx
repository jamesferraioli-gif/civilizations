"use client";

import { useCallback, useEffect, useState } from "react";
import { DashboardLoader } from "../../world/dashboard-screen";
import { useAddressParam } from "./shell";

const PARAM = "panel";
const VALUE = "dashboard";

/**
 * Whether the dashboard window is open. It starts open when the address says
 * ?panel=dashboard (old /dashboard links land that way), and opening or closing
 * it updates the address without reloading, so the back button and shared links
 * keep working.
 */
export function useDashboardWindow(): [boolean, (open: boolean) => void] {
  const asked = useAddressParam(PARAM) === VALUE;
  const [chosen, setChosen] = useState<boolean | null>(null);

  const setOpen = useCallback((next: boolean) => {
    setChosen(next);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set(PARAM, VALUE);
    else url.searchParams.delete(PARAM);
    window.history.replaceState(window.history.state, "", url);
  }, []);

  return [chosen ?? asked, setOpen];
}

/** The button that opens and closes the dashboard window. */
export function DashboardButton({
  open,
  onToggle,
  className = "",
}: {
  open: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls="dashboard-window"
      onClick={onToggle}
      className={`rounded-md border border-stone-600 bg-stone-950/90 px-3 py-1.5 text-sm text-stone-100 hover:border-stone-400 ${className}`}
    >
      {open ? "Close dashboard" : "Dashboard"}
    </button>
  );
}

/**
 * The world's totals, in a window over the 3D view. On a phone it rises from the
 * bottom and covers most of the view; on a larger screen it sits on the right.
 * Escape closes it.
 */
export function DashboardWindow({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  return (
    <section
      id="dashboard-window"
      role="dialog"
      aria-modal="false"
      aria-labelledby="dashboard-window-title"
      className="absolute inset-x-2 bottom-14 top-24 z-30 flex flex-col overflow-hidden rounded-lg border border-stone-700 bg-stone-950/95 shadow-2xl backdrop-blur-sm sm:inset-x-auto sm:right-3 sm:top-14 sm:bottom-3 sm:w-[28rem]"
    >
      <header className="flex items-center justify-between border-b border-stone-800 px-4 py-2">
        <h2 id="dashboard-window-title" className="font-semibold">
          Dashboard
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="grid h-9 w-9 place-items-center rounded-md text-xl leading-none text-stone-300 hover:bg-stone-800"
        >
          ×
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
        <DashboardLoader />
      </div>
    </section>
  );
}
