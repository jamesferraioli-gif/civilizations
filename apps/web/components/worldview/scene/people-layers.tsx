"use client";

import { type ThreeEvent, useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  type Group,
  type InstancedMesh,
  type Mesh,
  Object3D,
  Sphere,
  Vector3,
} from "three";
import type { Burial, Figure, WorldScene } from "../../../lib/worldview";
import { type Placed, ringSpot, seeded } from "../layout";
import { figureStyle, settlementSize } from "../mapping";
import { type Activity, type Grounds, activityOf, pose } from "../motion";
import type { TierSettings } from "../quality";
import { useView } from "../store";
import { GROUND, LIFE_SCALE, useModel, useSprite } from "./assets";
import { BURIAL_SIZE, BURIAL_SPOT, projectSpot } from "./land-layers";
import { prefersReducedMotion } from "./shake";

/** How far from a region's centre anyone wanders: to the edge of its tile. */
const WANDER_REACH = 140;

const SETTLEMENT_RADIUS = { s: 12, m: 20, l: 30 } as const;
const FIGURE_VARIANTS = 6;
/** People stand from just outside the fire to a little beyond the last house. */
const STANDING_MARGIN = 6;

function standingRadius(placed: Placed, scene: WorldScene): number {
  const size = settlementSize(placed.region.population, placed.region.cap, scene.mapping) ?? "s";
  return SETTLEMENT_RADIUS[size] * LIFE_SCALE + STANDING_MARGIN;
}

/** Where a figure stands, from its seed alone: the same place on every visit, live or replayed. */
export function figureSpot(seed: number, outer: number): [number, number, number] {
  return ringSpot(seed, 4, outer);
}

// ---------------------------------------------------------------------------
// Crowds, from far away
// ---------------------------------------------------------------------------
function CrowdLights({ placed, scene, most }: { placed: Placed; scene: WorldScene; most: number }) {
  const sprite = useSprite("glow");
  const count = Math.min(placed.region.population, most);
  const geometry = useMemo(() => {
    const random = seeded(placed.region.id * 7919);
    const outer = standingRadius(placed, scene);
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      const angle = random() * Math.PI * 2;
      const radius = Math.sqrt(random()) * outer;
      positions.set([Math.sin(angle) * radius, 2 + random() * 3, Math.cos(angle) * radius], i * 3);
    }
    const made = new BufferGeometry();
    made.setAttribute("position", new BufferAttribute(positions, 3));
    return made;
  }, [count, placed, scene]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  if (count === 0) return null;
  return (
    <points position={[placed.x, GROUND, placed.z]} geometry={geometry} raycast={() => undefined}>
      <pointsMaterial
        map={sprite}
        size={6}
        sizeAttenuation
        transparent
        depthWrite={false}
        blending={AdditiveBlending}
        color="#ffe2b0"
        opacity={0.75}
      />
    </points>
  );
}

/**
 * From far away people are a crowd: a scatter of lights, more of them the more
 * people a region holds. No individual is drawn at this distance.
 */
export function CrowdLayer({
  placed,
  scene,
  settings,
}: {
  placed: readonly Placed[];
  scene: WorldScene;
  settings: TierSettings;
}) {
  return (
    <>
      {placed
        .filter((p) => p.region.discovered && p.region.population > 0)
        .map((p) => (
          <CrowdLights key={p.region.id} placed={p} scene={scene} most={settings.crowdLights} />
        ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Figures, up close
// ---------------------------------------------------------------------------
/** A little light and shade between people, so a crowd is not all one colour. */
const TONES = [1, 0.92, 0.97, 0.88, 0.95, 0.9].map((value) => new Color(value, value, value));
const HIGHLIGHT = new Color("#ffe27a");
const SELECTED = new Color("#7fe0ff");
const DIMMED = new Color("#4b4b4b");
const scratch = new Object3D();

interface Walker {
  figure: Figure;
  home: [number, number];
  homeTurn: number;
  activity: Activity;
}

/** Where a walker is right now, as an instance matrix. */
function place(walker: Walker, grounds: Grounds, time: number, still: boolean, size: number) {
  const p = pose(
    walker.activity,
    walker.figure.seed,
    walker.home,
    walker.homeTurn,
    grounds,
    time,
    still,
  );
  scratch.position.set(p.x, p.y * LIFE_SCALE, p.z);
  // Turn to face the way they go, then lean and rock in their own frame.
  scratch.rotation.set(p.lean, p.turn, p.rock, "YXZ");
  scratch.scale.set(size, size * p.squash, size);
  scratch.updateMatrix();
  return p;
}

function FigureGroup({
  style,
  variant,
  walkers,
  grounds,
  highlighted,
  selectedId,
  still,
}: {
  style: string;
  variant: number;
  walkers: Walker[];
  grounds: Grounds;
  highlighted: ReadonlySet<number> | null;
  selectedId: number | null;
  still: boolean;
}) {
  const model = useModel(`figure_${style}_${variant + 1}`);
  const source = useMemo(() => {
    let found: Mesh | null = null;
    model.traverse((child) => {
      if ((child as Mesh).isMesh) found = child as Mesh;
    });
    return found as Mesh | null;
  }, [model]);
  const mesh = useRef<InstancedMesh>(null);
  const sizes = useMemo(
    () =>
      walkers.map(
        ({ figure }) =>
          LIFE_SCALE * (highlighted?.has(figure.id) || figure.id === selectedId ? 1.6 : 1),
      ),
    [walkers, highlighted, selectedId],
  );

  // Colours change only when the filter or the selection does.
  useLayoutEffect(() => {
    const target = mesh.current;
    if (!target) return;
    walkers.forEach(({ figure }, index) => {
      const tone =
        figure.id === selectedId
          ? SELECTED
          : highlighted
            ? highlighted.has(figure.id)
              ? HIGHLIGHT
              : DIMMED
            : TONES[(figure.seed >> 3) % TONES.length]!;
      target.setColorAt(index, tone);
    });
    target.count = walkers.length;
    if (target.instanceColor) target.instanceColor.needsUpdate = true;
    // People wander, so a click tests against the whole tile rather than a
    // sphere that would have to be worked out again every frame.
    target.boundingSphere = new Sphere(new Vector3(0, 0, 0), WANDER_REACH);
  }, [walkers, highlighted, selectedId]);

  // Positions every frame: a few thousand small sums, no new objects.
  const settled = useRef(false);
  useLayoutEffect(() => {
    settled.current = false;
  }, [walkers, sizes, still, grounds]);
  useFrame((state) => {
    const target = mesh.current;
    if (!target || (still && settled.current)) return;
    const time = state.clock.elapsedTime;
    walkers.forEach((walker, index) => {
      place(walker, grounds, time, still, sizes[index]!);
      target.setMatrixAt(index, scratch.matrix);
    });
    target.instanceMatrix.needsUpdate = true;
    settled.current = true;
  });

  if (!source || walkers.length === 0) return null;
  return (
    <instancedMesh
      ref={mesh}
      // A new mesh when the number changes: an instanced mesh cannot grow.
      key={walkers.length}
      args={[source.geometry, undefined, walkers.length]}
      frustumCulled={false}
      castShadow
      onClick={(event: ThreeEvent<MouseEvent>) => {
        if (event.delta >= 6 || event.instanceId === undefined) return;
        const walker = walkers[event.instanceId];
        if (!walker) return;
        event.stopPropagation();
        useView.getState().select({ kind: "lineage", id: walker.figure.id });
      }}
    >
      <meshStandardMaterial vertexColors roughness={1} />
    </instancedMesh>
  );
}

/** A tall marker over each figure a filter picks out, following them as they go. */
function Beacons({
  walkers,
  grounds,
  still,
}: {
  walkers: Walker[];
  grounds: Grounds;
  still: boolean;
}) {
  const group = useRef<Group>(null);
  useFrame((state) => {
    const children = group.current?.children ?? [];
    walkers.forEach((walker, index) => {
      const p = pose(
        walker.activity,
        walker.figure.seed,
        walker.home,
        walker.homeTurn,
        grounds,
        state.clock.elapsedTime,
        still,
      );
      children[index]?.position.set(p.x, 16, p.z);
    });
  });
  return (
    <group ref={group}>
      {walkers.map((walker) => (
        <mesh key={walker.figure.id} raycast={() => undefined}>
          <cylinderGeometry args={[0.25, 0.25, 26, 5]} />
          <meshBasicMaterial color="#ffcf3f" transparent opacity={0.7} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Each living lineage in a region as its own figure. One figure per lineage,
 * drawn as six instanced meshes however many people there are, and picked only
 * on a click.
 */
export function FigureLayer({
  placed,
  scene,
  figures,
  settings,
}: {
  placed: Placed;
  scene: WorldScene;
  figures: readonly Figure[];
  settings: TierSettings;
}) {
  const filter = useView((state) => state.filter);
  const selection = useView((state) => state.selection);
  const outer = standingRadius(placed, scene);
  const [still] = useState(prefersReducedMotion);
  const projectSlot = scene.projects
    .filter((project) => project.region_id === placed.region.id)
    .sort((a, b) => a.id - b.id).length;
  const grounds = useMemo<Grounds>(
    () => ({ homeRadius: outer, buildSite: projectSlot > 0 ? projectSpot(0) : null }),
    [outer, projectSlot],
  );
  const showActions = scene.mapping.showLastActions;
  const walkers = useMemo(
    () =>
      figures.slice(0, settings.figures).map((figure): Walker => {
        const [x, z, turn] = figureSpot(figure.seed, outer);
        return {
          figure,
          home: [x, z],
          homeTurn: turn,
          activity: showActions ? activityOf(figure.last_action) : "idle",
        };
      }),
    [figures, settings.figures, outer, showActions],
  );
  const groups = useMemo(
    () =>
      Array.from({ length: FIGURE_VARIANTS }, (_, variant) =>
        walkers.filter(({ figure }) => figure.seed % FIGURE_VARIANTS === variant),
      ),
    [walkers],
  );
  const highlighted = useMemo(() => (filter ? new Set(filter.lineageIds) : null), [filter]);
  const selectedId = selection?.kind === "lineage" ? selection.id : null;
  const style = figureStyle(scene.world.era, scene.mapping);
  return (
    <group position={[placed.x, GROUND, placed.z]}>
      {groups.map((group, variant) => (
        <FigureGroup
          key={`${style}-${variant}`}
          style={style}
          variant={variant}
          walkers={group}
          grounds={grounds}
          highlighted={highlighted}
          selectedId={selectedId}
          still={still}
        />
      ))}
      {highlighted && (
        <Beacons
          walkers={walkers.filter(({ figure }) => highlighted.has(figure.id))}
          grounds={grounds}
          still={still}
        />
      )}
    </group>
  );
}

// ---------------------------------------------------------------------------
// The burial ground's markers
// ---------------------------------------------------------------------------
const MARKERS_PER_ROW = 8;
export const MARKER_LIMIT = 40;

/**
 * A stone for each of a region's dead, newest nearest the gate. Clicking one
 * opens that lineage's card, with its past lives and its place in the queue.
 */
export function BurialMarkers({ placed, burial }: { placed: Placed; burial: Burial }) {
  const [w, d] = BURIAL_SIZE;
  return (
    <group position={[placed.x + BURIAL_SPOT[0], GROUND, placed.z + BURIAL_SPOT[1]]}>
      {burial.dead.slice(0, MARKER_LIMIT).map((entry, index) => {
        const column = index % MARKERS_PER_ROW;
        const row = Math.floor(index / MARKERS_PER_ROW);
        return (
          <mesh
            key={entry.lineage_id}
            position={[
              -w / 2 + 1.8 + column * ((w - 3.6) / (MARKERS_PER_ROW - 1)),
              0.7,
              d / 2 - 2 - row * 2.4,
            ]}
            onClick={(event) => {
              if (event.delta >= 6) return;
              event.stopPropagation();
              useView.getState().select({ kind: "lineage", id: entry.lineage_id });
            }}
          >
            <boxGeometry args={[0.9, 1.4, 0.3]} />
            <meshStandardMaterial color={entry.queued ? "#d8d2c4" : "#9a958b"} />
          </mesh>
        );
      })}
    </group>
  );
}
