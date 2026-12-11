/**
 * Loads pieces from the KayKit packs in art-src/kaykit and turns each into a
 * Shape. Each pack colours its models from one small palette image; here that
 * colour is read once per vertex and stored on the vertex, so the finished kit
 * needs no textures at all and looks the same.
 */
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { MeshoptSimplifier } from "meshoptimizer";
import { PNG } from "pngjs";
import { Shape } from "./geometry.mjs";

export const KAYKIT = path.join(import.meta.dirname, "../../art-src/kaykit");
const io = new NodeIO();
const pieces = new Map();
const images = new Map();
/** Every source file used, for the credits in the manifest. */
export const used = new Set();

function decode(texture) {
  const key = texture.getURI() || texture.getName();
  if (!images.has(key)) images.set(key, PNG.sync.read(Buffer.from(texture.getImage())));
  return images.get(key);
}

const srgbToLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

function multiply(m, [x, y, z], w) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12] * w,
    m[1] * x + m[5] * y + m[9] * z + m[13] * w,
    m[2] * x + m[6] * y + m[10] * z + m[14] * w,
  ];
}

/**
 * A piece by its path inside art-src/kaykit, without ".gltf":
 * "medieval/buildings/blue/building_home_A_blue". Loaded once.
 */
export async function piece(name) {
  if (pieces.has(name)) return pieces.get(name).copy();
  const file = path.join(KAYKIT, `${name}.gltf`);
  readFileSync(file); // A clear error for a missing file, before the loader's.
  used.add(name);
  const doc = await io.read(file);
  const shape = new Shape();
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const nodes = [];
  scene.traverse((node) => node.getMesh() && nodes.push(node));
  for (const node of nodes) {
    const m = node.getWorldMatrix();
    for (const prim of node.getMesh().listPrimitives()) {
      const position = prim.getAttribute("POSITION");
      const normal = prim.getAttribute("NORMAL");
      const uv = prim.getAttribute("TEXCOORD_0");
      const material = prim.getMaterial();
      const factor = material?.getBaseColorFactor() ?? [1, 1, 1, 1];
      const texture = material?.getBaseColorTexture();
      const image = texture ? decode(texture) : null;
      const start = shape.vertexCount;
      const p = [];
      const n = [];
      const t = [];
      for (let i = 0; i < position.getCount(); i += 1) {
        const [x, y, z] = multiply(m, position.getElement(i, p), 1);
        shape.positions.push(x, y, z);
        const [nx, ny, nz] = normal ? multiply(m, normal.getElement(i, n), 0) : [0, 1, 0];
        const length = Math.hypot(nx, ny, nz) || 1;
        shape.normals.push(nx / length, ny / length, nz / length);
        let color = [1, 1, 1];
        if (image && uv) {
          const [u, v] = uv.getElement(i, t);
          const px = Math.min(image.width - 1, Math.floor((u - Math.floor(u)) * image.width));
          const py = Math.min(image.height - 1, Math.floor((v - Math.floor(v)) * image.height));
          const at = (py * image.width + px) * 4;
          color = [0, 1, 2].map((k) => srgbToLinear(image.data[at + k] / 255));
        }
        shape.colors.push(color[0] * factor[0], color[1] * factor[1], color[2] * factor[2]);
      }
      const indices = prim.getIndices();
      const count = indices ? indices.getCount() : position.getCount();
      for (let i = 0; i < count; i += 1)
        shape.indices.push(start + (indices ? indices.getScalar(i) : i));
    }
  }
  pieces.set(name, shape);
  return shape.copy();
}

/** The same shape with fewer triangles, for a piece over the per-model budget. */
export async function simplified(shape, targetTriangles) {
  await MeshoptSimplifier.ready;
  if (shape.triangles <= targetTriangles) return shape;
  const indices = new Uint32Array(shape.indices);
  const positions = new Float32Array(shape.positions);
  const [result] = MeshoptSimplifier.simplify(indices, positions, 3, targetTriangles * 3, 0.01, [
    "LockBorder",
  ]);
  const out = shape.copy();
  out.indices = [...result];
  return out.compact();
}
