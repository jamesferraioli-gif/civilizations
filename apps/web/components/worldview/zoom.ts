/** The four levels of zoom, from farthest to closest. */
export const ZOOM_LEVELS = ["world", "region", "settlement", "person"] as const;
export type ZoomLevel = (typeof ZOOM_LEVELS)[number];

/**
 * Every distance the world view is tuned by, in metres from the camera to the
 * point it looks at. Kept together so they can be tuned in one place.
 */
export const ZOOM = {
  /** Beyond each distance the level before it gives way to the one named. */
  regionWithin: 520,
  settlementWithin: 170,
  personWithin: 55,
  /** A level only changes once the camera is this share past its boundary. */
  hysteresis: 0.12,
  closest: 9,
  farthest: 1500,
  /** Where the camera starts. */
  start: 250,
} as const;

const BOUNDARIES = [ZOOM.regionWithin, ZOOM.settlementWithin, ZOOM.personWithin];

/** The level for a distance, with nothing remembered. */
export function levelAt(distance: number): ZoomLevel {
  const closerThan = BOUNDARIES.filter((boundary) => distance < boundary).length;
  return ZOOM_LEVELS[closerThan]!;
}

/**
 * The level for a distance, given the level before. Close to a boundary the
 * level stays as it was, so hovering at a threshold never flickers.
 */
export function zoomLevel(distance: number, previous: ZoomLevel | null): ZoomLevel {
  const plain = levelAt(distance);
  if (previous === null || plain === previous) return plain;
  const from = ZOOM_LEVELS.indexOf(previous);
  const to = ZOOM_LEVELS.indexOf(plain);
  // The boundary being crossed on the way out of the previous level.
  const boundary = BOUNDARIES[to > from ? from : from - 1]!;
  const crossed =
    to > from
      ? distance < boundary * (1 - ZOOM.hysteresis)
      : distance > boundary * (1 + ZOOM.hysteresis);
  if (!crossed) return previous;
  // Far enough past one boundary: settle wherever the distance really is.
  return plain;
}

export const ZOOM_TEXT: Record<ZoomLevel, string> = {
  world: "World",
  region: "Region",
  settlement: "Settlement",
  person: "Person",
};
