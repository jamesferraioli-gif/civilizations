import type { Figure } from "../../lib/worldview";
import { ZOOM } from "./zoom";

/**
 * Finding one lineage's figure in the world: the "Find me" button.
 *
 * It happens in two steps, because the people of a region are only loaded once
 * the camera is close to it. First the camera flies to the region, close enough
 * for its people to load. Then, when they have, it flies on to where that one
 * figure is at that moment (people walk about), and a marker stays over it.
 */

/** How far the camera stops from a region on the way: close enough that its people load. */
export const REGION_APPROACH = ZOOM.personWithin * 1.6;
/** How far the camera stops from the figure itself: the closest level of zoom, with room to see around them. */
export const FIGURE_DISTANCE = ZOOM.personWithin * 0.5;

/**
 * The figures to draw: the first `limit`, and always the pinned ones.
 *
 * A device on low detail draws only some of a crowded region's people. Whoever
 * the viewer has picked or asked to be taken to must be among them, or the
 * camera would arrive at an empty spot.
 */
export function withPinned(
  figures: readonly Figure[],
  limit: number,
  pinnedIds: readonly (number | null)[],
): Figure[] {
  const size = Math.max(limit, 0);
  const wanted = new Set(pinnedIds.filter((id): id is number => id !== null));
  const pinned = figures.filter((figure) => wanted.has(figure.id)).slice(0, size);
  if (pinned.length === 0) return figures.slice(0, size);
  // The pinned take the place of the last ones, so the number drawn stays within the device's limit.
  const rest = figures.filter((figure) => !wanted.has(figure.id)).slice(0, size - pinned.length);
  return [...rest, ...pinned];
}

/** Where a figure is in the world, given its region's place and its own spot within it. */
export function worldSpot(
  region: { x: number; z: number },
  home: readonly [number, number],
): { x: number; z: number } {
  return { x: region.x + home[0], z: region.z + home[1] };
}
