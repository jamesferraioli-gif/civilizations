"use client";

import { useLoader } from "@react-three/fiber";
import { useMemo } from "react";
import { type Mesh, type Object3D, SRGBColorSpace, type Texture, TextureLoader } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

/** The art kit's folder. A new kit goes in a new folder, so browsers can keep the old one forever. */
export const ASSET_BASE = "/assets/world/v2";

/** Metres above a tile's base at which its level middle lies. Everything stands on this. */
export const GROUND = 1;

/**
 * Settlements and people are drawn this much larger than life. At true size a
 * camp of tents is a speck on a 200 m tile; the world is a model, not a survey.
 */
export const LIFE_SCALE = 1.5;

/** A model from the kit. Suspends while it loads; loaded once however often it is used. */
export function useModel(id: string): Object3D {
  // The kit's geometry is compressed; three.js carries the decoder.
  return useLoader(GLTFLoader, `${ASSET_BASE}/${id}.glb`, (loader) => {
    loader.setMeshoptDecoder(MeshoptDecoder);
  }).scene;
}

interface ShadowFlags {
  cast: boolean;
  receive: boolean;
}
const BOTH: ShadowFlags = { cast: true, receive: true };

/** A copy of a model that can be placed, shown and hidden on its own, casting and catching shadows. */
export function useModelCopy(id: string, shadows: ShadowFlags = BOTH): Object3D {
  const model = useModel(id);
  return useMemo(() => {
    const copy = model.clone(true);
    copy.traverse((child) => {
      const mesh = child as Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = shadows.cast;
      mesh.receiveShadow = shadows.receive;
    });
    return copy;
  }, [model, shadows.cast, shadows.receive]);
}

/** Loads a sprite and marks its colours as sRGB, which is what a PNG holds. */
class SpriteLoader extends TextureLoader {
  override load(
    url: string,
    onLoad?: (texture: Texture) => void,
    onProgress?: (event: ProgressEvent) => void,
    onError?: (error: unknown) => void,
  ): Texture {
    return super.load(
      url,
      (texture) => {
        texture.colorSpace = SRGBColorSpace;
        onLoad?.(texture);
      },
      onProgress,
      onError,
    );
  }
}

/** A sprite from the kit. */
export function useSprite(id: string): Texture {
  return useLoader(SpriteLoader, `${ASSET_BASE}/${id}.png`);
}
