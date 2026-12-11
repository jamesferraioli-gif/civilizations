/**
 * Geometry for the world art kit: an indexed bag of triangles with a normal and
 * a colour on every vertex. Pieces from the KayKit packs and shapes made in code
 * both end up as one of these, and one of these becomes one node of a GLB.
 *
 * Colours are kept LINEAR (as glTF requires for COLOR_0). Colours written in code
 * are given as ordinary sRGB 0-255 triples and converted on the way in.
 */

/** sRGB 0-255 to linear 0-1. */
export const toLinear = (c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
export const rgb = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
export const shade = (color, factor) =>
  color.map((c) => Math.max(0, Math.min(255, Math.round(c * factor))));

/** A fixed random source, so a rebuild changes nothing. */
export function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Shape {
  constructor() {
    this.positions = [];
    this.normals = [];
    /** Linear 0-1. */
    this.colors = [];
    this.indices = [];
  }

  get vertexCount() {
    return this.positions.length / 3;
  }

  get triangles() {
    return this.indices.length / 3;
  }

  /** One flat triangle, colour in sRGB 0-255. */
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
    const linear = color.map(toLinear);
    const start = this.vertexCount;
    for (const p of [a, b, c]) {
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(nx, ny, nz);
      this.colors.push(linear[0], linear[1], linear[2]);
    }
    this.indices.push(start, start + 1, start + 2);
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
    const side = shade(color, 0.9);
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], color);
    this.quad([x0, y, z1], [x1, y, z1], [x1, y1, z1], [x0, y1, z1], side);
    this.quad([x1, y, z0], [x0, y, z0], [x0, y1, z0], [x1, y1, z0], side);
    this.quad([x1, y, z1], [x1, y, z0], [x1, y1, z0], [x1, y1, z1], shade(color, 0.85));
    this.quad([x0, y, z0], [x0, y, z1], [x0, y1, z1], [x0, y1, z0], shade(color, 0.85));
    return this;
  }

  /** A cylinder, cone (top 0) or tapered drum standing on y. */
  drum(x, y, z, radius, h, color, segments = 8, top = radius) {
    const ring = (r, height) =>
      Array.from({ length: segments }, (_, i) => {
        const angle = (i / segments) * Math.PI * 2;
        return [x + Math.sin(angle) * r, height, z + Math.cos(angle) * r];
      });
    const low = ring(radius, y);
    const high = ring(top, y + h);
    for (let i = 0; i < segments; i += 1) {
      const j = (i + 1) % segments;
      if (top > 0) {
        this.quad(low[i], low[j], high[j], high[i], color);
        this.tri([x, y + h, z], high[i], high[j], color);
      } else {
        this.tri(low[i], low[j], [x, y + h, z], color);
      }
    }
    return this;
  }

  /** A rounded dome: stacked drums. */
  dome(x, y, z, radius, color, segments = 8, steps = 3) {
    for (let i = 0; i < steps; i += 1) {
      const a0 = (i / steps) * (Math.PI / 2);
      const a1 = ((i + 1) / steps) * (Math.PI / 2);
      this.drum(
        x,
        y + Math.sin(a0) * radius,
        z,
        Math.cos(a0) * radius,
        (Math.sin(a1) - Math.sin(a0)) * radius,
        color,
        segments,
        Math.max(0, Math.cos(a1) * radius),
      );
    }
    return this;
  }

  /** A low ball: two domes, base to base. */
  ball(x, y, z, radius, color, segments = 8) {
    this.dome(x, y + radius, z, radius, color, segments, 2);
    const under = new Shape().dome(0, 0, 0, radius, color, segments, 2);
    return this.add(under, { x, y: y + radius, z, scale: [1, -1, 1] });
  }

  /**
   * Adds another shape, placed by `at`: x y z, a turn about Y (radians), a
   * scale (number or [x, y, z]), and optionally `color` (sRGB triple) to
   * multiply every colour by.
   */
  add(other, at = {}) {
    const { x = 0, y = 0, z = 0, turn = 0 } = at;
    const scale = Array.isArray(at.scale)
      ? at.scale
      : [at.scale ?? 1, at.scale ?? 1, at.scale ?? 1];
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const tint = at.color ? at.color.map(toLinear) : null;
    const flip = scale[0] * scale[1] * scale[2] < 0;
    const start = this.vertexCount;
    for (let i = 0; i < other.positions.length; i += 3) {
      const px = other.positions[i] * scale[0];
      const py = other.positions[i + 1] * scale[1];
      const pz = other.positions[i + 2] * scale[2];
      this.positions.push(x + px * cos + pz * sin, y + py, z - px * sin + pz * cos);
      // Normals go through the inverse of the scale, then the turn.
      let nx = other.normals[i] / scale[0];
      const ny = other.normals[i + 1] / scale[1];
      let nz = other.normals[i + 2] / scale[2];
      const rx = nx * cos + nz * sin;
      nz = -nx * sin + nz * cos;
      nx = rx;
      const length = Math.hypot(nx, ny, nz) || 1;
      this.normals.push(nx / length, ny / length, nz / length);
      for (let k = 0; k < 3; k += 1) {
        this.colors.push(other.colors[i + k] * (tint ? tint[k] : 1));
      }
    }
    for (let i = 0; i < other.indices.length; i += 3) {
      const [a, b, c] = [other.indices[i], other.indices[i + 1], other.indices[i + 2]];
      // A mirror turns triangles inside out: swap two corners to keep them facing out.
      if (flip) this.indices.push(start + a, start + c, start + b);
      else this.indices.push(start + a, start + b, start + c);
    }
    return this;
  }

  /** A copy with every colour changed by `change(r, g, b)` (linear 0-1, returns [r, g, b]). */
  recolor(change) {
    const copy = this.copy();
    for (let i = 0; i < copy.colors.length; i += 3) {
      const [r, g, b] = change(copy.colors[i], copy.colors[i + 1], copy.colors[i + 2]);
      copy.colors[i] = r;
      copy.colors[i + 1] = g;
      copy.colors[i + 2] = b;
    }
    return copy;
  }

  copy() {
    const copy = new Shape();
    copy.positions = [...this.positions];
    copy.normals = [...this.normals];
    copy.colors = [...this.colors];
    copy.indices = [...this.indices];
    return copy;
  }

  /** Only the triangles whose every corner passes `keep(x, y, z)`. */
  filter(keep) {
    const copy = new Shape();
    copy.positions = [...this.positions];
    copy.normals = [...this.normals];
    copy.colors = [...this.colors];
    const p = this.positions;
    for (let i = 0; i < this.indices.length; i += 3) {
      const corners = [this.indices[i], this.indices[i + 1], this.indices[i + 2]];
      if (corners.every((v) => keep(p[v * 3], p[v * 3 + 1], p[v * 3 + 2])))
        copy.indices.push(...corners);
    }
    return copy.compact();
  }

  /** Drops vertices no triangle uses. */
  compact() {
    const map = new Map();
    const out = new Shape();
    for (const v of this.indices) {
      if (!map.has(v)) {
        map.set(v, out.vertexCount);
        out.positions.push(
          this.positions[v * 3],
          this.positions[v * 3 + 1],
          this.positions[v * 3 + 2],
        );
        out.normals.push(this.normals[v * 3], this.normals[v * 3 + 1], this.normals[v * 3 + 2]);
        out.colors.push(this.colors[v * 3], this.colors[v * 3 + 1], this.colors[v * 3 + 2]);
      }
      out.indices.push(map.get(v));
    }
    return out;
  }

  bounds() {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < this.positions.length; i += 3) {
      for (let k = 0; k < 3; k += 1) {
        min[k] = Math.min(min[k], this.positions[i + k]);
        max[k] = Math.max(max[k], this.positions[i + k]);
      }
    }
    return { min, max };
  }
}
