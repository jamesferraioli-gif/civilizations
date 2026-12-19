"use client";

import { type ThreeEvent, useFrame } from "@react-three/fiber";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Euler,
  type Group,
  type InstancedMesh,
  Matrix4,
  type Mesh,
  MeshStandardMaterial,
  type Object3D,
  Quaternion,
  Sphere,
  Vector3,
} from "three";
import type { Burial, Figure, WorldScene } from "../../../lib/worldview";
import { type Placed, ringSpot, seeded } from "../layout";
import { type Joint, TOOLS, TOOL_GRIP, type ToolId, limbs } from "../limbs";
import { FIGURE_DISTANCE, withPinned, worldSpot } from "../locate";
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

interface Walker {
  figure: Figure;
  home: [number, number];
  homeTurn: number;
  activity: Activity;
}

const PARTS = ["body", "arm_l", "arm_r", "leg_l", "leg_r"] as const;
type Part = (typeof PARTS)[number];
/** Hip height in figure units: sitting drops the body by about this. */
const SEAT_DROP = 0.38;
/** Where the hand is, down the arm from the shoulder. */
const HAND = -0.38;
/** Tools that stay level in the hand however the arm swings: a basket hangs, a staff stands. */
const LEVEL: ReadonlySet<ToolId> = new Set<ToolId>(["basket", "scroll", "bowl", "staff"]);
const HIDDEN = new Matrix4().makeScale(0, 0, 0);

interface PartSet {
  geometry: Record<Part, BufferGeometry>;
  pivot: Record<Part, Vector3>;
}

function firstMesh(node: Object3D | undefined): Mesh | null {
  let found: Mesh | null = null;
  node?.traverse((child) => {
    if (!found && (child as Mesh).isMesh) found = child as Mesh;
  });
  return found;
}

const NO_LIMB = new BufferGeometry();

/**
 * The five parts of one figure model, and the joints they turn about. A model
 * in one piece (an older kit) is drawn whole as the body, with no limbs, so
 * people never vanish because of the art.
 */
function partsOf(model: Object3D): PartSet | null {
  const geometry = {} as Record<Part, BufferGeometry>;
  const pivot = {} as Record<Part, Vector3>;
  for (const part of PARTS) {
    const node = model.getObjectByName(part);
    const mesh = firstMesh(node);
    if (!node || !mesh) {
      const whole = firstMesh(model);
      if (!whole) return null;
      for (const each of PARTS) {
        geometry[each] = each === "body" ? whole.geometry : NO_LIMB;
        pivot[each] = new Vector3();
      }
      return { geometry, pivot };
    }
    geometry[part] = mesh.geometry;
    pivot[part] = node.position.clone();
  }
  return { geometry, pivot };
}

/** Scratch space for the frame loop: nothing is made per figure per frame. */
const root = new Matrix4();
const leftArm = new Matrix4();
const rightArm = new Matrix4();
const limbMatrix = new Matrix4();
const toolMatrix = new Matrix4();
const turn = new Matrix4();
const shift = new Matrix4();
const rotation = new Quaternion();
const euler = new Euler();
const at = new Vector3();
const scale = new Vector3();

function jointMatrix(target: Matrix4, base: Matrix4, pivot: Vector3, joint: Joint) {
  shift.makeTranslation(pivot.x, pivot.y, pivot.z);
  turn.makeRotationFromEuler(euler.set(joint.swing, 0, joint.spread, "XYZ"));
  return target.multiplyMatrices(base, shift).multiply(turn);
}

/**
 * Everyone in one region, close up: each figure in five jointed parts, and the
 * tools of their job in their hands or on their backs. Drawn as one instanced
 * mesh per part per look, and one per tool, however many people there are.
 */
function FigureCrowd({
  style,
  walkers,
  grounds,
  highlighted,
  selectedId,
  still,
}: {
  style: string;
  walkers: Walker[];
  grounds: Grounds;
  highlighted: ReadonlySet<number> | null;
  selectedId: number | null;
  still: boolean;
}) {
  // Six looks: a fixed number of hooks, always in the same order.
  const look1 = useModel(`figure_${style}_1`);
  const look2 = useModel(`figure_${style}_2`);
  const look3 = useModel(`figure_${style}_3`);
  const look4 = useModel(`figure_${style}_4`);
  const look5 = useModel(`figure_${style}_5`);
  const look6 = useModel(`figure_${style}_6`);
  const toolModel = useModel("tools");
  const sets = useMemo(
    () => [look1, look2, look3, look4, look5, look6].map(partsOf),
    [look1, look2, look3, look4, look5, look6],
  );
  const toolGeometry = useMemo(
    () => TOOLS.map((tool) => firstMesh(toolModel.getObjectByName(tool))?.geometry ?? null),
    [toolModel],
  );
  const material = useMemo(
    () => new MeshStandardMaterial({ vertexColors: true, roughness: 1 }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);

  // Which look each walker has, and its place among those with that look.
  const groups = useMemo(
    () =>
      Array.from({ length: FIGURE_VARIANTS }, (_, variant) =>
        walkers.filter(({ figure }) => figure.seed % FIGURE_VARIANTS === variant),
      ),
    [walkers],
  );
  const parts = useRef<(InstancedMesh | null)[][]>([]);
  const tools = useRef<(InstancedMesh | null)[]>([]);
  const sizes = useMemo(
    () =>
      new Map(
        walkers.map(({ figure }) => [
          figure.id,
          LIFE_SCALE * (highlighted?.has(figure.id) || figure.id === selectedId ? 1.6 : 1),
        ]),
      ),
    [walkers, highlighted, selectedId],
  );
  const toneOf = useCallback(
    (figure: Figure) =>
      figure.id === selectedId
        ? SELECTED
        : highlighted
          ? highlighted.has(figure.id)
            ? HIGHLIGHT
            : DIMMED
          : TONES[(figure.seed >> 3) % TONES.length]!,
    [highlighted, selectedId],
  );

  // Colours change only when the filter or the selection does.
  useLayoutEffect(() => {
    groups.forEach((group, variant) => {
      for (const target of parts.current[variant] ?? []) {
        if (!target) continue;
        group.forEach(({ figure }, index) => target.setColorAt(index, toneOf(figure)));
        if (target.instanceColor) target.instanceColor.needsUpdate = true;
        // People wander, so a click tests against the whole tile.
        target.boundingSphere = new Sphere(new Vector3(0, 0, 0), WANDER_REACH);
      }
    });
  }, [groups, toneOf, sets]);

  const settled = useRef(false);
  useLayoutEffect(() => {
    settled.current = false;
  }, [walkers, sizes, still, grounds]);

  // Every frame: a pose and five joints per person, and their tools. Plain sums
  // into scratch matrices; nothing new is made.
  useFrame((state) => {
    if (still && settled.current) return;
    const time = state.clock.elapsedTime;
    const used = TOOLS.map(() => 0);
    groups.forEach((group, variant) => {
      const set = sets[variant];
      const meshes = parts.current[variant];
      if (!set || !meshes) return;
      group.forEach((walker, index) => {
        const size = sizes.get(walker.figure.id) ?? LIFE_SCALE;
        const p = pose(
          walker.activity,
          walker.figure.seed,
          walker.home,
          walker.homeTurn,
          grounds,
          time,
          still,
        );
        const l = limbs(walker.activity, p, walker.figure.seed);
        at.set(p.x, (l.seated ? -SEAT_DROP : p.y) * size, p.z);
        rotation.setFromEuler(euler.set(p.lean, p.turn, p.rock, "YXZ"));
        scale.set(size, size * p.squash, size);
        root.compose(at, rotation, scale);

        meshes[0]?.setMatrixAt(index, root);
        meshes[1]?.setMatrixAt(index, jointMatrix(leftArm, root, set.pivot.arm_l, l.armL));
        meshes[2]?.setMatrixAt(index, jointMatrix(rightArm, root, set.pivot.arm_r, l.armR));
        meshes[3]?.setMatrixAt(index, jointMatrix(limbMatrix, root, set.pivot.leg_l, l.legL));
        meshes[4]?.setMatrixAt(index, jointMatrix(limbMatrix, root, set.pivot.leg_r, l.legR));

        for (const tool of l.tools) {
          const slot = TOOLS.indexOf(tool);
          const target = tools.current[slot];
          if (!target) continue;
          const grip = TOOL_GRIP[tool];
          if (grip === "body") {
            toolMatrix.copy(root);
          } else {
            const joint = grip === "right" ? l.armR : l.armL;
            shift.makeTranslation(0, HAND, 0);
            toolMatrix.multiplyMatrices(grip === "right" ? rightArm : leftArm, shift);
            // A level tool undoes the arm's turn, so it hangs or stands upright.
            turn.makeRotationFromEuler(
              LEVEL.has(tool)
                ? euler.set(-joint.swing, 0, -joint.spread, "ZYX")
                : euler.set(l.toolTilt, 0, 0, "XYZ"),
            );
            toolMatrix.multiply(turn);
          }
          const n = used[slot]!;
          target.setMatrixAt(n, toolMatrix);
          if (highlighted) target.setColorAt(n, toneOf(walker.figure));
          used[slot] = n + 1;
        }
      });
      for (const target of meshes) if (target) target.instanceMatrix.needsUpdate = true;
    });
    tools.current.forEach((target, slot) => {
      if (!target) return;
      const count = used[slot]!;
      for (let n = count; n < target.count; n += 1) target.setMatrixAt(n, HIDDEN);
      target.count = count;
      target.instanceMatrix.needsUpdate = true;
      if (target.instanceColor) target.instanceColor.needsUpdate = true;
    });
    settled.current = true;
  });

  if (walkers.length === 0) return null;
  return (
    <>
      {groups.map((group, variant) => {
        const set = sets[variant];
        if (!set || group.length === 0) return null;
        return PARTS.map((part, partIndex) => (
          <instancedMesh
            key={`${variant}-${part}-${group.length}`}
            ref={(target) => {
              (parts.current[variant] ??= [])[partIndex] = target;
            }}
            args={[set.geometry[part], material, group.length]}
            frustumCulled={false}
            castShadow
            onClick={(event: ThreeEvent<MouseEvent>) => {
              if (event.delta >= 6 || event.instanceId === undefined) return;
              const walker = group[event.instanceId];
              if (!walker) return;
              event.stopPropagation();
              useView.getState().select({ kind: "lineage", id: walker.figure.id });
            }}
          />
        ));
      })}
      {TOOLS.map((tool, slot) => {
        const geometry = toolGeometry[slot];
        if (!geometry) return null;
        return (
          <instancedMesh
            key={`${tool}-${walkers.length}`}
            ref={(target) => {
              tools.current[slot] = target;
            }}
            args={[geometry, material, walkers.length]}
            frustumCulled={false}
            castShadow
            raycast={() => undefined}
          />
        );
      })}
    </>
  );
}

const FILTER_BEACON = "#ffcf3f";
const PICKED_BEACON = "#7dd3fc";

/** A tall marker over each figure a filter or the viewer picks out, following them as they go. */
function Beacons({
  walkers,
  grounds,
  still,
  colour = FILTER_BEACON,
  ring = false,
}: {
  walkers: Walker[];
  grounds: Grounds;
  still: boolean;
  colour?: string;
  /** Also circle their feet: for the one or two the viewer picked, not a whole ranking. */
  ring?: boolean;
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
      children[index]?.position.set(p.x, 0, p.z);
    });
  });
  return (
    <group ref={group}>
      {walkers.map((walker) => (
        <group key={walker.figure.id}>
          <mesh position={[0, 16, 0]} raycast={() => undefined}>
            <cylinderGeometry args={[ring ? 0.4 : 0.25, ring ? 0.4 : 0.25, 26, 5]} />
            <meshBasicMaterial color={colour} transparent opacity={ring ? 0.85 : 0.7} />
          </mesh>
          {/* A ring on the ground around their feet, so they can be told from their neighbours. */}
          {ring && (
            <mesh position={[0, 0.2, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => undefined}>
              <ringGeometry args={[2.4, 3.1, 24]} />
              <meshBasicMaterial color={colour} transparent opacity={0.9} depthWrite={false} />
            </mesh>
          )}
        </group>
      ))}
    </group>
  );
}

/**
 * Each living lineage in a region as its own figure. One figure per lineage,
 * drawn as six instanced meshes however many people there are, and picked only
 * on a click.
 */
export { partsOf };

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
  const selectedId = selection?.kind === "lineage" ? selection.id : null;
  const markedId = useView((state) => state.markedLineageId);
  const walkers = useMemo(
    () =>
      // Whoever is picked is always drawn, even where only some of a crowd is.
      withPinned(figures, settings.figures, [markedId, selectedId]).map((figure): Walker => {
        const [x, z, turn] = figureSpot(figure.seed, outer);
        return {
          figure,
          home: [x, z],
          homeTurn: turn,
          activity: showActions ? activityOf(figure.last_action) : "idle",
        };
      }),
    [figures, settings.figures, outer, showActions, selectedId, markedId],
  );
  const highlighted = useMemo(() => (filter ? new Set(filter.lineageIds) : null), [filter]);
  const picked = useMemo(
    () => walkers.filter(({ figure }) => figure.id === selectedId || figure.id === markedId),
    [walkers, selectedId, markedId],
  );

  // "Find me": the camera has reached this region and its people have loaded.
  // Fly the rest of the way, to where that one figure is right now.
  useFrame((state) => {
    const view = useView.getState();
    if (!view.locating) return;
    const found = walkers.find(({ figure }) => figure.id === view.markedLineageId);
    if (!found) return;
    const at = pose(
      found.activity,
      found.figure.seed,
      found.home,
      found.homeTurn,
      grounds,
      state.clock.elapsedTime,
      still,
    );
    const spot = worldSpot(placed, [at.x, at.z]);
    view.fly(spot.x, spot.z, FIGURE_DISTANCE);
    view.clearLocate();
  });
  const style = figureStyle(scene.world.era, scene.mapping);
  return (
    <group position={[placed.x, GROUND, placed.z]}>
      <FigureCrowd
        style={style}
        walkers={walkers}
        grounds={grounds}
        highlighted={highlighted}
        selectedId={selectedId}
        still={still}
      />
      {highlighted && (
        <Beacons
          walkers={walkers.filter(({ figure }) => highlighted.has(figure.id))}
          grounds={grounds}
          still={still}
        />
      )}
      {/* Whoever is picked gets a marker of their own, so they can be told from the crowd. */}
      {picked.length > 0 && (
        <Beacons walkers={picked} grounds={grounds} still={still} colour={PICKED_BEACON} ring />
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
