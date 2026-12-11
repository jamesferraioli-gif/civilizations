/** The effect sprites and the glow: small PNGs drawn by formula. */
import { Buffer } from "node:buffer";
import { deflateSync } from "node:zlib";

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

/** A square PNG from a function of (u, v) in -1..1 returning [r, g, b, a] in 0..1. */
export function spritePng(size, pixel) {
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
  return png;
}

// ---------------------------------------------------------------------------
// Effect sprites: one per cataclysm and windfall, each its own shape and colour.
// ---------------------------------------------------------------------------
export const soft = (d, edge = 1) => Math.max(0, 1 - d / edge) ** 2;
export const SPRITES = {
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
