import type { SceneRegion } from "../../lib/worldview";

/** A terrain tile is this many metres across. Tiles sit edge to edge. */
export const TILE = 200;

export interface Placed {
  region: SceneRegion;
  x: number;
  z: number;
}

/**
 * The nth cell of a square spiral that starts at the middle: (0,0), then the
 * ring of eight around it, then the next ring. The homeland is the middle and
 * the eight regions of Earth fill the first ring.
 */
export function spiralCell(n: number): [number, number] {
  if (n === 0) return [0, 0];
  const ring = Math.ceil((Math.sqrt(n + 1) - 1) / 2);
  const side = ring * 2;
  const first = (side - 1) ** 2;
  const step = n - first;
  const edge = Math.floor(step / side);
  const along = step % side;
  if (edge === 0) return [ring, -ring + 1 + along];
  if (edge === 1) return [ring - 1 - along, ring];
  if (edge === 2) return [-ring, ring - 1 - along];
  return [-ring + 1 + along, -ring];
}

/**
 * Where every region stands. A region's place comes only from how many regions
 * of its kind have a lower id, and ids only ever grow, so a newly discovered
 * region never moves one that is already on the map. The same data always
 * gives the same map, which is what lets a past year be replayed exactly.
 *
 * Land fills the spiral. Colonies and ships stand in their own row, well away
 * from the land.
 */
export function layoutRegions(regions: readonly SceneRegion[]): Placed[] {
  const ordered = [...regions].sort((a, b) => a.id - b.id);
  let land = 0;
  let offWorld = 0;
  return ordered.map((region) => {
    if (region.kind === "colony" || region.kind === "ship") {
      const placed = { region, x: (offWorld - 1) * TILE * 1.5, z: -TILE * 4 };
      offWorld += 1;
      return placed;
    }
    const [cx, cz] = spiralCell(land);
    land += 1;
    return { region, x: cx * TILE, z: cz * TILE };
  });
}

export interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** The box the camera may look at: the discovered tiles, and a little beyond. */
export function discoveredBounds(placed: readonly Placed[], margin = TILE * 0.5): Bounds {
  const seen = placed.filter((p) => p.region.discovered);
  const of = seen.length > 0 ? seen : placed;
  if (of.length === 0) return { minX: -margin, maxX: margin, minZ: -margin, maxZ: margin };
  return {
    minX: Math.min(...of.map((p) => p.x)) - margin,
    maxX: Math.max(...of.map((p) => p.x)) + margin,
    minZ: Math.min(...of.map((p) => p.z)) - margin,
    maxZ: Math.max(...of.map((p) => p.z)) + margin,
  };
}

/** The discovered region whose tile is nearest a point on the ground. */
export function nearestRegion(placed: readonly Placed[], x: number, z: number): Placed | null {
  let best: Placed | null = null;
  let bestDistance = Infinity;
  for (const p of placed) {
    if (!p.region.discovered) continue;
    const distance = Math.hypot(p.x - x, p.z - z);
    if (distance < bestDistance) {
      best = p;
      bestDistance = distance;
    }
  }
  return best;
}

/** A fixed random source from a whole-number seed. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Where something stands on a ring around a tile's centre, fixed by its seed. */
export function ringSpot(seed: number, inner: number, outer: number): [number, number, number] {
  const random = seeded(seed);
  const angle = random() * Math.PI * 2;
  const radius = Math.sqrt(inner ** 2 + random() * (outer ** 2 - inner ** 2));
  return [Math.sin(angle) * radius, Math.cos(angle) * radius, random() * Math.PI * 2];
}
