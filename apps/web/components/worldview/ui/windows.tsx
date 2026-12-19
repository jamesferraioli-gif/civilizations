"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import type { YearReview } from "../../../lib/world";
import { AdminScreen } from "../../admin/admin-screen";
import { ChronicleScreen, HallScreen } from "../../chronicle/chronicle-screen";
import { ProfileScreen } from "../../lineage/profile-screen";
import { ProjectsScreen } from "../../projects/projects-screen";
import { RegionsScreen } from "../../regions/regions-screen";
import { SkillsScreen } from "../../skills/skills-screen";
import { TurnScreen } from "../../turn/turn-screen";
import { DashboardLoader } from "../../world/dashboard-screen";
import { QueueScreen } from "../../world/queue-screen";
import { ReviewView } from "../../world/review-view";
import { useAddressParam } from "./shell";

/**
 * Every screen of the game opens as a window over the world: there are no
 * separate pages to switch between. The address carries which one is open
 * (?panel=turn, review, queue or dashboard), so links, the back button and old
 * addresses such as /home all land on the right window.
 */
export const PANELS = [
  "turn",
  "queue",
  "skills",
  "review",
  "dashboard",
  "projects",
  "regions",
  "chronicle",
  "hall",
  "profile",
  "admin",
] as const;
export type PanelId = (typeof PANELS)[number];

export const PANEL_TITLES: Record<PanelId, string> = {
  turn: "Your turn",
  queue: "Waiting to be born",
  skills: "Skills",
  review: "Last year",
  dashboard: "Dashboard",
  projects: "Shared projects",
  regions: "Regions",
  chronicle: "Chronicle",
  hall: "Hall of worlds",
  profile: "Your lineage",
  admin: "Admin",
};

/** What each button says. Short, so five fit across a phone. */
const BUTTON_LABELS: Record<PanelId, string> = {
  turn: "Your turn",
  queue: "Waiting",
  skills: "Skills",
  review: "Last year",
  dashboard: "Dashboard",
  projects: "Projects",
  regions: "Regions",
  chronicle: "Chronicle",
  hall: "Hall",
  profile: "You",
  admin: "Admin",
};

const isPanel = (value: string | null): value is PanelId =>
  (PANELS as readonly string[]).includes(value ?? "");

export interface PanelState {
  panel: PanelId | null;
  /** For the review: which year. Null for the latest. */
  year: number | null;
}

/** Which window is open, and a way to open or close one. */
export function usePanels(): [PanelState, (next: PanelState) => void] {
  const fromAddress = useAddressParam("panel");
  const yearParam = useAddressParam("year");
  const [chosen, setChosen] = useState<PanelState | null>(null);

  const open = useCallback((next: PanelState) => {
    setChosen(next);
    const url = new URL(window.location.href);
    if (next.panel) url.searchParams.set("panel", next.panel);
    else url.searchParams.delete("panel");
    if (next.panel === "review" && next.year) url.searchParams.set("year", String(next.year));
    else url.searchParams.delete("year");
    window.history.replaceState(window.history.state, "", url);
  }, []);

  const year = yearParam && /^[1-9][0-9]{0,8}$/.test(yearParam) ? Number(yearParam) : null;
  return [chosen ?? { panel: isPanel(fromAddress) ? fromAddress : null, year }, open];
}

/**
 * Turns the game's own page addresses into windows: a screen that would send
 * the player to /queue opens the queue window instead. Anything else, such as
 * signing in, is a real page.
 */
export function panelNavigator(open: (next: PanelState) => void) {
  return (path: string) => {
    const url = new URL(path, window.location.origin);
    const year = Number(url.searchParams.get("year")) || null;
    switch (url.pathname) {
      case "/home":
        return open({ panel: "turn", year: null });
      case "/queue":
        return open({ panel: "queue", year: null });
      case "/review":
        return open({ panel: "review", year });
      case "/dashboard":
        return open({ panel: "dashboard", year: null });
      case "/projects":
        return open({ panel: "projects", year: null });
      case "/regions":
        return open({ panel: "regions", year: null });
      case "/chronicle":
        return open({ panel: "chronicle", year: null });
      case "/hall":
        return open({ panel: "hall", year: null });
      case "/skills":
        return open({ panel: "skills", year: null });
      case "/me":
        return open({ panel: "profile", year: null });
      default:
        window.location.assign(path);
    }
  };
}

/** Who is looking, for which buttons to show. */
export interface Viewer {
  signedIn: boolean;
  /** Whether they have a living character, or are waiting to be born. */
  living: boolean;
  /** The owner. Only they are offered the admin window, and only they can load it. */
  admin?: boolean;
}

/** The buttons that open the windows. */
export function PanelButtons({
  viewer,
  live,
  state,
  open,
  className = "",
}: {
  viewer: Viewer;
  /** False for an ended world, which has no turn and no live totals. */
  live: boolean;
  state: PanelState;
  open: (next: PanelState) => void;
  className?: string;
}) {
  const buttons: PanelId[] = [];
  if (live && viewer.signedIn) buttons.push(viewer.living ? "turn" : "queue");
  if (live && viewer.signedIn && viewer.living) buttons.push("skills");
  if (viewer.signedIn) buttons.push("review");
  if (live) buttons.push("dashboard", "projects", "regions", "chronicle");
  if (viewer.signedIn) buttons.push("profile");
  if (viewer.signedIn && viewer.admin) buttons.push("admin");
  return (
    <div className={`flex items-center gap-1 sm:flex-wrap sm:gap-2 ${className}`}>
      {buttons.map((id) => {
        const active = state.panel === id;
        return (
          <button
            key={id}
            type="button"
            aria-expanded={active}
            aria-controls="panel-window"
            onClick={() => open({ panel: active ? null : id, year: null })}
            className={`whitespace-nowrap rounded-md border px-2 py-1.5 text-xs sm:px-3 sm:text-sm ${
              active
                ? "border-amber-300 bg-amber-200 text-stone-900"
                : "border-stone-600 bg-stone-950/90 text-stone-100 hover:border-stone-400"
            }`}
          >
            {BUTTON_LABELS[id]}
          </button>
        );
      })}
      {!viewer.signedIn && (
        <Link
          href="/sign-in"
          className="whitespace-nowrap rounded-md bg-amber-200 px-3 py-1.5 text-sm font-medium text-stone-900"
        >
          Play
        </Link>
      )}
    </div>
  );
}

/** The private year in review, fetched in the browser for the window. */
function ReviewLoader({
  year,
  navigate,
}: {
  year: number | null;
  navigate: (path: string) => void;
}) {
  const query = useQuery({
    queryKey: ["review", year],
    queryFn: async () => {
      const response = await fetch(`/api/me/review${year ? `?year=${year}` : ""}`, {
        cache: "no-store",
      });
      if (response.ok)
        return { status: "ok" as const, review: (await response.json()) as YearReview };
      if (response.status === 401) return { status: "signed_out" as const };
      if (response.status === 404) {
        const body = (await response.json().catch(() => null)) as {
          last_year?: number | null;
        } | null;
        return { status: "none" as const, lastYear: body?.last_year ?? null };
      }
      throw new Error("Could not load.");
    },
  });

  if (query.data?.status === "ok")
    return <ReviewView review={query.data.review} navigate={navigate} />;
  if (query.data?.status === "signed_out") {
    return (
      <p className="text-stone-300">
        <Link href="/sign-in" className="underline">
          Sign in
        </Link>{" "}
        to see your year.
      </p>
    );
  }
  if (query.data?.status === "none") {
    return (
      <div className="space-y-2">
        <p className="text-stone-300">
          {query.data.lastYear === null
            ? "No year has been resolved yet. Come back after the first deadline."
            : "That year has not been resolved."}
        </p>
        {query.data.lastYear !== null && (
          <button type="button" onClick={() => navigate("/review")} className="text-sm underline">
            See year {query.data.lastYear}
          </button>
        )}
      </div>
    );
  }
  if (query.isError) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-stone-300">Last year could not be loaded.</p>
        <button type="button" onClick={() => void query.refetch()} className="text-sm underline">
          Try again
        </button>
      </div>
    );
  }
  return <p className="text-stone-400">Loading…</p>;
}

/** What goes inside each window. */
export function PanelContent({
  state,
  navigate,
}: {
  state: PanelState;
  navigate: (path: string) => void;
}): ReactNode {
  switch (state.panel) {
    case "turn":
      return <TurnScreen navigate={navigate} />;
    case "queue":
      return <QueueScreen navigate={navigate} />;
    case "review":
      return <ReviewLoader year={state.year} navigate={navigate} />;
    case "dashboard":
      return <DashboardLoader />;
    case "projects":
      return <ProjectsScreen />;
    case "regions":
      return <RegionsScreen />;
    case "chronicle":
      return <ChronicleScreen />;
    case "hall":
      return <HallScreen />;
    case "skills":
      return <SkillsScreen navigate={navigate} />;
    case "profile":
      return <ProfileScreen />;
    case "admin":
      return <AdminScreen />;
    default:
      return null;
  }
}

/**
 * A window over the 3D view. On a phone it rises from the bottom and covers
 * most of the view; on a laptop the dashboard sits narrow on the right and the
 * bigger screens take more room. Escape or × closes it.
 */
export function PanelWindow({
  state,
  navigate,
  onClose,
}: {
  state: PanelState;
  navigate: (path: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  if (!state.panel) return null;
  const narrow = state.panel === "dashboard";
  return (
    <section
      id="panel-window"
      role="dialog"
      aria-modal="false"
      aria-labelledby="panel-window-title"
      className={`fixed inset-x-0 bottom-[3.25rem] top-2 z-30 flex flex-col overflow-hidden rounded-lg border border-stone-700 bg-stone-950/[0.97] shadow-2xl backdrop-blur-sm sm:absolute sm:inset-x-2 sm:bottom-3 sm:top-14 lg:inset-x-auto lg:right-3 ${
        narrow ? "lg:w-[28rem]" : "lg:w-[min(56rem,68%)]"
      }`}
    >
      <header className="flex items-center justify-between border-b border-stone-800 px-4 py-2">
        <h2 id="panel-window-title" className="font-semibold">
          {PANEL_TITLES[state.panel]}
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
        <PanelContent state={state} navigate={navigate} />
      </div>
    </section>
  );
}
