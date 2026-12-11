"use client";

import { Canvas } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useState } from "react";
import { type Mesh, MeshBasicMaterial, type Object3D } from "three";
import { ASSET_BASE, useModelCopy } from "./assets";

interface Asset {
  id: string;
  category: string;
  file: string;
  nodes?: string[];
  triangles?: number;
  bytes: number;
}

interface Manifest {
  version: string;
  total_bytes: number;
  assets: Asset[];
}

/** How far apart models of each kind stand, and how far back the camera sits. */
const SPACING: Record<string, number> = {
  terrain: 215,
  fog: 215,
  settlement: 75,
  project: 20,
  monument: 20,
  figure: 1.6,
  ruins: 20,
};
const BLACK = new MeshBasicMaterial({ color: "#111111" });

function Model({
  id,
  node,
  x,
  silhouette,
}: {
  id: string;
  node?: string;
  x: number;
  silhouette: boolean;
}) {
  const model = useModelCopy(id);
  const shown = useMemo(() => {
    let root: Object3D = model;
    if (node) root = model.children.find((child) => child.name === node) ?? model;
    if (silhouette) {
      root.traverse((child) => {
        if ((child as Mesh).isMesh) (child as Mesh).material = BLACK;
      });
    }
    return root;
  }, [model, node, silhouette]);
  return <primitive object={shown} position={[x, 0, 0]} />;
}

/**
 * Every asset in the kit, one kind at a time, loaded exactly as the world view
 * loads it. It exists to prove each file opens, and for the hand-over pictures.
 */
export function AssetGallery() {
  const [manifest, setManifest] = useState<Manifest | null>(null);
  // This component only ever runs in the browser, so the address can be read at once.
  const [params] = useState(() => new URLSearchParams(window.location.search));
  const [category, setCategory] = useState(params.get("category") ?? "terrain");
  const [group, setGroup] = useState(Number(params.get("group") ?? 0));
  const [silhouette, setSilhouette] = useState(params.get("silhouette") === "1");

  useEffect(() => {
    void fetch(`${ASSET_BASE}/manifest.json`)
      .then((response) => response.json())
      .then((data: Manifest) => setManifest(data));
  }, []);

  if (!manifest) return <p role="status">Loading the manifest…</p>;

  const categories = [...new Set(manifest.assets.map((asset) => asset.category))];
  const models = manifest.assets.filter(
    (asset) => asset.category === category && asset.file.endsWith(".glb"),
  );
  const sprites = manifest.assets.filter(
    (asset) => asset.category === category && asset.file.endsWith(".png"),
  );
  // One row at a time: settlements by size, projects one building with all its states.
  const rows: { asset: Asset; node?: string }[][] =
    category === "settlement"
      ? ["s", "m", "l"].map((size) =>
          models.filter((asset) => asset.id.endsWith(`_${size}`)).map((asset) => ({ asset })),
        )
      : category === "figure"
        ? [...new Set(models.map((asset) => asset.id.split("_")[1]))].map((style) =>
            models.filter((asset) => asset.id.split("_")[1] === style).map((asset) => ({ asset })),
          )
        : category === "project" || category === "ruins"
          ? models.map((asset) => (asset.nodes ?? []).map((node) => ({ asset, node })))
          : [models.map((asset) => ({ asset }))];
  const row = rows[Math.min(group, rows.length - 1)] ?? [];
  const spacing = SPACING[category] ?? 30;
  const width = Math.max(1, row.length) * spacing;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {categories.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={name === category}
            onClick={() => {
              setCategory(name);
              setGroup(0);
            }}
            className={`rounded border px-3 py-1 ${name === category ? "border-amber-400" : "border-stone-700"}`}
          >
            {name}
          </button>
        ))}
        {rows.length > 1 && (
          <label className="flex items-center gap-1">
            Row
            <select
              value={group}
              onChange={(event) => setGroup(Number(event.target.value))}
              className="rounded border border-stone-700 bg-stone-950 px-2 py-1"
            >
              {rows.map((_, index) => (
                <option key={index} value={index}>
                  {category === "settlement"
                    ? ["Small", "Medium", "Large"][index]
                    : category === "figure"
                      ? rows[index]?.[0]?.asset.id.split("_")[1]
                      : models[index]?.id}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={silhouette}
            onChange={(event) => setSilhouette(event.target.checked)}
          />
          Silhouette
        </label>
        <span className="text-stone-400">
          Kit {manifest.version}: {manifest.assets.length} assets,{" "}
          {(manifest.total_bytes / 1024).toFixed(0)} KB
        </span>
      </div>

      {models.length > 0 && (
        <div className="h-[60vh] overflow-hidden rounded-lg border border-stone-800">
          <Canvas
            key={`${category}-${group}-${silhouette}`}
            camera={{ fov: 30, near: 0.1, far: 20000, position: [0, width * 0.36, width * 0.85] }}
            onCreated={({ camera }) => camera.lookAt(0, spacing * 0.08, 0)}
          >
            <color attach="background" args={[silhouette ? "#f3f1ea" : "#9fc4e0"]} />
            <hemisphereLight args={["#dfeaf5", "#6b5d4a", 1.05]} />
            <directionalLight position={[260, 420, 180]} intensity={2.1} />
            <Suspense fallback={null}>
              {row.map(({ asset, node }, index) => (
                <Model
                  key={`${asset.id}-${node ?? ""}`}
                  id={asset.id}
                  node={node}
                  x={(index - (row.length - 1) / 2) * spacing}
                  silhouette={silhouette}
                />
              ))}
            </Suspense>
          </Canvas>
        </div>
      )}
      <ol className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-300">
        {row.map(({ asset, node }, index) => (
          <li key={`${asset.id}-${node ?? ""}`}>
            {index + 1}. {node && node !== asset.nodes?.[0] ? node : asset.id}
            {!node && ` · ${asset.triangles} triangles · ${(asset.bytes / 1024).toFixed(0)} KB`}
          </li>
        ))}
      </ol>

      {sprites.length > 0 && (
        <ul className="grid grid-cols-4 gap-3 sm:grid-cols-7">
          {sprites.map((asset) => (
            <li key={asset.id} className="text-center text-xs">
              {/* eslint-disable-next-line @next/next/no-img-element -- tiny kit sprites, shown at their own size */}
              <img
                src={`${ASSET_BASE}/${asset.file}`}
                alt={asset.id}
                className="mx-auto h-16 w-16 rounded bg-stone-800"
              />
              {asset.id.replace("effect_", "")}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
