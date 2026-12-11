/**
 * Builds the world view's art kit: every model, sprite and the manifest.
 *
 *   pnpm --filter @civ/web assets
 *
 * Everything is made from code, with flat colours and no texture files, so the
 * whole kit is small and identical on every run. To replace a model with one
 * made by an artist, export a GLB with the same name and node names (see
 * ASSET-GUIDE.md) over the generated one and update its line in the manifest.
 *
 * Rules every model follows: 1 unit = 1 metre, Y is up, the pivot is the centre
 * of the base, and the front faces +Z.
 */
import { Buffer } from "node:buffer";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { deflateSync } from "node:zlib";
import { Document, NodeIO } from "@gltf-transform/core";

const VERSION = "v1";
const OUT = path.join(import.meta.dirname, "../public/assets/world", VERSION);

// ---------------------------------------------------------------------------
// A fixed random source, so a rebuild changes nothing.
// ---------------------------------------------------------------------------
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hex = (value) => [(value >> 16) & 255, (value >> 8) & 255, value & 255];
const shade = (color, factor) =>
  color.map((c) => Math.max(0, Math.min(255, Math.round(c * factor))));
const grey = (color, amount) => {
  const mean = (color[0] + color[1] + color[2]) / 3;
  return color.map((c) => Math.round(c + (mean * 0.8 - c) * amount));
};

const C = {
  grass: hex(0x6f9a4b),
  grassDark: hex(0x557c3a),
  dryGrass: hex(0xb9a45c),
  dryGrassDark: hex(0xa08c4c),
  sand: hex(0xd9c48a),
  water: hex(0x3f7fb0),
  deepWater: hex(0x2c5f8d),
  rock: hex(0x8a8580),
  rockDark: hex(0x6b6763),
  snow: hex(0xf1f3f4),
  earth: hex(0x8a6a48),
  wood: hex(0x8b5e3c),
  woodDark: hex(0x6b4528),
  thatch: hex(0xc8a85a),
  hide: hex(0xb48a60),
  stone: hex(0xa9a59c),
  stoneDark: hex(0x827e76),
  plaster: hex(0xe2d8c3),
  tile: hex(0xb0563b),
  brick: hex(0x9b4a3a),
  soot: hex(0x3b3836),
  glass: hex(0x7fb4d6),
  glassDark: hex(0x4f84ab),
  steel: hex(0xb8c0c8),
  white: hex(0xf4f4f0),
  concrete: hex(0xbdbab2),
  fire: hex(0xf08a24),
  ember: hex(0xf7c948),
  field: hex(0xd3b94e),
  fieldGreen: hex(0x86a84a),
  red: hex(0xc23b2e),
  gold: hex(0xe0b340),
  solar: hex(0x2b3f6b),
  skin: hex(0xf0e6da),
};

// ---------------------------------------------------------------------------
// Geometry: a bag of flat-shaded, coloured triangles.
// ---------------------------------------------------------------------------
class Shape {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.colors = [];
  }

  get triangles() {
    return this.positions.length / 9;
  }

  tri(a, b, c, color) {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length;
    ny /= length;
    nz /= length;
    for (const p of [a, b, c]) {
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(nx, ny, nz);
      this.colors.push(color[0], color[1], color[2]);
    }
    return this;
  }

  quad(a, b, c, d, color) {
    return this.tri(a, b, c, color).tri(a, c, d, color);
  }

  /** A box standing on y, centred on (x, z). */
  box(x, y, z, w, h, d, color) {
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    const z0 = z - d / 2;
    const z1 = z + d / 2;
    const y1 = y + h;
    const side = shade(color, 0.88);
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], color);
    this.quad([x0, y, z1], [x1, y, z1], [x1, y1, z1], [x0, y1, z1], side);
    this.quad([x1, y, z0], [x0, y, z0], [x0, y1, z0], [x1, y1, z0], side);
    this.quad([x1, y, z1], [x1, y, z0], [x1, y1, z0], [x1, y1, z1], shade(color, 0.78));
    this.quad([x0, y, z0], [x0, y, z1], [x0, y1, z1], [x0, y1, z0], shade(color, 0.78));
    return this;
  }

  /** A ridged roof on y: the ridge runs along x. */
  roof(x, y, z, w, h, d, color) {
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    const z0 = z - d / 2;
    const z1 = z + d / 2;
    const top = y + h;
    this.quad([x0, y, z1], [x1, y, z1], [x1, top, z], [x0, top, z], color);
    this.quad([x1, y, z0], [x0, y, z0], [x0, top, z], [x1, top, z], shade(color, 0.85));
    this.tri([x1, y, z1], [x1, y, z0], [x1, top, z], shade(color, 0.75));
    this.tri([x0, y, z0], [x0, y, z1], [x0, top, z], shade(color, 0.75));
    return this;
  }

  /** A cylinder, cone (top 0) or tapered drum standing on y. */
  drum(x, y, z, radius, h, color, segments = 6, top = radius) {
    const ring = (r, height) =>
      Array.from({ length: segments }, (_, i) => {
        const angle = (i / segments) * Math.PI * 2;
        return [x + Math.sin(angle) * r, height, z + Math.cos(angle) * r];
      });
    const low = ring(radius, y);
    const high = ring(top, y + h);
    for (let i = 0; i < segments; i += 1) {
      const j = (i + 1) % segments;
      const tone = shade(color, 0.75 + 0.25 * Math.abs(Math.cos((i / segments) * Math.PI)));
      if (top > 0) {
        this.quad(low[i], low[j], high[j], high[i], tone);
        this.tri([x, y + h, z], high[i], high[j], color);
      } else {
        this.tri(low[i], low[j], [x, y + h, z], tone);
      }
    }
    return this;
  }

  pyramid(x, y, z, w, h, d, color) {
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    const z0 = z - d / 2;
    const z1 = z + d / 2;
    const tip = [x, y + h, z];
    this.tri([x0, y, z1], [x1, y, z1], tip, color);
    this.tri([x1, y, z1], [x1, y, z0], tip, shade(color, 0.8));
    this.tri([x1, y, z0], [x0, y, z0], tip, shade(color, 0.9));
    this.tri([x0, y, z0], [x0, y, z1], tip, shade(color, 0.7));
    return this;
  }

  /** A flat patch lying just above y. */
  patch(x, y, z, w, d, color) {
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    const z0 = z - d / 2;
    const z1 = z + d / 2;
    return this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], color);
  }

  /** A rounded dome built from stacked drums. */
  dome(x, y, z, radius, color, segments = 8) {
    const steps = 3;
    for (let i = 0; i < steps; i += 1) {
      const a0 = (i / steps) * (Math.PI / 2);
      const a1 = ((i + 1) / steps) * (Math.PI / 2);
      this.drum(
        x,
        y + Math.sin(a0) * radius,
        z,
        Math.cos(a0) * radius,
        (Math.sin(a1) - Math.sin(a0)) * radius,
        shade(color, 0.9 + 0.1 * (i / steps)),
        segments,
        Math.cos(a1) * radius,
      );
    }
    return this;
  }

  add(other) {
    this.positions.push(...other.positions);
    this.normals.push(...other.normals);
    this.colors.push(...other.colors);
    return this;
  }
}

// ---------------------------------------------------------------------------
// Writing files, and the manifest.
// ---------------------------------------------------------------------------
const manifest = [];
const io = new NodeIO();

/** Writes one GLB whose nodes are the named parts. */
async function writeModel(id, category, parts, extra = {}) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const material = doc
    .createMaterial("flat")
    .setBaseColorFactor([1, 1, 1, 1])
    .setRoughnessFactor(1)
    .setMetallicFactor(0);
  const scene = doc.createScene(id);
  let triangles = 0;
  let largest = 0;
  for (const [name, shape] of Object.entries(parts)) {
    if (shape.triangles === 0) throw new Error(`${id}: part ${name} is empty`);
    triangles += shape.triangles;
    largest = Math.max(largest, shape.triangles);
    const primitive = doc
      .createPrimitive()
      .setMaterial(material)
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
          .setType("VEC3")
          .setNormalized(true)
          .setArray(new Uint8Array(shape.colors))
          .setBuffer(buffer),
      );
    scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(primitive)));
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
    ...extra,
  });
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Writes a square PNG from a function of (u, v) in -1..1 returning [r, g, b, a] in 0..1. */
function writeSprite(id, category, size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    for (let x = 0; x < size; x += 1) {
      const rgba = pixel(((x + 0.5) / size) * 2 - 1, ((y + 0.5) / size) * 2 - 1);
      for (let i = 0; i < 4; i += 1) {
        raw[row + 1 + x * 4 + i] = Math.max(0, Math.min(255, Math.round(rgba[i] * 255)));
      }
    }
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  const file = `${id}.png`;
  writeFileSync(path.join(OUT, file), png);
  manifest.push({ id, category, file, pixels: size, bytes: png.length });
}

// ---------------------------------------------------------------------------
// Terrain: one 200 m tile per type. The middle is kept level for the settlement.
// ---------------------------------------------------------------------------
export const TILE = 200;
const GRID = 18;

function terrainTile(kind) {
  const rand = random({ river_valley: 11, coast: 23, mountain: 37, steppe: 53 }[kind]);
  const bumps = Array.from({ length: (GRID + 1) * (GRID + 1) }, () => rand());
  const bump = (i, j) => bumps[j * (GRID + 1) + i];
  const riverX = (z) => -80 + Math.sin(z / 34) * 5;

  const height = (i, j) => {
    const x = (i / GRID - 0.5) * TILE;
    const z = (j / GRID - 0.5) * TILE;
    const edge = Math.min(i, j, GRID - i, GRID - j) / 2;
    const fade = Math.min(1, edge);
    // Level ground (1 m up) out to 62 m from the middle, for everything that stands on it.
    const centre = Math.min(1, Math.max(0, (Math.hypot(x, z) - 62) / 22));
    const noise = bump(i, j);
    if (kind === "river_valley") {
      const channel = Math.abs(x - riverX(z));
      if (channel < 9) return -2.2;
      const banks = Math.min(1, (channel - 9) / 14);
      return (1 + banks * 4 * centre + noise * 2.4 * centre) * fade;
    }
    if (kind === "coast") {
      const shore = z - 66 + Math.sin(x / 26) * 5;
      if (shore > 6) return -2.2;
      if (shore > -10) return 0.7 + noise * 0.3;
      return (1 + noise * 3.5 * centre + centre * 2) * fade;
    }
    if (kind === "mountain") {
      const ridge = Math.max(0, Math.sin(i * 1.3 + 0.6) * Math.cos(j * 1.1 - 0.4));
      return (1 + centre * (10 + ridge * 46 + noise * 14)) * fade;
    }
    return (1 + noise * 1.6 * centre + Math.sin(i / 2.5) * 0.8 * centre) * fade;
  };

  const colorAt = (y, i, j) => {
    const tone = 0.94 + bump(i, j) * 0.12;
    if (kind === "river_valley") {
      if (y < -1) return C.water;
      return shade(y > 4.5 ? C.grassDark : C.grass, tone);
    }
    if (kind === "coast") {
      if (y < -1) return shade(C.water, 0.94 + bump(i, j) * 0.1);
      if (y < 0.99) return shade(C.sand, tone);
      return shade(C.grass, tone);
    }
    if (kind === "mountain") {
      if (y > 44) return C.snow;
      if (y > 9) return shade(bump(i, j) > 0.5 ? C.rock : C.rockDark, tone);
      return shade(C.rockDark, 0.9 + bump(i, j) * 0.2);
    }
    return shade(bump(i, j) > 0.72 ? C.dryGrassDark : C.dryGrass, tone);
  };

  const shape = new Shape();
  const point = (i, j) => [(i / GRID - 0.5) * TILE, height(i, j), (j / GRID - 0.5) * TILE];
  for (let j = 0; j < GRID; j += 1) {
    for (let i = 0; i < GRID; i += 1) {
      const a = point(i, j + 1);
      const b = point(i + 1, j + 1);
      const c = point(i + 1, j);
      const d = point(i, j);
      const y = (a[1] + b[1] + c[1] + d[1]) / 4;
      shape.tri(a, b, c, colorAt(y, i, j)).tri(a, c, d, shade(colorAt(y, i, j), 0.97));
    }
  }
  // A skirt, so the tile reads as a slab of land and never shows a gap.
  const base = -6;
  const half = TILE / 2;
  const rim = kind === "steppe" ? C.dryGrassDark : kind === "mountain" ? C.rockDark : C.earth;
  shape.quad([-half, base, half], [half, base, half], [half, 0, half], [-half, 0, half], rim);
  shape.quad([half, base, -half], [-half, base, -half], [-half, 0, -half], [half, 0, -half], rim);
  shape.quad(
    [half, base, half],
    [half, base, -half],
    [half, 0, -half],
    [half, 0, half],
    shade(rim, 0.85),
  );
  shape.quad(
    [-half, base, -half],
    [-half, base, half],
    [-half, 0, half],
    [-half, 0, -half],
    shade(rim, 0.85),
  );
  return shape;
}

/** A low bank of cloud that covers one tile. The scene makes it see-through. */
function fogBank() {
  const rand = random(71);
  const shape = new Shape();
  for (let n = 0; n < 16; n += 1) {
    const x = (rand() - 0.5) * (TILE - 50);
    const z = (rand() - 0.5) * (TILE - 50);
    shape.dome(x, 4 + rand() * 6, z, 26 + rand() * 22, shade(C.white, 0.86 + rand() * 0.14), 7);
  }
  shape.box(0, 0, 0, TILE, 12, TILE, shade(C.white, 0.9));
  return shape;
}

// ---------------------------------------------------------------------------
// Settlements: eight stages, each in three sizes, built from shared pieces.
// ---------------------------------------------------------------------------
const pieces = {
  tent: (s, x, z) => s.pyramid(x, 0, z, 3.4, 2.8, 3.4, C.hide),
  hut(s, x, z, r) {
    s.box(x, 0, z, 4.2, 2.2, 3.6, C.wood).roof(
      x,
      2.2,
      z,
      4.8,
      1.8,
      4.2,
      shade(C.thatch, 0.9 + r * 0.2),
    );
  },
  house(s, x, z, r) {
    const h = 3 + Math.round(r * 2);
    s.box(x, 0, z, 5, h, 4.4, C.plaster).roof(x, h, z, 5.6, 2, 5, shade(C.tile, 0.9 + r * 0.2));
  },
  townhouse(s, x, z, r) {
    const h = 6 + Math.round(r * 5);
    s.box(x, 0, z, 6, h, 6, shade(C.stone, 0.92 + r * 0.16)).roof(x, h, z, 6.4, 2.4, 6.4, C.tile);
  },
  factory(s, x, z, r) {
    s.box(x, 0, z, 11, 5, 8, C.brick);
    for (const dx of [-3.6, 0, 3.6]) s.roof(x + dx, 5, z, 3.6, 1.6, 8, C.stoneDark);
    s.drum(x + 4, 0, z - 5.5, 1, 11 + r * 5, C.soot, 6, 0.7);
  },
  tower(s, x, z, r) {
    const h = 18 + Math.round(r * 34);
    const w = 6 + Math.round(r * 3);
    s.box(x, 0, z, w, h, w, r > 0.5 ? C.glass : C.glassDark).box(
      x,
      h,
      z,
      w * 0.5,
      2,
      w * 0.5,
      C.steel,
    );
  },
  hangar(s, x, z) {
    s.box(x, 0, z, 10, 3, 7, C.concrete).roof(x, 3, z, 10, 2.4, 7, C.steel);
  },
  habitat(s, x, z, r) {
    s.dome(x, 0, z, 4.5 + r * 2.5, C.white).box(x, 0, z + 5, 1.6, 1.6, 4, C.steel);
  },
};

/** Places `count` spots on a tidy spiral inside `radius`, leaving `hole` clear in the middle. */
function spiral(count, radius, hole, seed) {
  const rand = random(seed);
  return Array.from({ length: count }, (_, n) => {
    const t = (n + 0.5) / count;
    const r = hole + (radius - hole) * Math.sqrt(t);
    const angle = n * 2.39996 + rand() * 0.3;
    return [Math.sin(angle) * r, Math.cos(angle) * r, rand()];
  });
}

function wallRing(shape, radius, height, color, gates = 1) {
  const segments = 12;
  for (let i = 0; i < segments; i += 1) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const p0 = [Math.sin(a0) * radius, Math.cos(a0) * radius];
    const p1 = [Math.sin(a1) * radius, Math.cos(a1) * radius];
    if (i < gates) {
      // A gap in the wall: the gate, facing the front.
      shape.box(p0[0], 0, p0[1], 2.4, height + 2, 2.4, shade(color, 0.9));
      continue;
    }
    const inner0 = [p0[0] * 0.95, p0[1] * 0.95];
    const inner1 = [p1[0] * 0.95, p1[1] * 0.95];
    shape.quad(
      [p0[0], 0, p0[1]],
      [p1[0], 0, p1[1]],
      [p1[0], height, p1[1]],
      [p0[0], height, p0[1]],
      color,
    );
    shape.quad(
      [inner1[0], 0, inner1[1]],
      [inner0[0], 0, inner0[1]],
      [inner0[0], height, inner0[1]],
      [inner1[0], height, inner1[1]],
      shade(color, 0.8),
    );
    shape.quad(
      [p0[0], height, p0[1]],
      [p1[0], height, p1[1]],
      [inner1[0], height, inner1[1]],
      [inner0[0], height, inner0[1]],
      shade(color, 1.05),
    );
    if (i % 3 === 0) shape.box(p0[0], 0, p0[1], 2.4, height + 2, 2.4, shade(color, 0.9));
  }
}

const SIZES = { s: 0, m: 1, l: 2 };
const SETTLEMENT_RADIUS = [12, 20, 30];

function settlement(type, size) {
  const n = SIZES[size];
  const radius = SETTLEMENT_RADIUS[n];
  const s = new Shape();
  const seed = type.length * 97 + n * 13;
  if (type === "campfire") {
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      s.box(Math.sin(a) * 1.5, 0, Math.cos(a) * 1.5, 0.7, 0.5, 0.7, C.stoneDark);
    }
    s.drum(0, 0, 0, 1, 2.2, C.fire, 5, 0).drum(0, 0, 0, 0.5, 3, C.ember, 4, 0);
    for (const [x, z] of spiral([2, 5, 9][n], radius * 0.7, 5, seed)) pieces.tent(s, x, z);
  } else if (type === "village") {
    for (const [x, z, r] of spiral([4, 9, 16][n], radius * 0.6, 3, seed)) pieces.hut(s, x, z, r);
    for (let i = 0; i < [2, 4, 6][n]; i += 1) {
      const a = (i / [2, 4, 6][n]) * Math.PI * 2 + 0.5;
      s.patch(
        Math.sin(a) * radius * 0.86,
        0.15,
        Math.cos(a) * radius * 0.86,
        7,
        5,
        i % 2 ? C.field : C.fieldGreen,
      );
    }
  } else if (type === "walled_town") {
    for (const [x, z, r] of spiral([6, 14, 24][n], radius * 0.72, 3, seed))
      pieces.house(s, x, z, r);
    wallRing(s, radius, 3.5, C.stone);
  } else if (type === "city") {
    for (const [x, z, r] of spiral([8, 18, 30][n], radius * 0.78, 6, seed))
      pieces.townhouse(s, x, z, r);
    s.box(0, 0, 0, 7, 16 + n * 4, 7, C.stone).pyramid(0, 16 + n * 4, 0, 7.6, 7, 7.6, C.tile);
    wallRing(s, radius, 5, C.stoneDark, 2);
  } else if (type === "factory_town") {
    const spots = spiral([5, 11, 18][n], radius * 0.85, 4, seed);
    spots.forEach(([x, z, r], i) =>
      i % 3 === 0 ? pieces.factory(s, x, z, r) : pieces.townhouse(s, x, z, r * 0.4),
    );
  } else if (type === "skyline") {
    for (const [x, z, r] of spiral([7, 16, 28][n], radius * 0.85, 0, seed))
      pieces.tower(s, x, z, r);
  } else if (type === "launch_site") {
    s.drum(0, 0, 0, 7, 0.6, C.concrete, 10);
    s.drum(0, 0.6, 0, 1.6, 18, C.white, 8).drum(0, 18.6, 0, 1.6, 4, C.red, 8, 0);
    for (const a of [0, 2.1, 4.2]) s.box(Math.sin(a) * 2, 0.6, Math.cos(a) * 2, 1, 3, 1, C.steel);
    s.box(4.2, 0.6, 0, 1.4, 20, 1.4, C.steel).box(2.4, 15, 0, 3.6, 0.6, 1, C.steel);
    for (const [x, z] of spiral([2, 5, 9][n], radius * 0.9, 13, seed)) pieces.hangar(s, x, z);
  } else if (type === "colony") {
    s.dome(0, 0, 0, 7 + n, C.glass, 10);
    for (const [x, z, r] of spiral([3, 7, 12][n], radius * 0.85, 12, seed))
      pieces.habitat(s, x, z, r);
    for (let i = 0; i < [2, 4, 6][n]; i += 1) {
      const a = (i / [2, 4, 6][n]) * Math.PI * 2;
      s.box(Math.sin(a) * radius, 0, Math.cos(a) * radius, 0.4, 2, 0.4, C.steel);
      s.box(Math.sin(a) * radius, 2, Math.cos(a) * radius, 5, 0.25, 3, C.solar);
    }
  }
  return s;
}

// ---------------------------------------------------------------------------
// Projects: ten buildings. Each is a list of layers; a construction stage shows
// the layers up to its number, with scaffolding. Every one stands on the same
// 16 m square, so swapping stage, finished and ruin never makes it jump.
// ---------------------------------------------------------------------------
const FOOTPRINT = 16;

const PROJECTS = {
  granary: [
    (s) => s.drum(0, 0, 0, 7, 0.8, C.stoneDark, 10),
    (s) => s.drum(0, 0.8, 0, 5.5, 3, C.plaster, 10),
    (s) => s.drum(0, 3.8, 0, 5.5, 4, C.plaster, 10),
    (s) => s.drum(0, 7.8, 0, 6.4, 5, C.thatch, 10, 0),
    (s) => s.box(0, 0.8, 5.4, 1.8, 2.6, 0.5, C.woodDark).box(-4, 0, 6.4, 1.4, 1.2, 1.4, C.thatch),
  ],
  walls: [
    (s) => s.box(0, 0, 5, 15, 0.6, 2.6, C.stoneDark),
    (s) => s.box(0, 0.6, 5, 15, 3, 2, C.stone),
    (s) => s.box(0, 3.6, 5, 15, 3, 2, C.stone),
    (s) => s.box(-6.5, 0, 5, 3.2, 10, 3.2, C.stoneDark).box(6.5, 0, 5, 3.2, 10, 3.2, C.stoneDark),
    (s) => {
      for (let x = -4.5; x <= 4.5; x += 3) s.box(x, 6.6, 5, 1.4, 1, 2, C.stone);
      s.box(0, 0.6, 6.1, 3, 4, 0.4, C.woodDark);
    },
  ],
  aqueduct: [
    (s) => [-6, 0, 6].forEach((x) => s.box(x, 0, 0, 3, 0.6, 4, C.stoneDark)),
    (s) => [-6, 0, 6].forEach((x) => s.box(x, 0.6, 0, 2, 7, 3, C.stone)),
    (s) => s.box(0, 7.6, 0, 16, 1.4, 3.2, C.stone),
    (s) =>
      s
        .box(0, 9, 0, 16, 0.4, 1.6, C.water)
        .box(0, 9, 1.4, 16, 0.8, 0.5, C.stone)
        .box(0, 9, -1.4, 16, 0.8, 0.5, C.stone),
    (s) => s.drum(0, 0, 5.5, 2.6, 0.8, C.stone, 8).drum(0, 0.8, 5.5, 2, 0.1, C.water, 8),
  ],
  library: [
    (s) => s.box(0, 0, 0, 15, 0.7, 12, C.stoneDark).box(0, 0.7, 0, 13.5, 0.6, 10.5, C.stone),
    (s) => [-5, -1.7, 1.7, 5].forEach((x) => s.drum(x, 1.3, 4.4, 0.6, 5, C.white, 6)),
    (s) => s.box(0, 1.3, -0.6, 12, 5, 8, C.plaster),
    (s) => s.roof(0, 6.3, 0, 13.4, 2.6, 10.6, C.tile),
    (s) => s.box(0, 1.3, 3.5, 2, 3.4, 0.4, C.woodDark).box(6.6, 0.7, 5, 1, 2.4, 1, C.gold),
  ],
  hospital: [
    (s) => s.box(0, 0, 0, 15, 0.5, 13, C.concrete),
    (s) => s.box(0, 0.5, 0, 13, 3.4, 6, C.white),
    (s) =>
      s
        .box(0, 3.9, 0, 13, 3.4, 6, C.white)
        .box(-5, 0.5, 4.6, 3.4, 3.4, 3.4, C.white)
        .box(5, 0.5, 4.6, 3.4, 3.4, 3.4, C.white),
    (s) => s.box(0, 7.3, 0, 13.6, 0.5, 6.6, C.stoneDark),
    (s) => s.box(0, 4.6, 3.1, 2.6, 0.8, 0.3, C.red).box(0, 3.7, 3.1, 0.8, 2.6, 0.3, C.red),
  ],
  university: [
    (s) => s.box(0, 0, 0, 15.5, 0.4, 15.5, C.grass),
    (s) =>
      s
        .box(0, 0.4, -5, 14, 5, 4, C.brick)
        .box(-5.5, 0.4, 1.5, 3.5, 5, 9, C.brick)
        .box(5.5, 0.4, 1.5, 3.5, 5, 9, C.brick),
    (s) => s.box(0, 0.4, -5, 3.6, 13, 3.6, C.stone),
    (s) =>
      s.roof(-4.4, 5.4, -5, 5.2, 2, 4.4, C.stoneDark).roof(4.4, 5.4, -5, 5.2, 2, 4.4, C.stoneDark),
    (s) => s.dome(0, 13.4, -5, 2, C.gold, 8).box(0, 9, -3.1, 1.6, 1.6, 0.2, C.white),
  ],
  sewers: [
    (s) => s.box(0, 0, 0, 3.6, 0.5, 15.5, C.earth),
    (s) => s.box(-1.7, 0, 0, 0.8, 2.2, 15, C.brick).box(1.7, 0, 0, 0.8, 2.2, 15, C.brick),
    (s) => s.roof(0, 2.2, 0, 15, 1.4, 4.2, C.brick),
    (s) => s.box(5.4, 0, -4.5, 4.6, 4.4, 4.6, C.stone).roof(5.4, 4.4, -4.5, 5, 1.6, 5, C.stoneDark),
    (s) =>
      s
        .drum(-5, 0, 4, 1.2, 0.3, C.steel, 8)
        .drum(-5, 0, -4, 1.2, 0.3, C.steel, 8)
        .box(0, 0.4, 7.6, 2.4, 1.6, 0.3, C.soot),
  ],
  seed_vault: [
    (s) => s.box(0, 0, 0, 15.5, 0.5, 15.5, C.concrete),
    (s) => s.box(0, 0.5, 3, 4.4, 7, 9, C.concrete),
    (s) => s.drum(0, 0.5, -3, 7, 5, C.snow, 8, 2.4),
    (s) => s.box(0, 0.5, 7.6, 2.2, 3.6, 0.3, C.steel),
    (s) => s.box(0, 5.2, 7.6, 3.4, 1.8, 0.3, C.glass).box(0, 7.5, 3, 1, 0.5, 9.4, C.glass),
  ],
  planetary_defence: [
    (s) => s.drum(0, 0, 0, 7.6, 0.6, C.concrete, 10),
    (s) => s.box(0, 0.6, 0, 9, 3.4, 9, C.stoneDark),
    (s) => s.drum(0, 4, 0, 2, 5, C.steel, 8),
    (s) => s.drum(0, 9, 0, 1, 3.6, C.white, 10, 7),
    (s) =>
      s
        .drum(0, 9, 0, 0.25, 7, C.red, 4)
        .dome(5.6, 0.6, 5.6, 1.8, C.white, 6)
        .dome(-5.6, 0.6, 5.6, 1.8, C.white, 6),
  ],
  ark: [
    (s) =>
      s
        .drum(0, 0, 0, 7.6, 0.8, C.concrete, 10)
        .box(-5, 0.8, 0, 1.4, 5, 1.4, C.steel)
        .box(5, 0.8, 0, 1.4, 5, 1.4, C.steel),
    (s) => s.drum(0, 0.8, 0, 3.6, 9, C.white, 10),
    (s) => s.drum(0, 9.8, 0, 3.6, 10, C.steel, 10),
    (s) =>
      [0, 1.57, 3.14, 4.71].forEach((a) =>
        s.drum(Math.sin(a) * 4.4, 0.8, Math.cos(a) * 4.4, 1.2, 6, C.soot, 6, 0.8),
      ),
    (s) => s.drum(0, 19.8, 0, 3.6, 6, C.gold, 10, 0).box(0, 12, 3.5, 2, 2, 0.3, C.glass),
  ],
};

function scaffold(shape, height) {
  const edge = FOOTPRINT / 2 - 0.4;
  for (const [x, z] of [
    [-edge, -edge],
    [edge, -edge],
    [-edge, edge],
    [edge, edge],
  ]) {
    shape.box(x, 0, z, 0.35, height, 0.35, C.wood);
  }
  for (let y = 2.5; y < height; y += 3) {
    shape.box(0, y, edge, FOOTPRINT - 0.8, 0.25, 0.35, C.woodDark);
    shape.box(0, y, -edge, FOOTPRINT - 0.8, 0.25, 0.35, C.woodDark);
  }
  return shape;
}

function projectParts(id) {
  const layers = PROJECTS[id];
  const upTo = (count) => {
    const shape = new Shape();
    for (const layer of layers.slice(0, count)) layer(shape);
    return shape;
  };
  const parts = {};
  for (let stage = 1; stage <= 4; stage += 1) {
    parts[`stage_${stage}`] = scaffold(upTo(stage), 3 + stage * 3.5);
  }
  parts.finished = upTo(5);

  // The ruin: the lower layers, weathered, with fallen stone where the rest stood.
  const ruin = new Shape();
  const standing = upTo(3);
  const rand = random(id.length * 31);
  for (let i = 0; i < standing.positions.length; i += 9) {
    const top = Math.max(
      standing.positions[i + 1],
      standing.positions[i + 4],
      standing.positions[i + 7],
    );
    if (top > 6.5 && rand() < 0.75) continue;
    const corner = (k) => [
      standing.positions[i + k],
      Math.min(standing.positions[i + k + 1], 6.5 + rand() * 1.5),
      standing.positions[i + k + 2],
    ];
    const color = grey([standing.colors[i], standing.colors[i + 1], standing.colors[i + 2]], 0.7);
    ruin.tri(corner(0), corner(3), corner(6), shade(color, 0.8));
  }
  for (let n = 0; n < 9; n += 1) {
    const size = 0.8 + rand() * 1.6;
    ruin.box(
      (rand() - 0.5) * 13,
      0,
      (rand() - 0.5) * 13,
      size,
      size * 0.7,
      size,
      shade(C.stoneDark, 0.8 + rand() * 0.3),
    );
  }
  parts.ruin = ruin;
  return parts;
}

// ---------------------------------------------------------------------------
// Monument, figures, dead-planet ruins.
// ---------------------------------------------------------------------------
function monument() {
  return new Shape()
    .box(0, 0, 0, 9, 0.7, 9, C.stoneDark)
    .box(0, 0.7, 0, 6.5, 0.7, 6.5, C.stone)
    .box(0, 1.4, 0, 4, 1.6, 4, C.stoneDark)
    .drum(0, 3, 0, 1.5, 13, shade(C.soot, 1.5), 4, 0.9)
    .drum(0, 16, 0, 0.9, 2, C.gold, 4, 0);
}

/** Six people, 1.7 m tall, in pale tones so the scene can tint each one. */
function figure(variant) {
  const s = new Shape();
  const build = [0.9, 1, 1.08, 0.95, 1.04, 0.86][variant];
  const tunic = shade(C.skin, [1, 0.9, 0.96, 0.84, 0.92, 1][variant]);
  s.box(-0.14, 0, 0, 0.2, 0.8 * build, 0.24, shade(tunic, 0.72));
  s.box(0.14, 0, 0, 0.2, 0.8 * build, 0.24, shade(tunic, 0.72));
  s.drum(0, 0.8 * build, 0, 0.3, 0.62 * build, tunic, 6, 0.24);
  s.box(-0.36, 0.86 * build, 0, 0.14, 0.52 * build, 0.16, shade(tunic, 0.86));
  s.box(0.36, 0.86 * build, 0, 0.14, 0.52 * build, 0.16, shade(tunic, 0.86));
  s.drum(0, 1.44 * build, 0, 0.17, 0.3, C.skin, 6);
  if (variant === 1) s.drum(0, 1.72 * build, 0, 0.34, 0.14, shade(tunic, 0.6), 6, 0.1);
  if (variant === 2) s.box(0.46, 0, 0.1, 0.06, 1.9, 0.06, shade(tunic, 0.5));
  if (variant === 3) s.box(0, 0.9 * build, -0.26, 0.4, 0.5, 0.2, shade(tunic, 0.6));
  if (variant === 4) s.drum(0, 1.72 * build, 0, 0.2, 0.26, shade(tunic, 0.6), 5, 0);
  if (variant === 5) s.box(-0.46, 0.5, 0.12, 0.3, 0.3, 0.3, shade(tunic, 0.6));
  return s;
}

function deadPlanetRuins() {
  const dust = hex(0x8e8478);
  const column = (height) => {
    const s = new Shape()
      .box(0, 0, 0, 2.4, 0.6, 2.4, shade(dust, 0.8))
      .drum(0, 0.6, 0, 0.8, height, dust, 6);
    return s.box(1.8, 0, 0.8, 1.2, 0.7, 2.6, shade(dust, 0.7));
  };
  const tower = new Shape()
    .box(0, 0, 0, 7, 14, 7, shade(dust, 0.75))
    .box(-1.2, 14, 1, 4, 6, 4.6, shade(dust, 0.65));
  for (const [x, z] of [
    [5, 2],
    [-5, 4],
    [3, -5],
  ])
    tower.box(x, 0, z, 2.4, 1.4, 2, shade(dust, 0.6));
  const dome = new Shape();
  dome
    .drum(0, 0, 0, 8, 2.6, shade(dust, 0.9), 8, 6.6)
    .drum(0, 2.6, 0, 6.6, 2, shade(dust, 0.8), 8, 4.6);
  dome.box(5, 0, 5, 3, 1.2, 2.4, shade(dust, 0.6));
  return {
    column_broken: column(3.2),
    column_tall: column(7.5),
    tower_shell: tower,
    dome_collapsed: dome,
    wall_fragment: new Shape()
      .box(0, 0, 0, 10, 4, 1.4, dust)
      .box(3.4, 4, 0, 3, 2.4, 1.4, shade(dust, 0.9))
      .box(-6, 0, 1.6, 2, 1, 2, shade(dust, 0.7)),
    rubble: (() => {
      const s = new Shape();
      const rand = random(5);
      for (let n = 0; n < 12; n += 1) {
        const size = 0.8 + rand() * 2;
        s.box(
          (rand() - 0.5) * 12,
          0,
          (rand() - 0.5) * 12,
          size,
          size * 0.6,
          size,
          shade(dust, 0.6 + rand() * 0.4),
        );
      }
      return s;
    })(),
  };
}

// ---------------------------------------------------------------------------
// Effect sprites: one per cataclysm and windfall, each its own shape and colour.
// ---------------------------------------------------------------------------
const soft = (d, edge = 1) => Math.max(0, 1 - d / edge) ** 2;
const SPRITES = {
  megadrought: (u, v) => {
    const crack =
      Math.abs(Math.sin(u * 7 + Math.sin(v * 5) * 1.4)) < 0.12 ||
      Math.abs(Math.sin(v * 6 + u * 2)) < 0.1;
    return [0.72, 0.52, 0.28, soft(Math.hypot(u, v)) * (crack ? 0.95 : 0.35)];
  },
  great_flood: (u, v) => [
    0.25,
    0.55,
    0.85,
    soft(Math.hypot(u, v * 1.6)) * (0.55 + 0.45 * Math.sin(v * 16 + Math.cos(u * 5) * 2)),
  ],
  earthquake: (u, v) => {
    const d = Math.hypot(u, v);
    return [0.55, 0.42, 0.3, Math.max(0, 1 - Math.abs(d - 0.62) / 0.3) * 0.9];
  },
  volcanic_winter: (u, v) => [
    0.33,
    0.32,
    0.34,
    soft(Math.hypot(u, v) + 0.12 * Math.sin(u * 9) * Math.cos(v * 8)) * 0.9,
  ],
  ice_age: (u, v) => {
    const angle = Math.atan2(v, u);
    const d = Math.hypot(u, v);
    const arm =
      Math.abs(Math.sin(angle * 3)) < 0.16 ||
      (Math.abs(d - 0.5) < 0.06 && Math.abs(Math.sin(angle * 3)) < 0.5);
    return [0.82, 0.93, 1, d < 0.92 && arm ? 0.95 : soft(d) * 0.2];
  },
  meteor_impact: (u, v) => {
    const along = (u - v) / 1.414;
    const across = (u + v) / 1.414;
    const head = soft(Math.hypot(u - 0.55, v + 0.55), 0.4);
    const tail =
      along < 0.8 && along > -0.9
        ? Math.max(0, 1 - Math.abs(across) / (0.05 + (along + 0.9) * 0.1)) * (along + 0.9) * 0.5
        : 0;
    return [1, 0.55 + head * 0.4, 0.15 + head * 0.6, Math.min(1, head + tail)];
  },
  plague: (u, v) => {
    const blot =
      soft(Math.hypot(u + 0.25, v - 0.1), 0.6) +
      soft(Math.hypot(u - 0.35, v + 0.3), 0.45) +
      soft(Math.hypot(u - 0.1, v - 0.45), 0.4);
    return [0.3, 0.4, 0.2, Math.min(0.9, blot)];
  },
  solar_storm: (u, v) => {
    const curtain = 0.5 + 0.5 * Math.sin(u * 11 + Math.sin(v * 3) * 2);
    const fade = Math.max(0, 1 - Math.abs(v)) * Math.max(0, 1 - Math.abs(u));
    return [0.25 + 0.5 * Math.max(0, -v), 0.95, 0.55 + 0.4 * Math.max(0, v), curtain * fade];
  },
  bumper_harvest: (u, v) => {
    const stalk = Math.abs(u) < 0.06 && v > -0.2;
    const ear = Math.abs(u) < 0.22 * (1 - Math.abs(v + 0.45) / 0.5) && v < 0 && v > -0.95;
    return [0.93, 0.76, 0.22, stalk || ear ? 0.95 : soft(Math.hypot(u, v)) * 0.15];
  },
  mild_decade: (u, v) => [
    0.62 + 0.3 * (v * 0.5 + 0.5),
    0.84,
    0.95 - 0.2 * (v * 0.5 + 0.5),
    soft(Math.hypot(u, v)) * 0.75,
  ],
  great_discovery: (u, v) => {
    const star =
      Math.max(0, 1 - Math.abs(u) * 9) * soft(Math.abs(v)) +
      Math.max(0, 1 - Math.abs(v) * 9) * soft(Math.abs(u));
    return [1, 0.97, 0.75, Math.min(1, star + soft(Math.hypot(u, v), 0.35))];
  },
  baby_boom: (u, v) => {
    const y = -v + 0.15;
    const heart = (u * u + y * y - 0.36) ** 3 - u * u * y * y * y * 0.9;
    return [0.98, 0.55, 0.68, heart < 0 ? 0.95 : soft(Math.hypot(u, v)) * 0.12];
  },
  rich_find: (u, v) => {
    const diamond = Math.abs(u) * 1.25 + Math.abs(v) < 0.7;
    return [1, 0.84 + 0.14 * (u > 0 ? 1 : 0), 0.25, diamond ? 0.95 : soft(Math.hypot(u, v)) * 0.25];
  },
  golden_age: (u, v) => [
    1,
    0.82,
    0.38,
    soft(Math.hypot(u, v)) * (0.7 + 0.3 * Math.cos(Math.atan2(v, u) * 12)),
  ],
};

// ---------------------------------------------------------------------------
async function build() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  for (const kind of ["river_valley", "coast", "mountain", "steppe"]) {
    await writeModel(`terrain_${kind}`, "terrain", { ground: terrainTile(kind) }, { size_m: TILE });
  }
  await writeModel("fog_bank", "fog", { fog: fogBank() }, { size_m: TILE });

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
      await writeModel(
        `settlement_${type}_${size}`,
        "settlement",
        { settlement: settlement(type, size) },
        { radius_m: SETTLEMENT_RADIUS[SIZES[size]] },
      );
    }
  }

  for (const id of Object.keys(PROJECTS)) {
    await writeModel(`project_${id}`, "project", projectParts(id), { footprint_m: FOOTPRINT });
  }

  await writeModel("monument", "monument", { monument: monument() });
  for (let variant = 0; variant < 6; variant += 1) {
    await writeModel(`figure_${variant + 1}`, "figure", { figure: figure(variant) });
  }
  await writeModel("ruins_dead_planet", "ruins", deadPlanetRuins());

  for (const [id, pixel] of Object.entries(SPRITES))
    writeSprite(`effect_${id}`, "effect", 64, pixel);
  writeSprite("glow", "light", 64, (u, v) => [1, 0.86, 0.55, soft(Math.hypot(u, v))]);

  // Budgets from the brief. A rebuild that breaks one fails here, not in review.
  const total = manifest.reduce((sum, asset) => sum + asset.bytes, 0);
  const problems = [];
  if (total > 12_000_000) problems.push(`kit is ${total} bytes, over 12 MB`);
  for (const asset of manifest) {
    if (asset.bytes > 1_500_000) problems.push(`${asset.file} is over 1.5 MB`);
    if (asset.pixels > 1024) problems.push(`${asset.file} is over 1024 px`);
    if (["settlement", "project"].includes(asset.category) && asset.largest_node_triangles > 5000) {
      problems.push(`${asset.file} has a model over 5,000 triangles`);
    }
    if (asset.category === "figure" && asset.triangles > 300)
      problems.push(`${asset.file} is over 300 triangles`);
  }
  if (problems.length > 0) throw new Error(problems.join("\n"));

  writeFileSync(
    path.join(OUT, "manifest.json"),
    `${JSON.stringify({ version: VERSION, unit: "metre", total_bytes: total, assets: manifest }, null, 2)}\n`,
  );
  process.stdout.write(
    `${manifest.length} assets, ${(total / 1024).toFixed(0)} KB, in ${path.relative(process.cwd(), OUT)}
`,
  );
}

await build();
