// @vitest-environment node
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { FIGURE_STYLE_BY_ERA, SETTLEMENT_BY_ERA } from "@civ/config";
import { describe, expect, it } from "vitest";
import { EFFECT_TYPES } from "./effects/registry";

const KIT = path.join(import.meta.dirname, "../../public/assets/world/v3");
const SOURCES = path.join(import.meta.dirname, "../../art-src/kaykit");

interface Asset {
  id: string;
  category: string;
  file: string;
  nodes?: string[];
  triangles?: number;
  largest_node_triangles?: number;
  largest_piece_triangles?: number;
  pixels?: number;
  bytes: number;
  gzip_bytes: number;
}

const manifest = JSON.parse(readFileSync(path.join(KIT, "manifest.json"), "utf8")) as {
  total_bytes: number;
  transferred_bytes: number;
  credits: string;
  sources: string[];
  assets: Asset[];
};
const ids = new Set(manifest.assets.map((asset) => asset.id));
const PROJECTS = [
  "granary",
  "walls",
  "aqueduct",
  "library",
  "hospital",
  "university",
  "sewers",
  "seed_vault",
  "planetary_defence",
  "ark",
];

describe("the world art kit", () => {
  it("lists a file that exists, with its true size, for every asset", () => {
    for (const asset of manifest.assets) {
      const file = path.join(KIT, asset.file);
      expect(existsSync(file), asset.file).toBe(true);
      expect(statSync(file).size, asset.file).toBe(asset.bytes);
    }
  });

  it("stores every model as a binary glTF 2.0 file that needs nothing three.js lacks", () => {
    for (const asset of manifest.assets.filter((a) => a.file.endsWith(".glb"))) {
      const head = readFileSync(path.join(KIT, asset.file)).subarray(0, 8);
      expect(head.toString("ascii", 0, 4), asset.file).toBe("glTF");
      expect(head.readUInt32LE(4), asset.file).toBe(2);
      // The JSON chunk names the extensions the file needs. three.js reads both of these itself.
      const file = readFileSync(path.join(KIT, asset.file));
      const json = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString("utf8")) as {
        extensionsRequired?: string[];
        images?: unknown[];
      };
      for (const extension of json.extensionsRequired ?? []) {
        expect(["EXT_meshopt_compression", "KHR_mesh_quantization"], asset.file).toContain(
          extension,
        );
      }
      expect(json.images ?? [], asset.file).toEqual([]);
    }
  });

  it("has all four terrains, the fog, the monument and the dead-planet ruins", () => {
    for (const terrain of ["river_valley", "coast", "mountain", "steppe"]) {
      expect(ids.has(`terrain_${terrain}`), terrain).toBe(true);
    }
    for (const id of ["fog_bank", "monument", "ruins_dead_planet", "glow"]) {
      expect(ids.has(id), id).toBe(true);
    }
  });

  it("has every settlement the mapping can ask for, in all three sizes", () => {
    for (const type of SETTLEMENT_BY_ERA) {
      for (const size of ["s", "m", "l"]) {
        expect(ids.has(`settlement_${type}_${size}`), `${type} ${size}`).toBe(true);
      }
    }
  });

  it("has all ten projects, each with four stages, a finished building and a ruin", () => {
    for (const type of PROJECTS) {
      const project = manifest.assets.find((asset) => asset.id === `project_${type}`);
      expect(project?.nodes, type).toEqual([
        "stage_1",
        "stage_2",
        "stage_3",
        "stage_4",
        "finished",
        "ruin",
      ]);
    }
  });

  it("has six people for every way of dressing an era can ask for", () => {
    for (const style of new Set(FIGURE_STYLE_BY_ERA)) {
      for (let variant = 1; variant <= 6; variant += 1) {
        expect(ids.has(`figure_${style}_${variant}`), `${style} ${variant}`).toBe(true);
      }
    }
  });

  it("has a sprite for every effect the scene knows", () => {
    for (const type of EFFECT_TYPES) expect(ids.has(`effect_${type}`), type).toBe(true);
  });

  it("splits each terrain into ground and nature, so low detail can leave the trees out", () => {
    for (const terrain of ["river_valley", "coast", "mountain", "steppe"]) {
      expect(manifest.assets.find((asset) => asset.id === `terrain_${terrain}`)?.nodes).toEqual([
        "ground",
        "nature",
      ]);
    }
  });

  it("keeps every pack piece it was built from, with the pack's licence", () => {
    expect(manifest.credits).toMatch(/KayKit/);
    expect(manifest.sources.length).toBeGreaterThan(0);
    for (const source of manifest.sources) {
      expect(existsSync(path.join(SOURCES, `${source}.gltf`)), source).toBe(true);
    }
    for (const pack of ["medieval", "city", "space", "forest"]) {
      expect(readFileSync(path.join(SOURCES, pack, "License.txt"), "utf8"), pack).toMatch(
        /Creative Commons Zero/,
      );
    }
  });

  it("stays inside every size budget", () => {
    // What a visitor downloads: the files are served compressed.
    expect(manifest.transferred_bytes).toBeLessThanOrEqual(12_000_000);
    expect(manifest.transferred_bytes).toBe(
      manifest.assets.reduce((sum, asset) => sum + asset.gzip_bytes, 0),
    );
    expect(manifest.total_bytes).toBe(manifest.assets.reduce((sum, asset) => sum + asset.bytes, 0));
    for (const asset of manifest.assets) {
      expect(asset.bytes, asset.file).toBeLessThanOrEqual(1_500_000);
      if (asset.pixels) expect(asset.pixels, asset.file).toBeLessThanOrEqual(1024);
      // A settlement is many buildings; the budget is for each one of them.
      expect(asset.largest_piece_triangles ?? 0, asset.file).toBeLessThanOrEqual(5000);
      if (asset.category === "figure") expect(asset.triangles, asset.file).toBeLessThanOrEqual(300);
    }
  });
});
