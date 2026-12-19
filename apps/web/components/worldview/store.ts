import { create } from "zustand";
import type { RankingKind } from "../../lib/worldview";
import type { Tier } from "./quality";
import type { ZoomLevel } from "./zoom";

export type Selection =
  | { kind: "region"; id: number }
  | { kind: "lineage"; id: number }
  | { kind: "monument"; id: number }
  | { kind: "project"; id: number }
  | { kind: "burial"; id: number };

export interface FlyTo {
  x: number;
  z: number;
  distance: number;
  /** Changes on every request, so asking for the same place twice still moves. */
  nonce: number;
}

interface ViewState {
  /** What is open in the side panel. */
  selection: Selection | null;
  select: (selection: Selection | null) => void;

  zoom: ZoomLevel;
  /** The discovered region the camera is looking at. */
  focusedRegionId: number | null;
  setCamera: (zoom: ZoomLevel, focusedRegionId: number | null) => void;

  flyTo: FlyTo | null;
  fly: (x: number, z: number, distance: number) => void;

  /**
   * The lineage the viewer asked to be taken to: their own. It stays marked in
   * the world, so they can find it again after looking elsewhere.
   */
  markedLineageId: number | null;
  /**
   * Set while the camera is on its way to the marked lineage. It is already
   * flying to the region; the layer that draws that lineage's figure flies the
   * rest of the way, to where the figure is at that moment, then clears this.
   */
  locating: boolean;
  requestLocate: (lineageId: number) => void;
  clearLocate: () => void;

  /** A ranking chosen as a filter, and the lineages it picks out. */
  filter: { kind: RankingKind; lineageIds: number[] } | null;
  setFilter: (filter: ViewState["filter"]) => void;

  tier: Tier;
  setTier: (tier: Tier) => void;
}

/** What the viewer is looking at and has picked. Nothing here comes from the server. */
export const useView = create<ViewState>((set) => ({
  selection: null,
  select: (selection) => set({ selection }),
  zoom: "region",
  focusedRegionId: null,
  setCamera: (zoom, focusedRegionId) => set({ zoom, focusedRegionId }),
  flyTo: null,
  fly: (x, z, distance) => set({ flyTo: { x, z, distance, nonce: Math.random() } }),
  markedLineageId: null,
  locating: false,
  requestLocate: (lineageId) => set({ markedLineageId: lineageId, locating: true }),
  clearLocate: () => set({ locating: false }),
  filter: null,
  setFilter: (filter) => set({ filter }),
  tier: "medium",
  setTier: (tier) => set({ tier }),
}));

export const REPLAY_SPEEDS = [1, 2, 5] as const;

interface ReplayState {
  /** Live follows the world as it happens. Replay shows one past year. */
  mode: "live" | "replay";
  /** The year shown in replay. Null when live. */
  year: number | null;
  playing: boolean;
  /** Years a second while playing. */
  speed: (typeof REPLAY_SPEEDS)[number];
  showYear: (year: number) => void;
  returnToLive: () => void;
  setPlaying: (playing: boolean) => void;
  setSpeed: (speed: ReplayState["speed"]) => void;
}

/**
 * Which year the scene shows. Every part of the scene reads the world through
 * `useScene`, which reads this: nothing in the scene knows live from replay.
 */
export const useReplay = create<ReplayState>((set) => ({
  mode: "live",
  year: null,
  playing: false,
  speed: 1,
  showYear: (year) => set({ mode: "replay", year }),
  returnToLive: () => set({ mode: "live", year: null, playing: false }),
  setPlaying: (playing) => set({ playing }),
  setSpeed: (speed) => set({ speed }),
}));
