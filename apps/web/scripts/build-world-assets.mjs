/**
 * Builds the world view's art kit: every model, sprite and the manifest.
 *
 *   pnpm --filter @civ/web assets
 *
 * The models are assembled from the KayKit packs by Kay Lousberg (CC0), kept in
 * apps/web/art-src/kaykit, plus a few things the packs do not have (campfires,
 * factories, rockets, people), made here in the same style. Each pack colours
 * its models from a small palette image; that colour is baked onto the
 * vertices, so the finished kit has no textures and every file is small.
 *
 * Rules every model follows: 1 unit = 1 metre, Y is up, the pivot is the centre
 * of the base, and the front faces +Z. A rebuild gives the same files.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import path from "node:path";
import process from "node:process";
import { Document, NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { quantize, reorder } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";
import { Shape, random, rgb, shade } from "./world-art/geometry.mjs";
import { piece, simplified, used } from "./world-art/kaykit.mjs";
import { SPRITES, soft, spritePng } from "./world-art/sprites.mjs";

// Browsers keep these files for a year without asking again (next.config.ts),
// so a file is never changed in place: any change to the kit is a new VERSION.
// CI checks it (scripts/check-art-version.sh).
const VERSION = "v3";
const OUT = path.join(import.meta.dirname, "../public/assets/world", VERSION);
const MAX_PIECE_TRIANGLES = 5000;

// ---------------------------------------------------------------------------
// Writing files, and the manifest.
// ---------------------------------------------------------------------------
const manifest = [];
await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ "meshopt.encoder": MeshoptEncoder });

/** One GLB whose nodes are the named parts. `pieces` is the largest single piece's triangle count. */
async function writeModel(id, category, parts, extra = {}) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const material = doc
    .createMaterial("kaykit")
    .setBaseColorFactor([1, 1, 1, 1])
    .setRoughnessFactor(0.8)
    .setMetallicFactor(0);
  const scene = doc.createScene(id);
  let triangles = 0;
  let largest = 0;
  for (const [name, value] of Object.entries(parts)) {
    // A part is a shape, or a shape and where its node sits: a joint, such as a
    // figure's shoulder, so the scene can turn the part about it.
    const { shape, at } = value instanceof Shape ? { shape: value, at: null } : value;
    if (shape.triangles === 0) throw new Error(`${id}: part ${name} is empty`);
    triangles += shape.triangles;
    largest = Math.max(largest, shape.triangles);
    const big = shape.vertexCount > 65535;
    const primitive = doc
      .createPrimitive()
      .setMaterial(material)
      .setIndices(
        doc
          .createAccessor()
          .setType("SCALAR")
          .setArray(big ? new Uint32Array(shape.indices) : new Uint16Array(shape.indices))
          .setBuffer(buffer),
      )
      .setAttribute(
        "POSITION",
        doc
          .createAccessor()
          .setType("VEC3")
          .setArray(new Float32Array(shape.positions))
          .setBuffer(buffer),
      )
      .setAttribute(
        "NORMAL",
        doc
          .createAccessor()
          .setType("VEC3")
          .setArray(new Float32Array(shape.normals))
          .setBuffer(buffer),
      )
      .setAttribute(
        "COLOR_0",
        doc
          .createAccessor()
          .setType("VEC4")
          .setNormalized(true)
          .setArray(
            new Uint16Array(
              Array.from({ length: shape.vertexCount * 4 }, (_, i) =>
                i % 4 === 3
                  ? 65535
                  : Math.round(
                      Math.min(1, Math.max(0, shape.colors[(i >> 2) * 3 + (i % 4)])) * 65535,
                    ),
              ),
            ),
          )
          .setBuffer(buffer),
      );
    const node = doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(primitive));
    if (at) node.setTranslation(at);
    scene.addChild(node);
  }
  // Smaller numbers, then compressed. three.js decodes both itself. People and
  // their tools are left plain: the scene draws them straight from their geometry.
  if (category !== "figure" && category !== "tool") {
    await doc.transform(
      reorder({ encoder: MeshoptEncoder }),
      quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeColor: 12 }),
    );
    doc
      .createExtension(EXTMeshoptCompression)
      .setRequired(true)
      .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  }
  const file = `${id}.glb`;
  const bytes = await io.writeBinary(doc);
  writeFileSync(path.join(OUT, file), bytes);
  manifest.push({
    id,
    category,
    file,
    nodes: Object.keys(parts),
    triangles,
    largest_node_triangles: largest,
    bytes: bytes.byteLength,
    gzip_bytes: gzipSync(bytes, { level: 9 }).byteLength,
    ...extra,
  });
}

function writeSprite(id, category, size, pixel) {
  const png = spritePng(size, pixel);
  const file = `${id}.png`;
  writeFileSync(path.join(OUT, file), png);
  manifest.push({
    id,
    category,
    file,
    pixels: size,
    bytes: png.length,
    gzip_bytes: gzipSync(png, { level: 9 }).byteLength,
  });
}

// ---------------------------------------------------------------------------
// Placing pieces.
// ---------------------------------------------------------------------------
/** How much each pack is scaled up to metres in the world. */
const PACK_SCALE = { medieval: 6, city: 5, space: 5, forest: 2.2 };
/** The biggest single piece of the current model. Each must stay inside the budget. */
let largestPiece = 0;

/** Loads a pack piece, trimmed to the budget if it is over. */
async function part(name) {
  let shape = await piece(name);
  // The packs model bevels and trims that cannot be seen from the world view's
  // distance. Detailed pieces are thinned by up to a third, without changing shape.
  if (shape.triangles > 900) shape = await simplified(shape, Math.round(shape.triangles * 0.65));
  if (shape.triangles > MAX_PIECE_TRIANGLES)
    shape = await simplified(shape, MAX_PIECE_TRIANGLES * 0.9);
  largestPiece = Math.max(largestPiece, shape.triangles);
  return shape;
}

/**
 * Adds pack pieces to `shape`: each item is [name, { x, y, z, turn, scale, color }].
 * Scale is relative to the pack's own scale.
 */
async function put(shape, items) {
  for (const [name, at = {}] of items) {
    const pack = name.split("/")[0];
    const base = PACK_SCALE[pack] ?? 1;
    const scale = Array.isArray(at.scale) ? at.scale.map((s) => s * base) : (at.scale ?? 1) * base;
    shape.add(await part(name), { ...at, scale });
  }
  return shape;
}

const M = (name) => `medieval/${name}`;
const building = (name, colour) => M(`buildings/${colour}/building_${name}_${colour}`);
const COLOURS = ["blue", "red", "green", "yellow"];

/** Makes a colour greyer and darker: for ruins. */
const weathered =
  (amount = 0.65, dark = 0.7) =>
  (r, g, b) => {
    const mean = (r + g + b) / 3;
    return [r, g, b].map((c) => (c + (mean - c) * amount) * dark);
  };

/** Turns the pack's lime grass a fresher green, leaving every other colour alone. */
const lush = (r, g, b) =>
  g > b * 1.6 && r > b * 1.4 ? [r * 0.55, g * 0.9, b * 1.15 + 0.004] : [r, g, b];

/** Makes greens dry and golden: for steppe. */
const parched = (r, g, b) => (g > r && g > b ? [g * 0.95, g * 0.78, b * 0.6 + 0.02] : [r, g, b]);

/**
 * Finds places for round things of given radii in a circle, biggest first, so
 * none overlap: a tidy, organic layout from a seed. Returns [x, z, turn] each,
 * turned to face the middle.
 */
function arrange(radii, { inner = 0, outer, seed, gap = 1 }) {
  const rand = random(seed);
  const placed = [];
  return radii.map((r) => {
    for (let n = 0; n < 4000; n += 1) {
      const t = n / 4000;
      const dist = inner + r + (outer - inner) * Math.sqrt(t) * 1.3;
      const angle = n * 2.39996 + rand() * 0.5;
      const x = Math.sin(angle) * dist;
      const z = Math.cos(angle) * dist;
      if (placed.every(([px, pz, pr]) => Math.hypot(px - x, pz - z) > pr + r + gap)) {
        placed.push([x, z, r]);
        return [x, z, Math.atan2(-x, -z) + (rand() - 0.5) * 0.4];
      }
    }
    throw new Error(`no room for a piece of radius ${r}`);
  });
}

// ---------------------------------------------------------------------------
// Things the packs do not have, in their style.
// ---------------------------------------------------------------------------
const C = {
  wood: rgb(0x9a6b47),
  woodDark: rgb(0x6e4a30),
  stone: rgb(0xb8b4ad),
  stoneDark: rgb(0x8b8781),
  brick: rgb(0xc0664a),
  brickDark: rgb(0x93483a),
  roof: rgb(0x5a5f6b),
  soot: rgb(0x47454a),
  fire: rgb(0xff8a2a),
  ember: rgb(0xffd23f),
  white: rgb(0xf2f2ee),
  orange: rgb(0xf07f2c),
  red: rgb(0xe0463a),
  steel: rgb(0xaab3bd),
  glass: rgb(0x7cc3e8),
  gold: rgb(0xf2c14e),
  grassDark: rgb(0x4f8a3a),
};

function campfire() {
  const s = new Shape();
  for (let i = 0; i < 7; i += 1) {
    const a = (i / 7) * Math.PI * 2;
    s.ball(
      Math.sin(a) * 1.3,
      0,
      Math.cos(a) * 1.3,
      0.32,
      shade(C.stoneDark, 0.9 + (i % 3) * 0.08),
      6,
    );
  }
  for (const a of [0.3, 1.9, 3.5]) {
    s.add(new Shape().box(0, 0, 0, 0.3, 0.3, 1.9, C.woodDark), { y: 0.15, turn: a });
  }
  s.drum(0, 0.2, 0, 0.75, 1.5, C.fire, 6, 0).drum(0, 0.2, 0, 0.38, 2.2, C.ember, 5, 0);
  return s;
}

/** A hide tent on poles, as people lived in before villages. */
function tent(seed) {
  const rand = random(seed);
  const hide = shade(C.wood, 1.15 + rand() * 0.2);
  const s = new Shape();
  const r = 1.5 + rand() * 0.4;
  const h = 3 + rand() * 0.6;
  s.drum(0, 0, 0, r, h, hide, 7, 0);
  // The door flap, open at the front.
  s.add(new Shape().tri([-0.45, 0, 0], [0.45, 0, 0], [0, 1.6, 0], shade(hide, 0.55)), {
    z: r * 0.93,
  });
  // Poles out of the top.
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    s.add(new Shape().box(0, 0, 0, 0.12, 1.1, 0.12, C.woodDark), {
      x: Math.sin(a) * 0.12,
      y: h - 0.5,
      z: Math.cos(a) * 0.12,
      turn: a,
    });
  }
  // A band of decoration round the middle.
  s.drum(0, h * 0.35, 0, r * 0.66, 0.18, shade(C.red, 0.85), 7, r * 0.6);
  return s;
}

function factory(seed) {
  const rand = random(seed);
  const s = new Shape();
  const w = 9 + rand() * 3;
  s.box(0, 0, 0, w, 4.6, 7, C.brick);
  for (let x = -w / 2 + 1.5; x < w / 2; x += 3) {
    s.box(x, 4.6, 0, 2.8, 0.25, 7.2, C.roof);
    s.add(
      new Shape().quad([-1.4, 0, 3.5], [1.4, 0, 3.5], [1.4, 1.6, -3.5], [-1.4, 1.6, -3.5], C.roof),
      { x, y: 4.85 },
    );
    s.box(x + 1.3, 4.85, 0, 0.2, 1.6, 7, C.glass);
  }
  for (let i = 0; i < 2 + Math.floor(rand() * 2); i += 1) {
    const x = -w / 2 + 1.2 + i * 2.2;
    s.drum(x, 0, -4.2, 0.75, 10 + rand() * 5, C.brickDark, 8, 0.6).drum(
      x,
      10.5,
      -4.2,
      0.85,
      0.6,
      C.soot,
      8,
    );
  }
  for (let x = -w / 2 + 1; x < w / 2; x += 2) s.box(x, 1.4, 3.55, 1.1, 1.6, 0.1, C.glass);
  s.box(0, 0, 3.6, 2, 2.8, 0.2, C.woodDark);
  return s;
}

function rocket(height) {
  const s = new Shape();
  const r = height * 0.075;
  s.drum(0, 0, 0, r, height * 0.62, C.white, 10);
  s.drum(0, height * 0.62, 0, r, height * 0.12, C.orange, 10, r * 0.85);
  s.drum(0, height * 0.74, 0, r * 0.85, height * 0.26, C.white, 10, 0);
  s.drum(0, height * 0.3, 0, r * 1.01, height * 0.05, C.red, 10);
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    s.add(new Shape().box(0, 0, 0, r * 0.25, height * 0.2, r * 1.3, C.red), {
      x: Math.sin(a) * r * 1.2,
      z: Math.cos(a) * r * 1.2,
      turn: a,
    });
  }
  for (let i = 0; i < 3; i += 1)
    s.ball(0, height * (0.45 + i * 0.07), r * 0.95, r * 0.14, C.glass, 6);
  return s;
}

function dish() {
  const s = new Shape();
  s.drum(0, 0, 0, 0.6, 3.2, C.steel, 8);
  const bowl = new Shape()
    .drum(0, 0, 0, 0.4, 1.6, C.white, 12, 3.4)
    .drum(0, 1.6, 0, 3.4, 0.2, C.steel, 12);
  bowl.drum(0, 0, 0, 0.15, 3.2, C.steel, 6).ball(0, 3.1, 0, 0.35, C.red, 6);
  s.add(bowl, { y: 3, turn: 0.4 });
  return s;
}

function obelisk() {
  return new Shape()
    .box(0, 0, 0, 9, 0.8, 9, C.stoneDark)
    .box(0, 0.8, 0, 6.6, 0.8, 6.6, C.stone)
    .box(0, 1.6, 0, 4, 1.4, 4, C.stoneDark)
    .drum(0, 3, 0, 1.4, 12, C.stone, 4, 0.85)
    .drum(0, 15, 0, 0.85, 1.8, C.gold, 4, 0);
}

// ---------------------------------------------------------------------------
// Terrain: one 200 m square per terrain type, made of KayKit hex tiles. The
// hexes are sized so that a whole number of them spans the square in both
// directions, so neighbouring regions join with no seam. The middle is level
// grass at y = 1 and kept clear for the settlement.
// ---------------------------------------------------------------------------
export const TILE = 200;
const COLUMNS = 10;
const ROWS = 12;
const HEX_X = TILE / COLUMNS / 2; // a hex piece is 2 wide
const HEX_Z = TILE / ROWS / 1.7320508; // rows of a pointy-top hex are 1.732 apart
const HEX_Y = 10;
const CLEAR = 70;

/** The centre of a hex. Odd rows sit half a hex to the right, as hex grids do. */
function hexCentre(row, column) {
  const x = -TILE / 2 + (column + 0.5) * (TILE / COLUMNS) + (row % 2 ? TILE / COLUMNS / 2 : 0);
  const z = -TILE / 2 + (row + 0.5) * (TILE / ROWS);
  return [x, z];
}

async function terrain(kind) {
  const rand = random({ river_valley: 11, coast: 23, mountain: 37, steppe: 53 }[kind]);
  const ground = new Shape();
  const nature = new Shape();
  const hex = [HEX_X, HEX_Y, HEX_Z];
  const onHex = (x, z, items) =>
    put(
      nature,
      items.map(([name, at = {}]) => [name, { x, z, y: 1, ...at }]),
    );

  for (let row = 0; row < ROWS; row += 1) {
    for (let column = 0; column < COLUMNS; column += 1) {
      const [x, z] = hexCentre(row, column);
      const clear = Math.hypot(x, z) < CLEAR;
      let tile = "tiles/base/hex_grass";
      if (kind === "river_valley" && row === 1) tile = "tiles/rivers/hex_river_A";
      if (kind === "coast" && row === ROWS - 2) tile = "tiles/coast/hex_coast_B";
      if (kind === "coast" && row === ROWS - 1) tile = "tiles/base/hex_water";
      const shape = (await part(M(tile))).recolor(kind === "steppe" ? parched : lush);
      ground.add(shape, { x, y: 1, z, scale: hex });
      if (clear) continue;

      const roll = rand();
      const turn = Math.floor(rand() * 6) * (Math.PI / 3);
      const edge = row === 0 || row === ROWS - 1 || column === 0 || column === COLUMNS - 1;
      if (tile.includes("river")) {
        if (roll < 0.5)
          await onHex(x + (rand() - 0.5) * 8, z + (rand() - 0.5) * 6, [
            [M("decoration/nature/waterlily_A"), { scale: 8 / 6 }],
          ]);
        continue;
      }
      if (tile.includes("water")) continue;
      if (tile.includes("coast")) {
        if (roll < 0.3)
          await onHex(x - 4, z - 4, [
            [M("decoration/nature/rock_single_E"), { scale: 9 / 6, turn }],
          ]);
        continue;
      }

      if (kind === "mountain") {
        if (edge || roll < 0.25) {
          const peak = ["A", "B", "C"][Math.floor(rand() * 3)];
          const dress = rand() < 0.5 ? "_grass_trees" : rand() < 0.5 ? "_grass" : "";
          await onHex(x, z, [
            [
              M(`decoration/nature/mountain_${peak}${dress}`),
              { scale: [HEX_X / 6, HEX_Y / 6, HEX_Z / 6], turn },
            ],
          ]);
        } else if (roll < 0.55) {
          await onHex(x, z, [
            [
              M(`decoration/nature/hills_${["A", "B", "C"][Math.floor(rand() * 3)]}_trees`),
              { scale: [HEX_X / 6, HEX_Y / 6, HEX_Z / 6], turn },
            ],
          ]);
        } else if (roll < 0.8) {
          await onHex(x + (rand() - 0.5) * 8, z + (rand() - 0.5) * 8, [
            [`forest/Tree_4_${["A", "B"][Math.floor(rand() * 2)]}_Color1`, { turn: rand() * 6 }],
          ]);
        }
        continue;
      }

      if (kind === "steppe") {
        if (roll < 0.22) {
          await onHex(x, z, [
            [
              M(`decoration/nature/hill_single_${["A", "B", "C"][Math.floor(rand() * 3)]}`),
              { scale: [HEX_X / 6, HEX_Y / 6, HEX_Z / 6], turn, color: [235, 205, 150] },
            ],
          ]);
        } else if (roll < 0.36) {
          await onHex(x + (rand() - 0.5) * 8, z + (rand() - 0.5) * 8, [
            [
              `forest/Tree_Bare_${1 + Math.floor(rand() * 2)}_${["A", "B"][Math.floor(rand() * 2)]}_Color1`,
              { turn: rand() * 6 },
            ],
          ]);
        } else if (roll < 0.6) {
          await onHex(x + (rand() - 0.5) * 9, z + (rand() - 0.5) * 9, [
            [
              `forest/Rock_1_${"ABCDEF"[Math.floor(rand() * 6)]}_Color1`,
              { scale: 1.4, turn: rand() * 6 },
            ],
          ]);
        }
        if (rand() < 0.5) {
          await onHex(x + (rand() - 0.5) * 12, z + (rand() - 0.5) * 12, [
            [
              `forest/Grass_2_${"ABCD"[Math.floor(rand() * 4)]}_Color1`,
              { scale: 1.6, turn: rand() * 6, color: [240, 200, 120] },
            ],
          ]);
        }
        continue;
      }

      // River valleys and coasts: green, wooded, a few rocks.
      if (roll < (kind === "river_valley" ? 0.45 : 0.3)) {
        const clump = ["trees_A_small", "trees_A_medium", "trees_B_small", "trees_B_medium"][
          Math.floor(rand() * 4)
        ];
        await onHex(x, z, [
          [M(`decoration/nature/${clump}`), { scale: [HEX_X / 6, HEX_Y / 6, HEX_Z / 6], turn }],
        ]);
      } else if (roll < 0.7) {
        const tree = ["Tree_1_A", "Tree_1_B", "Tree_2_A", "Tree_2_B", "Tree_3_A"][
          Math.floor(rand() * 5)
        ];
        await onHex(x + (rand() - 0.5) * 9, z + (rand() - 0.5) * 9, [
          [`forest/${tree}_Color1`, { turn: rand() * 6 }],
        ]);
        if (rand() < 0.6) {
          await onHex(x + (rand() - 0.5) * 12, z + (rand() - 0.5) * 12, [
            [
              `forest/Bush_1_${"ABCDEFG"[Math.floor(rand() * 7)]}_Color1`,
              { scale: 4, turn: rand() * 6 },
            ],
          ]);
        }
      } else if (roll < 0.85) {
        await onHex(x + (rand() - 0.5) * 9, z + (rand() - 0.5) * 9, [
          [
            `forest/Rock_1_${"ABCDEFGH"[Math.floor(rand() * 8)]}_Color1`,
            { scale: 1.3, turn: rand() * 6 },
          ],
        ]);
      }
    }
  }
  return { ground, nature: kind === "steppe" ? nature : nature.recolor(lush) };
}

async function fogBank() {
  const fog = new Shape();
  const rand = random(71);
  // Clouds on a loose grid, so they cover the square evenly with no hard edge.
  const step = TILE / 6;
  for (let i = 0; i < 6; i += 1) {
    for (let j = 0; j < 6; j += 1) {
      const big = rand() < 0.7;
      await put(fog, [
        [
          M(`decoration/nature/cloud_${big ? "big" : "small"}`),
          {
            x: -TILE / 2 + (i + 0.5) * step + (rand() - 0.5) * step * 0.5,
            z: -TILE / 2 + (j + 0.5) * step + (rand() - 0.5) * step * 0.5,
            y: 6 + rand() * 7,
            turn: rand() * 6,
            scale: 2.1 + rand() * 0.9,
          },
        ],
      ]);
    }
  }
  return fog;
}

// ---------------------------------------------------------------------------
// Settlements: eight stages, each in three sizes. Radii before the scene's 1.5x.
// ---------------------------------------------------------------------------
const SIZES = { s: 0, m: 1, l: 2 };
const SETTLEMENT_RADIUS = [12, 20, 30];

async function settlement(type, size) {
  const n = SIZES[size];
  const outer = SETTLEMENT_RADIUS[n];
  const seed = type.length * 97 + n * 13;
  const rand = random(seed);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const s = new Shape();
  /** Places [name, radius, extra] items around the middle. */
  const ring = async (items, options) => {
    const spots = arrange(
      items.map(([, r]) => r),
      { outer, seed, ...options },
    );
    await put(
      s,
      items.map(([name, , at = {}], i) => [
        name,
        { x: spots[i][0], z: spots[i][1], turn: spots[i][2], ...at },
      ]),
    );
  };

  if (type === "campfire") {
    s.add(campfire());
    const tents = [3, 6, 10][n];
    const spots = arrange(Array(tents).fill(2.3), {
      inner: 3.5,
      outer: outer * 0.8,
      seed,
      gap: 1.6,
    });
    spots.forEach(([x, z, turn], i) => s.add(tent(seed + i), { x, z, turn }));
    const items = [
      [M("decoration/props/resource_lumber"), 2.4],
      [M("decoration/props/sack"), 0.8],
    ];
    if (n > 0)
      items.push(
        [M("decoration/props/crate_open"), 1.2],
        [M("decoration/nature/trees_A_cut"), 4.5],
        [M("decoration/props/barrel"), 0.8],
      );
    if (n > 1)
      items.push(
        [M("decoration/props/wheelbarrow"), 1.6],
        [M("decoration/nature/trees_B_cut"), 4.5],
        [M("decoration/props/resource_stone"), 1.6],
      );
    const extras = arrange(
      items.map(([, r]) => r),
      { inner: outer * 0.45, outer, seed: seed + 5, gap: 1 },
    );
    await put(
      s,
      items.map(([name], i) => [name, { x: extras[i][0], z: extras[i][1], turn: extras[i][2] }]),
    );
  } else if (type === "village") {
    const homes = [4, 9, 15][n];
    const items = [[building("well", "blue"), 2.2]];
    for (let i = 0; i < homes; i += 1) {
      items.push([
        building(rand() < 0.6 ? "home_A" : "home_B", pick(COLOURS)),
        rand() < 0.6 ? 2.8 : 3.3,
      ]);
    }
    for (let i = 0; i < [1, 2, 4][n]; i += 1)
      items.push([M("buildings/neutral/building_grain"), 6]);
    if (n > 0)
      items.push(
        [building("windmill", pick(COLOURS)), 3.8],
        [M("decoration/props/resource_lumber"), 2.2],
      );
    if (n > 1)
      items.push([building("market", "yellow"), 5], [building("lumbermill", "green"), 4.4]);
    await ring(items, { gap: 1.2 });
  } else if (type === "walled_town" || type === "city") {
    const city = type === "city";
    const items = [];
    if (city) items.push([building("castle", "blue"), 8]);
    else items.push([building("church", pick(COLOURS)), 3.6]);
    const count = city ? [6, 13, 22][n] : [5, 11, 18][n];
    const kinds = city
      ? ["home_B", "home_B", "tavern", "market", "blacksmith", "church", "tower_A", "barracks"]
      : ["home_A", "home_B", "home_B", "tavern", "blacksmith", "market"];
    for (let i = 0; i < count; i += 1) {
      const kind = pick(kinds);
      const big = ["market", "barracks"].includes(kind)
        ? 5
        : ["tavern", "blacksmith", "church"].includes(kind)
          ? 3.8
          : 3.2;
      items.push([building(kind, pick(COLOURS)), big]);
    }
    await ring(items, { gap: 0.8 });
    // The wall: straight sections around the edge, towers at every other join, a gate at the front.
    const wallR = outer + 3;
    const sections = Math.max(8, Math.round((Math.PI * 2 * wallR) / 12));
    for (let i = 0; i < sections; i += 1) {
      const a = ((i + 0.5) / sections) * Math.PI * 2;
      const length = (Math.PI * 2 * wallR) / sections;
      await put(s, [
        [
          M(i === 0 ? "buildings/neutral/wall_straight_gate" : "buildings/neutral/wall_straight"),
          {
            x: Math.sin(a) * wallR,
            z: Math.cos(a) * wallR,
            turn: a,
            scale: [length / 12, city ? 1.3 : 1, 1],
          },
        ],
      ]);
      if (i % 2 === 1 || (city && i % 2 === 0 && i > 0)) {
        const b = ((i + 1) / sections) * Math.PI * 2;
        await put(s, [
          [
            building(city && i % 4 === 1 ? "tower_A" : "tower_base", "blue"),
            {
              x: Math.sin(b) * wallR,
              z: Math.cos(b) * wallR,
              turn: b,
              scale: city ? 1.1 : 0.8,
            },
          ],
        ]);
      }
    }
  } else if (type === "factory_town") {
    const spots = arrange([...Array([3, 6, 10][n]).fill(6.6), ...Array([1, 2, 4][n]).fill(7.6)], {
      outer,
      seed,
      gap: 1.5,
    });
    let i = 0;
    for (const [x, z, turn] of spots) {
      if (i < [3, 6, 10][n]) {
        await put(s, [
          [
            `city/building_${pick(["A", "B", "E", "F"])}`,
            { x, z, turn: Math.round(turn / (Math.PI / 2)) * (Math.PI / 2) },
          ],
        ]);
      } else {
        s.add(factory(seed + i), { x, z, turn: Math.round(turn / (Math.PI / 2)) * (Math.PI / 2) });
      }
      i += 1;
    }
    await put(s, [["city/watertower", { x: 0, z: 0, scale: 1.6 }]]);
    for (let j = 0; j < [2, 3, 5][n]; j += 1) {
      const a = rand() * Math.PI * 2;
      await put(s, [
        [
          "city/streetlight",
          { x: Math.sin(a) * outer * 0.5, z: Math.cos(a) * outer * 0.5, turn: a },
        ],
      ]);
    }
  } else if (type === "skyline") {
    // Roads in a cross, towers in the four quarters.
    for (let k = -Math.ceil(outer / 10); k <= Math.ceil(outer / 10); k += 1) {
      await put(s, [
        ["city/road_straight", { x: k * 10, z: 0, turn: Math.PI / 2 }],
        ["city/road_straight", { x: 0, z: k * 10 }],
      ]);
    }
    await put(s, [["city/road_junction", { x: 0, z: 0.02, y: 0.02 }]]);
    const towers = [5, 10, 18][n];
    const spots = arrange(Array(towers).fill(7.2), { inner: 5, outer, seed, gap: 1.2 });
    for (const [x, z] of spots) {
      if (Math.abs(x) < 7 || Math.abs(z) < 7) continue;
      const floors = 1 + Math.floor(rand() * (2 + n * 1.5));
      const kind = pick(["C", "D", "G", "H"]);
      const turn = Math.round(rand() * 3) * (Math.PI / 2);
      await put(s, [[`city/building_${kind}`, { x, z, turn }]]);
      for (let f = 0; f < floors; f += 1) {
        await put(s, [[`city/building_${kind}_withoutBase`, { x, z, turn, y: 14.6 + f * 14.4 }]]);
      }
    }
    for (let j = 0; j < [1, 2, 4][n]; j += 1) {
      await put(s, [
        [`city/car_${pick(["sedan", "taxi", "hatchback"])}`, { x: 2.5, z: (j - 1.5) * 9, turn: 0 }],
      ]);
    }
    for (let j = 0; j < [4, 6, 10][n]; j += 1) {
      await put(s, [
        [
          "city/streetlight",
          { x: j % 2 ? 5.6 : -5.6, z: (j - 5) * 6.5, turn: j % 2 ? Math.PI : 0 },
        ],
      ]);
    }
  } else if (type === "launch_site") {
    await put(s, [["space/landingpad_large", { scale: 1.6 }]]);
    s.add(rocket(24), { y: 2.5 * 1.6 });
    await put(s, [
      ["space/structure_tall", { x: 7.5, z: 0, scale: [0.5, 1.4, 0.5] }],
      ["space/structure_tall", { x: 7.5, z: 0, y: 14, scale: [0.5, 0.6, 0.5] }],
    ]);
    const items = [
      ["space/basemodule_garage", 6],
      ["space/basemodule_A", 6],
      ["space/cargo_A_stacked", 2.8],
    ];
    if (n > 0)
      items.push(
        ["space/landingpad_small", 5.2],
        ["space/basemodule_C", 6],
        ["space/spacetruck_large", 2.8],
        ["space/cargodepot_A", 5.4],
      );
    if (n > 1)
      items.push(
        ["space/basemodule_E", 6],
        ["space/windturbine_tall", 4],
        ["space/cargo_B_stacked", 2.8],
        ["space/lander_A", 4],
        ["space/containers_A", 1.6],
      );
    await ring(items, { inner: 11, gap: 1 });
  } else if (type === "colony") {
    await put(s, [
      ["space/basemodule_E", { scale: 1.2 }],
      ["space/roofmodule_solarpanels", { y: 5 * 1.2 * 1.65, scale: 1.2 }],
    ]);
    const items = [];
    for (let i = 0; i < [3, 7, 12][n]; i += 1)
      items.push([`space/basemodule_${pick(["A", "B", "C", "D"])}`, 6]);
    items.push(["space/solarpanel", 2.4], ["space/windturbine_low", 3]);
    if (n > 0)
      items.push(
        ["space/landingpad_small", 5],
        ["space/drill_structure", 4.6],
        ["space/containers_B", 1.6],
      );
    if (n > 1)
      items.push(
        ["space/lander_B", 3.8],
        ["space/spacetruck", 2.4],
        ["space/solarpanel", 2.4],
        ["space/windturbine_tall", 4],
      );
    await ring(items, { inner: 7, gap: 1.2 });
  }
  return s;
}

// ---------------------------------------------------------------------------
// Projects: ten buildings on a 16 m square. Each has four construction stages,
// the finished building and its ruin, all on the same footprint and pivot.
// ---------------------------------------------------------------------------
const FOOTPRINT = 16;

/** The finished building of each project. */
const PROJECTS = {
  granary: [
    [building("windmill", "yellow"), { x: -3, z: -2, scale: 1.2 }],
    [M("buildings/neutral/building_grain"), { x: 3.5, z: 2, scale: 0.6 }],
    [M("decoration/props/sack"), { x: 0, z: 5 }],
    [M("decoration/props/sack"), { x: 1, z: 5.4, turn: 1 }],
    [M("decoration/props/barrel"), { x: -5, z: 5 }],
    [M("decoration/props/crate_A_big"), { x: -6, z: 3.6 }],
  ],
  walls: [
    [M("buildings/neutral/wall_straight_gate"), { x: 0, z: 2, scale: [0.95, 1.3, 1] }],
    [building("tower_A", "red"), { x: -6.2, z: 2, scale: 1.05 }],
    [building("tower_A", "red"), { x: 6.2, z: 2, scale: 1.05 }],
    [M("decoration/props/flag_red"), { x: 0, z: 2.4, y: 8 }],
  ],
  aqueduct: [
    [
      M("buildings/neutral/building_bridge_A"),
      { x: -3.6, z: 0, y: 6, turn: Math.PI / 2, scale: [1, 1.2, 0.85] },
    ],
    [
      M("buildings/neutral/building_bridge_A"),
      { x: 3.6, z: 0, y: 6, turn: Math.PI / 2, scale: [1, 1.2, 0.85] },
    ],
    [building("watermill", "blue"), { x: 0, z: 5.2, scale: 0.8 }],
    [building("well", "blue"), { x: -5.5, z: 5.2 }],
  ],
  library: [
    [building("church", "green"), { x: 0, z: -1, scale: 1.45 }],
    [M("decoration/props/crate_long_A"), { x: 4.5, z: 5 }],
    [M("decoration/props/crate_long_B"), { x: -4.5, z: 5, turn: 0.3 }],
    [M("decoration/props/bucket_empty"), { x: 5.8, z: 3.5 }],
  ],
  hospital: [
    ["city/building_E", { x: 0, z: -1, scale: 1.25 }],
    ["city/bench", { x: -4, z: 6.5 }],
    ["city/bench", { x: 4, z: 6.5 }],
    ["city/streetlight", { x: 7, z: 6.5 }],
  ],
  university: [
    [building("tower_B", "yellow"), { x: 0, z: -2, scale: 1.25 }],
    [building("home_B", "yellow"), { x: -5.2, z: 0.5, scale: 1.25, turn: 0.4 }],
    [building("home_B", "yellow"), { x: 5.2, z: 0.5, scale: 1.25, turn: -0.4 }],
    ["forest/Tree_2_A_Color1", { x: -5.5, z: 6.2 }],
    ["forest/Tree_2_A_Color1", { x: 5.5, z: 6.2 }],
  ],
  sewers: [
    ["city/base", { x: 0, z: 0, scale: 1.55 }],
    ["space/tunnel_straight_A", { x: -2, z: 3, y: 0, scale: [1.6, 1.4, 1.4] }],
    ["space/tunnel_straight_B", { x: 3, z: -3, turn: Math.PI / 2, scale: [1.4, 1.4, 1.4] }],
    ["city/watertower", { x: 4.5, z: 3.8, scale: 1.4 }],
    ["city/dumpster", { x: -5.5, z: -5 }],
  ],
  seed_vault: [
    [M("decoration/nature/mountain_B"), { x: 0, z: -2.5, scale: [1.45, 1.3, 1.05] }],
    ["space/tunnel_straight_A", { x: 0, z: 4.2, y: 0, turn: Math.PI / 2, scale: [1.2, 1.4, 1.4] }],
    ["space/lights", { x: -5, z: 5.5 }],
    ["space/cargo_A_stacked", { x: 5, z: 5 }],
  ],
  planetary_defence: [
    ["space/landingpad_large", { x: 0, z: 0, scale: 1.25 }],
    ["space/structure_low", { x: 0, z: 0, y: 3.1, scale: 0.8 }],
    ["space/lights", { x: 5.5, z: 5.5 }],
    ["space/lights", { x: -5.5, z: 5.5 }],
  ],
  ark: [
    ["space/landingpad_large", { x: 0, z: 0, scale: 1.25 }],
    ["space/structure_tall", { x: 5, z: 0, y: 3.1, scale: [0.45, 1.5, 0.45] }],
    ["space/cargo_B_stacked", { x: -5.5, z: 5 }],
  ],
};

/** Shapes made in code that complete some projects. */
const PROJECT_EXTRAS = {
  hospital: () => new Shape().box(0, 0, 0, 3.2, 1, 0.3, C.red).box(0, -1.1, 0, 1, 3.2, 0.3, C.red),
  planetary_defence: () => dish(),
  ark: () => rocket(22),
};
const EXTRA_AT = {
  hospital: { y: 14.5, z: 4.3 },
  planetary_defence: { y: 3.1 + 5 * 0.8 },
  ark: { y: 3.1 },
};
const SPACE_PROJECTS = new Set(["seed_vault", "planetary_defence", "ark", "sewers"]);

async function projectParts(id) {
  const finished = await put(new Shape(), PROJECTS[id]);
  if (PROJECT_EXTRAS[id]) finished.add(PROJECT_EXTRAS[id](), EXTRA_AT[id]);
  const { max } = finished.bounds();
  const height = max[1];
  const space = SPACE_PROJECTS.has(id);

  const ground = () =>
    put(
      new Shape(),
      space
        ? [["space/landingpad_large", { scale: [1.25, 0.4, 1.25] }]]
        : [[M("buildings/neutral/building_dirt"), { scale: [1.35, 1, 1.2] }]],
    );
  const lowerPart = (share) => finished.filter((_x, y) => y <= height * share);
  /** Poles and planks round the footprint, up to `top`: timber, or steel in the space age. */
  const scaffold = (shape, top) => {
    const pole = space ? C.steel : C.wood;
    const plank = space ? shade(C.steel, 0.8) : C.woodDark;
    const edge = FOOTPRINT / 2 - 0.6;
    for (const [x, z] of [
      [-edge, -edge],
      [edge, -edge],
      [-edge, edge],
      [edge, edge],
      [0, -edge],
      [0, edge],
    ]) {
      shape.box(x, 0, z, 0.3, top, 0.3, pole);
    }
    for (let y = 2.8; y < top; y += 3) {
      shape
        .box(0, y, edge, FOOTPRINT - 1, 0.2, 0.6, plank)
        .box(0, y, -edge, FOOTPRINT - 1, 0.2, 0.6, plank);
      shape
        .box(edge, y, 0, 0.6, 0.2, FOOTPRINT - 1, plank)
        .box(-edge, y, 0, 0.6, 0.2, FOOTPRINT - 1, plank);
    }
    return shape;
  };

  const parts = {};
  const one = await ground();
  await put(
    one,
    space
      ? [
          ["space/cargo_A", { x: -4, z: 4 }],
          ["space/cargo_B", { x: -2.8, z: 4.4 }],
          ["space/containers_A", { x: 4, z: 4 }],
          ["space/spacetruck", { x: 4, z: -3, turn: 1 }],
        ]
      : [
          [M("buildings/neutral/building_stage_A"), { scale: 1.3 }],
          [M("decoration/props/resource_lumber"), { x: 4.5, z: 5 }],
          [M("decoration/props/resource_stone"), { x: -5, z: 5 }],
        ],
  );
  parts.stage_1 = one;

  const two = await ground();
  if (space) scaffold(two.add(lowerPart(0.4)), height * 0.45);
  else
    await put(two, [
      [M("buildings/neutral/building_stage_B"), { scale: 1.3 }],
      [M("decoration/props/resource_lumber"), { x: 4.5, z: 5 }],
    ]);
  await put(two, [[M("decoration/props/ladder"), { x: -5.5, z: 5.5, turn: 0.4 }]]);
  parts.stage_2 = two;

  const three = await ground();
  if (space) scaffold(three.add(lowerPart(0.65)), height * 0.7);
  else
    await put(three, [
      [M("buildings/neutral/building_stage_C"), { scale: 1.3 }],
      [M("buildings/neutral/building_scaffolding"), { scale: 0.9 }],
    ]);
  parts.stage_3 = three;

  const four = await ground();
  parts.stage_4 = scaffold(four.add(lowerPart(0.85)), height * 0.88);

  parts.finished = finished;

  const ruin = await ground();
  ruin.add(lowerPart(0.38).recolor(weathered()));
  await put(ruin, [
    [M("buildings/neutral/building_destroyed"), { x: 2, z: 2, scale: 0.8 }],
    [M("decoration/props/resource_stone"), { x: -4.5, z: 4.5, color: [170, 165, 160] }],
    ["forest/Rock_1_B_Color1", { x: 5, z: -4.5, scale: 1.4 }],
    ["forest/Grass_1_A_Color1", { x: -5, z: -4, scale: 3 }],
  ]);
  parts.ruin = ruin;
  return parts;
}

// ---------------------------------------------------------------------------
// People: chunky, round-headed, dressed for their era. 1.7 m tall before the
// scene's 1.5x. The scene tints each instance, so colours stay fairly light.
// ---------------------------------------------------------------------------
const SKIN = [
  rgb(0xf6cfae),
  rgb(0xe8b48c),
  rgb(0xc98d63),
  rgb(0x9a6440),
  rgb(0x6f4329),
  rgb(0xf3d6bd),
];
const HAIR = [
  rgb(0x3b2a20),
  rgb(0x6b4428),
  rgb(0xd9a441),
  rgb(0x2a2a2e),
  rgb(0xa1462a),
  rgb(0x8a8a8a),
];

export const FIGURE_STYLES = {
  stone: {
    tops: [0x9a6b47, 0x8b5e34, 0xb08354, 0x7a5a3c, 0xa67c52, 0x6e4a30],
    legs: 0x6e4a30,
    fur: true,
  },
  ancient: {
    tops: [0xece4d2, 0xd8c7a3, 0xc9a66b, 0xb35a3c, 0xe8dcc0, 0x7c8f5a],
    legs: 0x9a6b47,
    belt: 0x6e4a30,
  },
  medieval: {
    tops: [0x3f7fbf, 0xc0463a, 0x4f8f4a, 0xd9a441, 0x7a4f9a, 0x8b5e34],
    legs: 0x5a4636,
    hood: true,
  },
  industrial: {
    tops: [0x4a5a72, 0x6b5a4a, 0x7a3a32, 0x3f4f3f, 0x8a7a5a, 0x5a5a62],
    legs: 0x3b3b42,
    cap: 0x3b3b42,
  },
  modern: { tops: [0xf2f2ee, 0x3fa7d6, 0xf07f2c, 0x2f3b52, 0xe0463a, 0x5bbf73], legs: 0x2f3b52 },
  space: {
    tops: [0xf2f2ee, 0xf2f2ee, 0xe9eef2, 0xf2f2ee, 0xe9eef2, 0xf2f2ee],
    legs: 0xd5dbe0,
    suit: [0xf07f2c, 0x3fa7d6, 0xe0463a, 0x5bbf73, 0xf2c14e, 0x7a4f9a],
  },
};

/** Where a figure's hips are, and how long its legs: the scene seats people on these. */
export const HIP = { x: 0.13, y: 0.42, z: 0.02 };

/**
 * A person, in five parts: the body, and two arms and two legs jointed at the
 * shoulder and the hip. Each limb's node sits at its joint, so the scene can
 * swing it to walk, dig, hammer or sit.
 */
function person(style, variant) {
  const look = FIGURE_STYLES[style];
  const s = new Shape();
  const skin = SKIN[variant];
  const top = rgb(look.tops[variant]);
  const legs = rgb(look.legs);
  const build = [1, 0.94, 1.06, 0.97, 1.03, 0.9][variant];
  const leg = () => new Shape().box(0, -HIP.y, 0, 0.2, HIP.y, 0.24, legs);
  const arm = () => new Shape().box(0, -0.38, 0, 0.13, 0.4, 0.14, top);
  const limbs = {
    arm_l: { shape: arm(), at: [-0.33 * build, 0.86, 0] },
    arm_r: { shape: arm(), at: [0.33 * build, 0.86, 0] },
    leg_l: { shape: leg(), at: [-HIP.x, HIP.y, HIP.z] },
    leg_r: { shape: leg(), at: [HIP.x, HIP.y, HIP.z] },
  };
  // Body: a rounded drum.
  s.drum(0, 0.38, 0, 0.3 * build, 0.5, top, 7, 0.24 * build);
  // Head: big and round.
  s.ball(0, 0.86, 0, 0.3, skin, 7);
  // Eyes.
  s.box(-0.1, 1.17, 0.27, 0.05, 0.08, 0.04, rgb(0x2a2a2e)).box(
    0.1,
    1.17,
    0.27,
    0.05,
    0.08,
    0.04,
    rgb(0x2a2a2e),
  );
  const hair = HAIR[variant];
  if (look.fur) {
    s.drum(0, 0.74, 0, 0.32 * build, 0.16, shade(top, 0.8), 7, 0.28);
    s.dome(0, 1.2, -0.02, 0.29, hair, 6, 2);
  } else if (look.hood) {
    s.dome(0, 1.08, -0.03, 0.34, variant % 2 ? top : shade(top, 0.8), 7, 2);
  } else if (look.cap) {
    s.drum(0, 1.32, 0, 0.29, 0.12, rgb(look.cap), 7).box(
      0,
      1.32,
      0.22,
      0.34,
      0.04,
      0.18,
      rgb(look.cap),
    );
  } else if (look.suit) {
    s.ball(0, 0.82, 0, 0.36, rgb(0xeef3f6), 7);
    s.box(0, 1.08, 0.3, 0.42, 0.22, 0.06, rgb(0x3a4a5a));
    s.box(0, 0.5, -0.3, 0.36, 0.42, 0.18, rgb(look.suit[variant]));
  } else {
    s.dome(0, 1.22, -0.02, 0.29, hair, 6, 2);
  }
  if (look.belt) s.drum(0, 0.52, 0, 0.29 * build, 0.07, rgb(look.belt), 7);
  return { body: s, ...limbs };
}

/**
 * What people carry for their work, one node each. A hand tool is drawn with
 * the grip at the origin and the arm's line running down -y, as if held in a
 * hanging hand; the scene puts it in the hand wherever the arm swings. Things
 * worn on the body (a pack, a bundle, a plank on the shoulder) are drawn where
 * they sit on a standing figure.
 */
function tools() {
  const wood = rgb(0x8b5e34);
  const darkWood = rgb(0x6e4a30);
  const stone = rgb(0x8a8a8a);
  const cloth = rgb(0xc9a66b);
  const grain = rgb(0xe0b84a);
  const parchment = rgb(0xece4d2);
  return {
    // Digging hoe: a long handle with a stone blade.
    hoe: new Shape()
      .box(0, -0.75, 0, 0.05, 0.95, 0.05, wood)
      .box(0, -0.8, 0.08, 0.2, 0.07, 0.2, stone),
    // Hammer: a short handle and a heavy head.
    hammer: new Shape()
      .box(0, -0.32, 0, 0.05, 0.4, 0.05, wood)
      .box(0, -0.4, 0, 0.11, 0.11, 0.26, stone),
    // Walking staff, as tall as its owner.
    staff: new Shape()
      .box(0, -0.85, 0, 0.06, 1.45, 0.06, darkWood)
      .box(0, 0.6, 0, 0.09, 0.08, 0.09, darkWood),
    // A basket of the harvest, carried home in the left hand.
    basket: new Shape()
      .drum(0, -0.34, 0, 0.17, 0.24, wood, 7, 0.21)
      .ball(-0.05, -0.12, 0.03, 0.08, grain, 5)
      .ball(0.06, -0.12, -0.03, 0.08, grain, 5)
      .box(0, -0.12, 0, 0.03, 0.14, 0.03, darkWood),
    // A scroll to learn from, held open.
    scroll: new Shape()
      .box(0.12, -0.06, 0.1, 0.34, 0.03, 0.24, parchment)
      .box(-0.05, -0.06, 0.1, 0.05, 0.06, 0.26, wood)
      .box(0.29, -0.06, 0.1, 0.05, 0.06, 0.26, wood),
    // A bowl of food by the fire.
    bowl: new Shape()
      .drum(0, -0.08, 0.06, 0.1, 0.08, wood, 7, 0.13)
      .ball(0, -0.01, 0.06, 0.07, grain, 5),
    // A plank on the left shoulder, on the way to the building site.
    plank: new Shape().box(-0.33, 0.96, 0.05, 0.16, 0.08, 1.4, wood),
    // An explorer's pack, with a bedroll on top.
    pack: new Shape()
      .box(0, 0.36, -0.32, 0.4, 0.46, 0.2, darkWood)
      .drum(0, 0.84, -0.32, 0.1, 0.1, cloth, 6),
    // Everything a migrant owns, tied up in cloth on their back.
    bundle: new Shape()
      .ball(0, 0.78, -0.36, 0.3, cloth, 6)
      .box(0, 0.98, -0.36, 0.06, 0.12, 0.06, darkWood),
  };
}

// ---------------------------------------------------------------------------
async function deadPlanetRuins() {
  const dust = (r, g, b) => weathered(0.75, 0.75)(r * 1.1, g * 0.85, b * 0.7);
  const parts = {};
  parts.ground = (
    await put(new Shape(), [
      ["space/terrain_low", { scale: [2, 0.5, 2] }],
      ["space/rocks_B", { x: 4, z: 3 }],
    ])
  ).recolor(dust);
  parts.dome_collapsed = (await put(new Shape(), [["space/basemodule_A", {}]]))
    .filter((_x, y) => y < 3.2)
    .recolor(dust);
  parts.tower_shell = (await put(new Shape(), [["space/structure_tall", { scale: [0.8, 1, 0.8] }]]))
    .filter((x, y) => y < 6 + x * 0.6)
    .recolor(dust);
  parts.pad_cracked = (
    await put(new Shape(), [
      ["space/landingpad_large", {}],
      ["space/rocks_A", { x: 1, z: 1 }],
    ])
  ).recolor(dust);
  parts.house_broken = (
    await put(new Shape(), [[M("buildings/neutral/building_destroyed"), {}]])
  ).recolor(dust);
  parts.rubble = (
    await put(new Shape(), [
      ["space/rocks_B", {}],
      ["space/rock_A", { x: 3, z: -2 }],
      ["space/rock_B", { x: -3, z: 2 }],
    ])
  ).recolor(dust);
  return parts;
}

// ---------------------------------------------------------------------------
async function build() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  for (const kind of ["river_valley", "coast", "mountain", "steppe"]) {
    largestPiece = 0;
    const { ground, nature } = await terrain(kind);
    await writeModel(
      `terrain_${kind}`,
      "terrain",
      { ground, nature },
      { size_m: TILE, largest_piece_triangles: largestPiece },
    );
  }
  await writeModel("fog_bank", "fog", { fog: await fogBank() }, { size_m: TILE });

  const types = [
    "campfire",
    "village",
    "walled_town",
    "city",
    "factory_town",
    "skyline",
    "launch_site",
    "colony",
  ];
  for (const type of types) {
    for (const size of ["s", "m", "l"]) {
      largestPiece = 0;
      const shape = await settlement(type, size);
      await writeModel(
        `settlement_${type}_${size}`,
        "settlement",
        { settlement: shape },
        {
          radius_m: SETTLEMENT_RADIUS[SIZES[size]],
          largest_piece_triangles: largestPiece,
        },
      );
    }
  }

  for (const id of Object.keys(PROJECTS)) {
    largestPiece = 0;
    const parts = await projectParts(id);
    await writeModel(`project_${id}`, "project", parts, {
      footprint_m: FOOTPRINT,
      largest_piece_triangles: largestPiece,
    });
  }

  largestPiece = 0;
  const memorial = obelisk();
  await put(memorial, [
    ["forest/Bush_2_A_Color1", { x: -5, z: 3.5, scale: 2 }],
    ["forest/Bush_2_B_Color1", { x: 5, z: 3.5, scale: 2 }],
    ["forest/Bush_1_C_Color1", { x: -4.5, z: -4, scale: 3 }],
    ["forest/Rock_1_C_Color1", { x: 4.5, z: -4 }],
  ]);
  await writeModel(
    "monument",
    "monument",
    { monument: memorial },
    { largest_piece_triangles: largestPiece },
  );

  for (const style of Object.keys(FIGURE_STYLES)) {
    for (let variant = 0; variant < 6; variant += 1) {
      await writeModel(`figure_${style}_${variant + 1}`, "figure", person(style, variant), {
        style,
      });
    }
  }
  await writeModel("tools", "tool", tools());
  await writeModel("ruins_dead_planet", "ruins", await deadPlanetRuins());

  for (const [id, pixel] of Object.entries(SPRITES))
    writeSprite(`effect_${id}`, "effect", 64, pixel);
  writeSprite("glow", "light", 64, (u, v) => [1, 0.86, 0.55, soft(Math.hypot(u, v))]);

  // Budgets from the brief. A rebuild that breaks one fails here, not in review.
  // "Transferred size" is what crosses the network: the files are served compressed.
  const total = manifest.reduce((sum, asset) => sum + asset.bytes, 0);
  const transferred = manifest.reduce((sum, asset) => sum + asset.gzip_bytes, 0);
  const problems = [];
  if (transferred > 12_000_000) problems.push(`kit transfers ${transferred} bytes, over 12 MB`);
  for (const asset of manifest) {
    if (asset.bytes > 1_500_000)
      problems.push(`${asset.file} is ${asset.bytes} bytes, over 1.5 MB`);
    if (asset.pixels > 1024) problems.push(`${asset.file} is over 1024 px`);
    if ((asset.largest_piece_triangles ?? 0) > MAX_PIECE_TRIANGLES) {
      problems.push(`${asset.file} has a piece over ${MAX_PIECE_TRIANGLES} triangles`);
    }
    if (asset.category === "figure" && asset.triangles > 300)
      problems.push(`${asset.file} is ${asset.triangles} triangles, over 300`);
  }
  if (problems.length > 0) throw new Error(problems.join("\n"));

  writeFileSync(
    path.join(OUT, "manifest.json"),
    `${JSON.stringify(
      {
        version: VERSION,
        unit: "metre",
        total_bytes: total,
        transferred_bytes: transferred,
        credits:
          "Models assembled from the KayKit Medieval Hexagon, City Builder Bits, Space Base Bits and Forest Nature packs by Kay Lousberg (kaylousberg.com), CC0. Campfires, factories, rockets, the dish, the monument and the people are made in code.",
        sources: [...used].sort(),
        assets: manifest,
      },
      null,
      2,
    )}\n`,
  );
  process.stdout.write(
    `${manifest.length} assets, ${(total / 1024).toFixed(0)} KB stored, ${(transferred / 1024).toFixed(0)} KB to download, in ${path.relative(process.cwd(), OUT)}\n`,
  );
}

await build();
