"use client";

import { type ThreeEvent, useFrame } from "@react-three/fiber";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Color, type Group, type Mesh, type MeshStandardMaterial, type Object3D } from "three";
import type { SceneMonument, SceneProject, WorldScene } from "../../../lib/worldview";
import type { Placed } from "../layout";
import { projectNode, settlementAsset, terrainAsset } from "../mapping";
import { useView } from "../store";
import { GROUND, LIFE_SCALE, useModelCopy } from "./assets";
import { shakeOffset } from "./shake";

/** A click, as opposed to the end of a drag. */
const isClick = (event: ThreeEvent<MouseEvent>) => event.delta < 6;

/** Grows its children in when they appear, and shrinks them away when `leaving`. */
function Appear({
  children,
  leaving = false,
  seconds = 0.7,
  from = 0.001,
}: {
  children: ReactNode;
  leaving?: boolean;
  seconds?: number;
  from?: number;
}) {
  const group = useRef<Group>(null);
  const size = useRef(from);
  useFrame((_, delta) => {
    const target = leaving ? 0.001 : 1;
    if (!group.current || size.current === target) return;
    const step = delta / seconds;
    size.current = leaving
      ? Math.max(target, size.current - step)
      : Math.min(target, size.current + step);
    // Ease out, so it settles and does not snap.
    const eased = 1 - (1 - size.current) ** 3;
    group.current.scale.setScalar(Math.max(0.001, eased));
  });
  return (
    <group ref={group} scale={from}>
      {children}
    </group>
  );
}

/**
 * Shows the model with the given id, and when the id changes shrinks the old
 * one away while the new one grows in, so a change of era or size is seen to
 * happen and is never mistaken for a glitch.
 */
function useSwap(id: string | null): { id: string; leaving: boolean }[] {
  const [shown, setShown] = useState(() => (id ? [{ id, leaving: false }] : []));
  const [last, setLast] = useState(id);
  if (id !== last) {
    setLast(id);
    const old = shown.filter((item) => item.id !== id).map((item) => ({ ...item, leaving: true }));
    setShown(id ? [...old, { id, leaving: false }] : old);
  }
  useEffect(() => {
    const timer = setTimeout(
      () =>
        setShown((before) =>
          before.some((item) => item.leaving) ? before.filter((item) => !item.leaving) : before,
        ),
      800,
    );
    return () => clearTimeout(timer);
  }, [id]);
  return shown;
}

// ---------------------------------------------------------------------------
// Terrain
// ---------------------------------------------------------------------------
const GROUND_SHADOWS = { cast: false, receive: true };

function Tile({ placed, nature }: { placed: Placed; nature: boolean }) {
  const { region, x, z } = placed;
  const model = useModelCopy(terrainAsset(region.terrain), GROUND_SHADOWS);
  useEffect(() => {
    const trees = model.getObjectByName("nature");
    if (!trees) return;
    trees.visible = nature;
    trees.traverse((child) => {
      child.castShadow = true;
    });
  }, [model, nature]);
  const group = useRef<Group>(null);
  useFrame(() => {
    if (group.current) group.current.position.x = x + shakeOffset(region.id);
  });
  return (
    <group
      ref={group}
      position={[x, 0, z]}
      onClick={(event) => {
        if (!isClick(event)) return;
        event.stopPropagation();
        useView.getState().select({ kind: "region", id: region.id });
      }}
    >
      <Appear seconds={0.9}>
        <primitive object={model} />
      </Appear>
    </group>
  );
}

/**
 * One tile of terrain per discovered region. A newly discovered one grows in.
 * `nature` draws the trees, rocks and hills; the lowest detail leaves them out.
 */
export function TerrainLayer({ placed, nature }: { placed: readonly Placed[]; nature: boolean }) {
  return (
    <>
      {placed
        .filter((p) => p.region.discovered)
        .map((p) => (
          <Tile key={p.region.id} placed={p} nature={nature} />
        ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Fog
// ---------------------------------------------------------------------------
const FOG_LIFT_SECONDS = 1.6;
const NO_SHADOWS = { cast: false, receive: false };

function Fog({ placed }: { placed: Placed }) {
  const model = useModelCopy("fog_bank", NO_SHADOWS);
  const group = useRef<Group>(null);
  const cover = useRef(placed.region.discovered ? 0 : 1);
  const [gone, setGone] = useState(placed.region.discovered);

  const materials = useMemo(() => {
    const found: MeshStandardMaterial[] = [];
    model.traverse((child) => {
      const mesh = child as Mesh;
      if (!mesh.isMesh) return;
      const material = (mesh.material as MeshStandardMaterial).clone();
      material.transparent = true;
      material.opacity = 1;
      mesh.material = material;
      // Fog is never something to click: there is nothing under it to tell.
      mesh.raycast = () => undefined;
      found.push(material);
    });
    return found;
  }, [model]);

  useFrame((state, delta) => {
    const target = placed.region.discovered ? 0 : 1;
    if (cover.current !== target) {
      cover.current =
        target === 0
          ? Math.max(0, cover.current - delta / FOG_LIFT_SECONDS)
          : Math.min(1, cover.current + delta / FOG_LIFT_SECONDS);
      for (const material of materials) {
        material.opacity = cover.current;
        // Solid clouds sort themselves; thinning ones must not hide what is behind.
        material.depthWrite = cover.current > 0.99;
      }
      if (cover.current === 0) setGone(true);
    }
    if (group.current) {
      // Lifting fog rises as it thins. Standing fog drifts a little.
      group.current.position.y =
        (1 - cover.current) * 30 + Math.sin(state.clock.elapsedTime * 0.3 + placed.x) * 0.6;
    }
  });

  if (gone && placed.region.discovered) return null;
  return (
    <group ref={group} position={[placed.x, 0, placed.z]}>
      <primitive object={model} />
    </group>
  );
}

/**
 * Fog over every region not yet discovered. When a region is discovered, its
 * fog lifts and thins over a second and a half as the land grows in beneath.
 */
export function FogLayer({ placed }: { placed: readonly Placed[] }) {
  // Fog is kept for a region that was hidden when first seen, so it can lift.
  const [everHidden, setEverHidden] = useState<ReadonlySet<number>>(new Set());
  const hidden = placed.filter((p) => !p.region.discovered).map((p) => p.region.id);
  if (!hidden.every((id) => everHidden.has(id))) {
    setEverHidden(new Set([...everHidden, ...hidden]));
  }
  return (
    <>
      {placed
        .filter((p) => !p.region.discovered || everHidden.has(p.region.id))
        .map((p) => (
          <Fog key={p.region.id} placed={p} />
        ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Settlements
// ---------------------------------------------------------------------------
const WHITE = new Color("#ffffff");

function SettlementModel({ id, dim }: { id: string; dim: string | null }) {
  const model = useModelCopy(id);
  const materials = useMemo(() => {
    const found: MeshStandardMaterial[] = [];
    model.traverse((child) => {
      const mesh = child as Mesh;
      if (!mesh.isMesh) return;
      const material = (mesh.material as MeshStandardMaterial).clone();
      mesh.material = material;
      found.push(material);
    });
    return found;
  }, [model]);
  const tint = useMemo(() => (dim ? new Color(dim) : WHITE), [dim]);
  useFrame((_, delta) => {
    for (const material of materials) material.color.lerp(tint, Math.min(1, delta * 2));
  });
  return <primitive object={model} />;
}

function Settlement({
  placed,
  asset,
  dim,
}: {
  placed: Placed;
  asset: string | null;
  dim: string | null;
}) {
  const shown = useSwap(asset);
  const group = useRef<Group>(null);
  useFrame(() => {
    if (group.current) group.current.position.x = placed.x + shakeOffset(placed.region.id);
  });
  return (
    <group ref={group} position={[placed.x, GROUND, placed.z]} scale={LIFE_SCALE}>
      {shown.map((item) => (
        <Appear key={item.id} leaving={item.leaving}>
          <SettlementModel id={item.id} dim={dim} />
        </Appear>
      ))}
    </group>
  );
}

/**
 * What people have built in each region: chosen by the world's era, sized by
 * how full the region is. `dimmed` names the regions whose settlements an
 * effect darkens, and the colour it tints them.
 */
export function SettlementLayer({
  placed,
  scene,
  dimmed,
}: {
  placed: readonly Placed[];
  scene: WorldScene;
  dimmed: ReadonlyMap<number, string>;
}) {
  return (
    <>
      {placed
        .filter((p) => p.region.discovered)
        .map((p) => (
          <Settlement
            key={p.region.id}
            placed={p}
            asset={settlementAsset(p.region, scene.world.era, scene.mapping)}
            dim={dimmed.get(p.region.id) ?? null}
          />
        ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------
const PROJECT_RING = 56;
const PROJECT_SLOTS = 10;

/** Where the nth project of a region stands: around the front of the settlement. */
export function projectSpot(slot: number): [number, number] {
  const angle = ((-100 + (slot % PROJECT_SLOTS) * 22) * Math.PI) / 180;
  const ring = PROJECT_RING + Math.floor(slot / PROJECT_SLOTS) * 14;
  return [Math.sin(angle) * ring, Math.cos(angle) * ring];
}

function ProjectModel({ project, node }: { project: SceneProject; node: string }) {
  const model = useModelCopy(`project_${project.type}`);
  const shown = useSwap(node);
  const parts = useMemo(() => {
    const found = new Map<string, Object3D>();
    for (const child of model.children) found.set(child.name, child);
    return found;
  }, [model]);
  return (
    <>
      {shown.map((item) => {
        const part = parts.get(item.id);
        return part ? (
          <Appear key={item.id} leaving={item.leaving} from={0.6} seconds={0.5}>
            <primitive object={part} />
          </Appear>
        ) : null;
      })}
    </>
  );
}

/**
 * Shared projects, each standing in its one region: a construction stage by
 * progress, the finished building, or its ruin.
 */
export function ProjectLayer({ placed, scene }: { placed: readonly Placed[]; scene: WorldScene }) {
  const byRegion = new Map<number, SceneProject[]>();
  for (const project of [...scene.projects].sort((a, b) => a.id - b.id)) {
    byRegion.set(project.region_id, [...(byRegion.get(project.region_id) ?? []), project]);
  }
  return (
    <>
      {placed
        .filter((p) => p.region.discovered)
        .flatMap((p) =>
          (byRegion.get(p.region.id) ?? []).map((project, slot) => {
            const [dx, dz] = projectSpot(slot);
            return (
              <group
                key={project.id}
                position={[p.x + dx, GROUND, p.z + dz]}
                rotation={[0, Math.atan2(-dx, -dz) + Math.PI, 0]}
                onClick={(event) => {
                  if (!isClick(event)) return;
                  event.stopPropagation();
                  useView.getState().select({ kind: "project", id: project.id });
                }}
              >
                <ProjectModel project={project} node={projectNode(project, scene.mapping)} />
              </group>
            );
          }),
        )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Monuments and burial grounds
// ---------------------------------------------------------------------------
const MONUMENTS_PER_ROW = 7;

/** Where the nth monument of a region stands: in rows along its far side. */
export function monumentSpot(index: number): [number, number] {
  const column = index % MONUMENTS_PER_ROW;
  const row = Math.floor(index / MONUMENTS_PER_ROW);
  return [(column - (MONUMENTS_PER_ROW - 1) / 2) * 10, -58 - row * 10];
}

function Monument({ monument, x, z }: { monument: SceneMonument; x: number; z: number }) {
  const model = useModelCopy("monument");
  return (
    <group
      position={[x, GROUND + 0.4, z]}
      onClick={(event) => {
        if (!isClick(event)) return;
        event.stopPropagation();
        useView.getState().select({ kind: "monument", id: monument.id });
      }}
    >
      <Appear>
        <primitive object={model} />
      </Appear>
    </group>
  );
}

/** A permanent memorial where each great die-off happened. */
export function MonumentLayer({ placed, scene }: { placed: readonly Placed[]; scene: WorldScene }) {
  const counts = new Map<number, number>();
  return (
    <>
      {scene.monuments.map((monument) => {
        const home = placed.find((p) => p.region.id === monument.region_id && p.region.discovered);
        if (!home) return null;
        const index = counts.get(monument.region_id) ?? 0;
        counts.set(monument.region_id, index + 1);
        const [dx, dz] = monumentSpot(index);
        return <Monument key={monument.id} monument={monument} x={home.x + dx} z={home.z + dz} />;
      })}
    </>
  );
}

/** Where a region's burial ground lies, from its tile's centre. */
export const BURIAL_SPOT: [number, number] = [43, -30];
export const BURIAL_SIZE: [number, number] = [18, 14];

/** The walled plot itself. Its markers are drawn by the people layer. */
export function BurialPlots({ placed }: { placed: readonly Placed[] }) {
  const [w, d] = BURIAL_SIZE;
  return (
    <>
      {placed
        .filter((p) => p.region.discovered)
        .map((p) => (
          <group
            key={p.region.id}
            position={[p.x + BURIAL_SPOT[0], GROUND, p.z + BURIAL_SPOT[1]]}
            onClick={(event) => {
              if (!isClick(event)) return;
              event.stopPropagation();
              useView.getState().select({ kind: "burial", id: p.region.id });
            }}
          >
            <mesh position={[0, 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[w, d]} />
              <meshStandardMaterial color="#5d6b4a" />
            </mesh>
            {(
              [
                [0, -d / 2, w, 0.6],
                [0, d / 2, w * 0.36, 0.6, -w * 0.32],
                [0, d / 2, w * 0.36, 0.6, w * 0.32],
                [-w / 2, 0, 0.6, d],
                [w / 2, 0, 0.6, d],
              ] as const
            ).map(([px, pz, sx, sz, shift], index) => (
              <mesh key={index} position={[px + (shift ?? 0), 0.6, pz]}>
                <boxGeometry args={[sx, 1.2, sz]} />
                <meshStandardMaterial color="#8f8a80" />
              </mesh>
            ))}
          </group>
        ))}
    </>
  );
}
