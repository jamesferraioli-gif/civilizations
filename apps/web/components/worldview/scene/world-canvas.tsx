"use client";

import { Canvas, useFrame } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef } from "react";
import type { Burial, Figure, WorldScene } from "../../../lib/worldview";
import { activeEffects } from "../effects/registry";
import { discoveredBounds, layoutRegions } from "../layout";
import { FrameWatch, TIER_SETTINGS, type Tier } from "../quality";
import { useView } from "../store";
import { CameraRig } from "./camera-rig";
import { EffectsLayer, SceneLights } from "./effects-layer";
import {
  BurialPlots,
  FogLayer,
  MonumentLayer,
  ProjectLayer,
  SettlementLayer,
  TerrainLayer,
} from "./land-layers";
import { BurialMarkers, CrowdLayer, FigureLayer } from "./people-layers";

const SKY = "#9fc4e0";

declare global {
  interface Window {
    /** The frame rate over the last second. Read by the performance run. */
    __civFps?: number;
  }
}

/** Watches the frame rate from inside the render loop. */
function FrameMeter({ onSlow }: { onSlow: () => void }) {
  const watch = useRef(new FrameWatch());
  useFrame((_, delta) => {
    if (watch.current.add(delta * 1000)) onSlow();
    window.__civFps = watch.current.fps;
  });
  return null;
}

export interface WorldCanvasProps {
  scene: WorldScene;
  tier: Tier;
  /** The figures of the region the camera is over, when they are wanted. */
  figures: readonly Figure[] | null;
  burial: Burial | null;
  onSlow: () => void;
  onReady: () => void;
}

/**
 * The 3D world. A pure picture of the `scene` it is given: it does not know
 * whether that is the world now or a year being replayed, and it asks the
 * server for nothing itself.
 */
export function WorldCanvas({ scene, tier, figures, burial, onSlow, onReady }: WorldCanvasProps) {
  const settings = TIER_SETTINGS[tier];
  const placed = useMemo(() => layoutRegions(scene.regions), [scene.regions]);
  const bounds = useMemo(() => discoveredBounds(placed), [placed]);
  const effects = useMemo(() => activeEffects(scene), [scene]);
  const dimmed = useMemo(() => {
    const regions = new Map<number, string>();
    for (const effect of effects) {
      if (!effect.entry.dimSettlements) continue;
      for (const id of effect.regionIds) regions.set(id, effect.entry.dimSettlements);
    }
    return regions;
  }, [effects]);

  const zoom = useView((state) => state.zoom);
  const focusedRegionId = useView((state) => state.focusedRegionId);
  const focused = placed.find((p) => p.region.id === focusedRegionId) ?? null;
  const close = zoom === "settlement" || zoom === "person";
  const filtering = useView((state) => state.filter !== null);

  useEffect(onReady, [onReady]);

  return (
    <Canvas
      dpr={[1, settings.pixelRatio]}
      gl={{ antialias: settings.antialias, powerPreference: "high-performance" }}
      camera={{ fov: 42, near: 1, far: 9000, position: [160, 240, 300] }}
      onPointerMissed={() => useView.getState().select(null)}
      aria-label="The world in 3D"
      role="img"
    >
      <color attach="background" args={[SKY]} />
      <fog attach="fog" args={[SKY, 1400, 5200]} />
      <SceneLights effects={effects} />
      <CameraRig placed={placed} bounds={bounds} />
      <FrameMeter onSlow={onSlow} />

      {/* The sea the land stands in. */}
      <mesh position={[0, -4, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => undefined}>
        <planeGeometry args={[20000, 20000]} />
        <meshStandardMaterial color="#35678f" roughness={0.6} />
      </mesh>

      <Suspense fallback={null}>
        <TerrainLayer placed={placed} />
        <FogLayer placed={placed} settings={settings} />
        <SettlementLayer placed={placed} scene={scene} dimmed={dimmed} />
        <ProjectLayer placed={placed} scene={scene} />
        <MonumentLayer placed={placed} scene={scene} />
        <BurialPlots placed={placed} />
        <EffectsLayer effects={effects} placed={placed} settings={settings} />
        {!close && <CrowdLayer placed={placed} scene={scene} settings={settings} />}
        {(close || filtering) && focused && figures && (
          <FigureLayer placed={focused} scene={scene} figures={figures} settings={settings} />
        )}
        {close && focused && burial && <BurialMarkers placed={focused} burial={burial} />}
      </Suspense>
    </Canvas>
  );
}
