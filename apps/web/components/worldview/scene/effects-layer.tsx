"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  type Group,
  type Mesh,
  type MeshBasicMaterial,
  NormalBlending,
  type DirectionalLight,
  type PointLight,
  type Sprite,
} from "three";
import type { ActiveEffect, Motion } from "../effects/registry";
import { type Placed, TILE, ringSpot, seeded } from "../layout";
import type { TierSettings } from "../quality";
import { GROUND, useSprite } from "./assets";
import { cameraFocus } from "./camera-rig";
import { firstPlay, prefersReducedMotion, shakeRegion } from "./shake";

const AREA = TILE * 0.42;
const HEIGHT = 46;

/**
 * A handful of sprites moving in one of five ways. Positions are worked out on
 * the processor for a few dozen points: nothing here needs a shader. With
 * reduced motion they hold still.
 */
function Particles({
  sprite,
  count,
  motion,
  size,
  glow,
  seed,
  still,
}: {
  sprite: string;
  count: number;
  motion: Motion;
  size: number;
  glow: boolean;
  seed: number;
  still: boolean;
}) {
  const texture = useSprite(sprite);
  const base = useMemo(() => {
    const random = seeded(seed);
    return Array.from({ length: count }, () => ({
      x: (random() - 0.5) * 2 * AREA,
      z: (random() - 0.5) * 2 * AREA,
      phase: random(),
      speed: 0.6 + random() * 0.8,
    }));
  }, [count, seed]);
  const geometry = useMemo(() => {
    const made = new BufferGeometry();
    made.setAttribute("position", new BufferAttribute(new Float32Array(count * 3), 3));
    return made;
  }, [count]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  useFrame((state) => {
    const time = still ? 3 : state.clock.elapsedTime;
    const positions = geometry.getAttribute("position") as BufferAttribute;
    base.forEach((p, i) => {
      const cycle = (time * 0.12 * p.speed + p.phase) % 1;
      let x = p.x;
      let y: number;
      let z = p.z;
      if (motion === "rise") y = 1 + cycle * HEIGHT * 0.5;
      else if (motion === "fall") y = HEIGHT * (1 - cycle);
      else if (motion === "drift") {
        x += Math.sin(time * 0.3 * p.speed + p.phase * 6) * 9;
        y = 3 + p.phase * 9;
      } else if (motion === "twinkle") {
        y = Math.sin(time * 2.2 * p.speed + p.phase * 6) > 0.2 ? 4 + p.phase * 22 : -400;
      } else {
        const angle = p.phase * Math.PI * 2;
        const radius = cycle * AREA;
        x = Math.sin(angle) * radius;
        z = Math.cos(angle) * radius;
        y = 2 + cycle * 5;
      }
      positions.setXYZ(i, x, y, z);
    });
    positions.needsUpdate = true;
  });

  return (
    <points geometry={geometry} frustumCulled={false} raycast={() => undefined}>
      <pointsMaterial
        map={texture}
        size={size}
        sizeAttenuation
        transparent
        depthWrite={false}
        blending={glow ? AdditiveBlending : NormalBlending}
      />
    </points>
  );
}

/** Water that rises to fill the region, and stays while the flood lasts. */
function Flood({ rise, valley }: { rise: boolean; valley: boolean }) {
  const mesh = useRef<Mesh>(null);
  const level = useRef(rise ? -1 : 1);
  useFrame((state, delta) => {
    level.current = Math.min(1, level.current + delta / 1.6);
    if (mesh.current) {
      mesh.current.position.y =
        GROUND + level.current * 1.7 + Math.sin(state.clock.elapsedTime) * 0.08;
    }
  });
  // A river valley fills from bank to bank. Elsewhere the water lies lower and smaller.
  const size = valley ? TILE - 4 : TILE * 0.62;
  return (
    <mesh ref={mesh} rotation={[-Math.PI / 2, 0, 0]} raycast={() => undefined}>
      <planeGeometry args={[size, size]} />
      <meshStandardMaterial
        color="#4aa3d8"
        transparent
        opacity={0.78}
        roughness={0.3}
        depthWrite={false}
      />
    </mesh>
  );
}

/** A colour lying over the ground: drought, ash, ice. */
function GroundCover({ color, opacity }: { color: string; opacity: number }) {
  const material = useRef<MeshBasicMaterial>(null);
  useFrame((_, delta) => {
    if (material.current) {
      material.current.opacity = Math.min(opacity, material.current.opacity + delta * 0.4);
    }
  });
  return (
    <mesh position={[0, GROUND + 0.3, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => undefined}>
      <planeGeometry args={[TILE - 4, TILE - 4]} />
      <meshBasicMaterial ref={material} color={color} transparent opacity={0} depthWrite={false} />
    </mesh>
  );
}

/** The crater stays while the effect lasts. The streak and flash play once, in the year it strikes. */
function Meteor({ seed, play, still }: { seed: number; play: boolean; still: boolean }) {
  const texture = useSprite("effect_meteor_impact");
  const [x, z] = useMemo(() => ringSpot(seed, 34, 52), [seed]);
  const streak = useRef<Sprite>(null);
  const flash = useRef<PointLight>(null);
  const clock = useRef(play && !still ? 0 : 99);
  useFrame((_, delta) => {
    clock.current += delta;
    const fall = Math.min(1, clock.current / 2.2);
    if (streak.current) {
      streak.current.visible = fall < 1;
      streak.current.position.set(x + (1 - fall) * 150, 2 + (1 - fall) * 170, z - (1 - fall) * 60);
    }
    if (flash.current) {
      const since = clock.current - 2.2;
      flash.current.intensity = since > 0 && since < 1.2 ? (1 - since / 1.2) * 60000 : 0;
    }
  });
  return (
    <>
      <mesh
        position={[x, GROUND + 0.12, z]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => undefined}
      >
        <circleGeometry args={[11, 10]} />
        <meshStandardMaterial color="#2b2623" />
      </mesh>
      <mesh
        position={[x, GROUND + 0.5, z]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => undefined}
      >
        <torusGeometry args={[11, 1.4, 4, 10]} />
        <meshStandardMaterial color="#5a4a3c" />
      </mesh>
      <sprite ref={streak} scale={[46, 46, 1]} visible={false}>
        <spriteMaterial map={texture} transparent depthWrite={false} blending={AdditiveBlending} />
      </sprite>
      <pointLight ref={flash} position={[x, 30, z]} color="#ffd9a0" intensity={0} distance={500} />
    </>
  );
}

/** Curtains of light, high over the region. */
function SkyLights({ seed, still }: { seed: number; still: boolean }) {
  const texture = useSprite("effect_solar_storm");
  const group = useRef<Group>(null);
  const curtains = useMemo(() => {
    const random = seeded(seed);
    return Array.from({ length: 6 }, () => ({
      x: (random() - 0.5) * TILE * 0.9,
      z: (random() - 0.5) * TILE * 0.9,
      y: 95 + random() * 40,
      width: 70 + random() * 50,
    }));
  }, [seed]);
  useFrame((state) => {
    if (!group.current || still) return;
    group.current.children.forEach((child, index) => {
      child.position.x =
        curtains[index]!.x + Math.sin(state.clock.elapsedTime * 0.4 + index * 1.7) * 14;
    });
  });
  return (
    <group ref={group}>
      {curtains.map((curtain, index) => (
        <sprite
          key={index}
          position={[curtain.x, curtain.y, curtain.z]}
          scale={[curtain.width, 60, 1]}
        >
          <spriteMaterial
            map={texture}
            transparent
            depthWrite={false}
            blending={AdditiveBlending}
            opacity={0.85}
          />
        </sprite>
      ))}
    </group>
  );
}

function RegionEffect({
  effect,
  placed,
  settings,
}: {
  effect: ActiveEffect;
  placed: Placed;
  settings: TierSettings;
}) {
  const { entry, type } = effect;
  const [still] = useState(prefersReducedMotion);
  const momentKey = `${effect.key}:${placed.region.id}`;
  // Decided once, when the effect first appears: a later re-render never replays it.
  const [play] = useState(() => effect.struckThisYear && firstPlay(momentKey));

  useEffect(() => {
    if (play && !still && entry.moment === "shake") shakeRegion(placed.region.id, 3500);
  }, [play, still, entry.moment, placed.region.id]);

  const seed = placed.region.id * 131 + type.length * 17;
  // Before people understand a solar storm it is only lights in the sky.
  // Once they do, it is also their machines failing: sparks among the buildings.
  const sparks = type === "solar_storm" && effect.understood;
  const particles = settings.particles > 0 && (type !== "solar_storm" || sparks);

  return (
    <group position={[placed.x, 0, placed.z]}>
      {entry.water && (
        <Flood rise={play && !still} valley={placed.region.terrain === "river_valley"} />
      )}
      {entry.ground && <GroundCover color={entry.ground.color} opacity={entry.ground.opacity} />}
      {entry.moment === "meteor" && <Meteor seed={seed} play={play} still={still} />}
      {entry.sky && <SkyLights seed={seed} still={still} />}
      {particles && (
        <Particles
          sprite={sparks ? "glow" : `effect_${type}`}
          count={settings.particles}
          motion={entry.motion}
          size={sparks ? 5 : entry.kind === "windfall" ? 18 : 13}
          glow={entry.kind === "windfall" || sparks}
          seed={seed}
          still={still}
        />
      )}
    </group>
  );
}

/**
 * Cataclysms and windfalls, shown where they strike and for as long as the
 * published data says they last. What is drawn comes only from that data, so
 * a reload, a late arrival and a replay all show the same thing.
 */
export function EffectsLayer({
  effects,
  placed,
  settings,
}: {
  effects: readonly ActiveEffect[];
  placed: readonly Placed[];
  settings: TierSettings;
}) {
  return (
    <>
      {effects.flatMap((effect) =>
        effect.regionIds.map((regionId) => {
          const home = placed.find((p) => p.region.id === regionId);
          return home ? (
            <RegionEffect
              key={`${effect.key}:${regionId}`}
              effect={effect}
              placed={home}
              settings={settings}
            />
          ) : null;
        }),
      )}
    </>
  );
}

/** Where the sun sits, relative to the point the camera looks at. */
const SUN = { x: 140, y: 260, z: 90 };

/**
 * How much ground the sun's shadow covers, how big one shadow pixel is there,
 * and how far shadows are nudged to stop the ground shading itself.
 *
 * The nudge must stay a pixel or two. A fixed large one (it was 0.6 world units,
 * a third of a person's height) pushes every shadow away from what casts it, so
 * people and tents seem to float above theirs.
 */
export function shadowLayout(distance: number, mapSize: number) {
  // Up close the shadow covers little ground, so it is sharp where it is seen.
  const reach = Math.min(420, Math.max(30, distance * 1.2));
  const texel = (reach * 2) / mapSize;
  return { reach, texel, normalBias: texel * 1.2 };
}

/**
 * The light over the whole map: a sun that casts soft shadows around wherever
 * the camera is looking, and light from the sky. A golden age warms both; a
 * volcanic winter dims the sun. Done with the scene's lights only, so it can
 * never tint the panels.
 */
export function SceneLights({
  effects,
  shadows,
}: {
  effects: readonly ActiveEffect[];
  shadows: number;
}) {
  const warm = effects.some((effect) => effect.entry.warmLight);
  const sun = effects.reduce((least, effect) => Math.min(least, effect.entry.sun ?? 1), 1);
  const light = useRef<DirectionalLight>(null);

  useFrame(() => {
    const target = light.current;
    if (!target || shadows <= 0) return;
    const { x, z, distance } = cameraFocus;
    const layout = shadowLayout(distance, shadows);
    // Move in whole shadow pixels, so shadows stay put while the camera glides
    // instead of shimmering and sliding over the ground.
    const sx = Math.round(x / layout.texel) * layout.texel;
    const sz = Math.round(z / layout.texel) * layout.texel;
    target.position.set(sx + SUN.x, SUN.y, sz + SUN.z);
    target.target.position.set(sx, 0, sz);
    target.target.updateMatrixWorld();
    const camera = target.shadow.camera;
    if (camera.right !== layout.reach) {
      camera.left = -layout.reach;
      camera.right = layout.reach;
      camera.top = layout.reach;
      camera.bottom = -layout.reach;
      camera.updateProjectionMatrix();
      target.shadow.normalBias = layout.normalBias;
    }
  });

  return (
    <>
      <hemisphereLight
        args={[warm ? "#ffe6b0" : "#cfe6ff", warm ? "#8a6a3a" : "#5d6b3a", warm ? 1.25 : 1.0]}
      />
      <ambientLight intensity={0.25} color={warm ? "#ffd59a" : "#ffffff"} />
      <directionalLight
        ref={light}
        intensity={2.4 * sun * (warm ? 1.1 : 1)}
        color={warm ? "#ffc56e" : "#fff2dc"}
        castShadow={shadows > 0}
        shadow-mapSize-width={shadows || 512}
        shadow-mapSize-height={shadows || 512}
        shadow-camera-near={10}
        shadow-camera-far={800}
        shadow-bias={-0.0002}
      />
    </>
  );
}
