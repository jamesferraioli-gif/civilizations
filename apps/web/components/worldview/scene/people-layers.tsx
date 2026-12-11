"use client";

import { type ThreeEvent } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  type InstancedMesh,
  type Mesh,
  Object3D,
} from "three";
import type { Burial, Figure, WorldScene } from "../../../lib/worldview";
import { type Placed, ringSpot, seeded } from "../layout";
import { figureStyle, settlementSize } from "../mapping";
import type { TierSettings } from "../quality";
import { useView } from "../store";
import { GROUND, LIFE_SCALE, useModel, useSprite } from "./assets";
import { BURIAL_SIZE, BURIAL_SPOT } from "./land-layers";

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

function FigureGroup({
  style,
  variant,
  figures,
  outer,
  highlighted,
  selectedId,
}: {
  style: string;
  variant: number;
  figures: Figure[];
  outer: number;
  highlighted: ReadonlySet<number> | null;
  selectedId: number | null;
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

  // Matrices change only when who stands here changes: never per frame.
  useLayoutEffect(() => {
    const target = mesh.current;
    if (!target) return;
    figures.forEach((figure, index) => {
      const [x, z, turn] = figureSpot(figure.seed, outer);
      scratch.position.set(x, 0, z);
      scratch.rotation.set(0, turn, 0);
      scratch.scale.setScalar(
        LIFE_SCALE * (highlighted?.has(figure.id) || figure.id === selectedId ? 1.6 : 1),
      );
      scratch.updateMatrix();
      target.setMatrixAt(index, scratch.matrix);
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
    target.count = figures.length;
    target.instanceMatrix.needsUpdate = true;
    if (target.instanceColor) target.instanceColor.needsUpdate = true;
    target.computeBoundingSphere();
  }, [figures, outer, highlighted, selectedId]);

  if (!source || figures.length === 0) return null;
  return (
    <instancedMesh
      ref={mesh}
      // A new mesh when the number changes: an instanced mesh cannot grow.
      key={figures.length}
      args={[source.geometry, undefined, figures.length]}
      frustumCulled={false}
      castShadow
      onClick={(event: ThreeEvent<MouseEvent>) => {
        if (event.delta >= 6 || event.instanceId === undefined) return;
        const figure = figures[event.instanceId];
        if (!figure) return;
        event.stopPropagation();
        useView.getState().select({ kind: "lineage", id: figure.id });
      }}
    >
      <meshStandardMaterial vertexColors roughness={1} />
    </instancedMesh>
  );
}

/** A tall marker over each figure a filter picks out, so they can be found from a distance. */
function Beacons({ figures, outer }: { figures: Figure[]; outer: number }) {
  return (
    <>
      {figures.map((figure) => {
        const [x, z] = figureSpot(figure.seed, outer);
        return (
          <mesh key={figure.id} position={[x, 16, z]} raycast={() => undefined}>
            <cylinderGeometry args={[0.25, 0.25, 26, 5]} />
            <meshBasicMaterial color="#ffcf3f" transparent opacity={0.7} />
          </mesh>
        );
      })}
    </>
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
  const drawn = useMemo(() => figures.slice(0, settings.figures), [figures, settings.figures]);
  const groups = useMemo(
    () =>
      Array.from({ length: FIGURE_VARIANTS }, (_, variant) =>
        drawn.filter((figure) => figure.seed % FIGURE_VARIANTS === variant),
      ),
    [drawn],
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
          figures={group}
          outer={outer}
          highlighted={highlighted}
          selectedId={selectedId}
        />
      ))}
      {highlighted && (
        <Beacons figures={drawn.filter((figure) => highlighted.has(figure.id))} outer={outer} />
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
