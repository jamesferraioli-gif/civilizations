"use client";

import { Canvas, useFrame } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { BackSide, BufferAttribute, Color, NeutralToneMapping, SphereGeometry } from "three";
import type { Burial, Figure, WorldScene } from "../../../lib/worldview";
import { activeEffects } from "../effects/registry";
import { discoveredBounds, layoutRegions } from "../layout";
import { FrameWatch, TIER_SETTINGS, type Tier, isTouchDevice, shadowMapSize } from "../quality";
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

/** Colours of the sky, from straight up to the horizon. The haze far off is the horizon's colour. */
const SKY_TOP = "#4f9be0";
const SKY_HORIZON = "#cfe7f5";
const SEA = "#3f97cf";
/** The sea's surface: level with the water in the coast and river tiles. */
const SEA_LEVEL = -1.1;

/** A dome of sky, shaded from deep blue overhead to pale at the horizon. */
function Sky() {
  const geometry = useMemo(() => {
    const sphere = new SphereGeometry(8000, 24, 12);
    const top = new Color(SKY_TOP);
    const horizon = new Color(SKY_HORIZON);
    const position = sphere.getAttribute("position");
    const colors = new Float32Array(position.count * 3);
    const color = new Color();
    for (let i = 0; i < position.count; i += 1) {
      const up = Math.max(0, position.getY(i) / 8000);
      color.copy(horizon).lerp(top, Math.pow(up, 0.6));
      color.toArray(colors, i * 3);
    }
    sphere.setAttribute("color", new BufferAttribute(colors, 3));
    return sphere;
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} raycast={() => undefined} renderOrder={-1}>
      <meshBasicMaterial vertexColors side={BackSide} fog={false} depthWrite={false} />
    </mesh>
  );
}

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
  const [touch] = useState(isTouchDevice);
  const settings = useMemo(
    () => ({ ...TIER_SETTINGS[tier], shadows: shadowMapSize(tier, touch) }),
    [tier, touch],
  );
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
      shadows={settings.shadows > 0}
      gl={{
        antialias: settings.antialias,
        powerPreference: "high-performance",
        // Keeps the packs' bright cartoon colours true, where the default film look greys them.
        toneMapping: NeutralToneMapping,
      }}
      camera={{ fov: 42, near: 1, far: 9000, position: [160, 240, 300] }}
      onPointerMissed={() => useView.getState().select(null)}
      aria-label="The world in 3D"
      role="img"
    >
      <color attach="background" args={[SKY_HORIZON]} />
      <fog attach="fog" args={[SKY_HORIZON, 1500, 6000]} />
      <Sky />
      <SceneLights effects={effects} shadows={settings.shadows} />
      <CameraRig placed={placed} bounds={bounds} />
      <FrameMeter onSlow={onSlow} />

      {/* The sea the land stands in. */}
      <mesh
        position={[0, SEA_LEVEL, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => undefined}
        receiveShadow
      >
        <planeGeometry args={[20000, 20000]} />
        <meshStandardMaterial color={SEA} roughness={0.35} metalness={0.05} />
      </mesh>

      <Suspense fallback={null}>
        <TerrainLayer placed={placed} nature={settings.nature} />
        <FogLayer placed={placed} />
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
