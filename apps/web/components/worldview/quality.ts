/** How much the world view draws. Chosen for the device, and changeable by hand. */
export const TIERS = ["low", "medium", "high"] as const;
export type Tier = (typeof TIERS)[number];

export interface TierSettings {
  /** The most device pixels drawn per CSS pixel. */
  pixelRatio: number;
  /** The most individual figures drawn in one region. */
  figures: number;
  /** The most lights drawn for one region's crowd. */
  crowdLights: number;
  /** Particles per effect per region. */
  particles: number;
  antialias: boolean;
  /** Size of the shadow map in pixels. 0 draws no shadows. */
  shadows: number;
  /** Whether trees, rocks and hills are drawn on the land. */
  nature: boolean;
}

export const TIER_SETTINGS: Record<Tier, TierSettings> = {
  low: {
    pixelRatio: 1,
    figures: 400,
    crowdLights: 60,
    particles: 14,
    antialias: false,
    shadows: 0,
    nature: false,
  },
  medium: {
    pixelRatio: 1.5,
    figures: 1200,
    crowdLights: 160,
    particles: 40,
    antialias: true,
    shadows: 1024,
    nature: true,
  },
  high: {
    pixelRatio: 2,
    figures: 2500,
    crowdLights: 320,
    particles: 90,
    antialias: true,
    shadows: 2048,
    nature: true,
  },
};

/**
 * The shadow map to draw for a tier on this device. Phones get no more than
 * Medium's: the larger map drew stray, detached shadows on phone graphics chips,
 * while Medium's looked right. High keeps its other extras on a phone.
 */
export function shadowMapSize(tier: Tier, touch: boolean): number {
  const size = TIER_SETTINGS[tier].shadows;
  return touch ? Math.min(size, TIER_SETTINGS.medium.shadows) : size;
}

/** Whether the main pointer is a finger, as on a phone or tablet. */
export function isTouchDevice(): boolean {
  try {
    return window.matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}

export interface Capability {
  webgl2: boolean;
  /** Logical processor cores, when the browser says. */
  cores: number | null;
  /** Device memory in GB, when the browser says. */
  memory: number | null;
  /** The graphics renderer's name, when the browser says. */
  renderer: string | null;
}

const SOFTWARE = /swiftshader|llvmpipe|software|basic render/i;
export const MIN_CORES = 4;

/** What the device can do. Safe to call anywhere: it never throws. */
export function probeCapability(): Capability {
  let webgl2 = false;
  let renderer: string | null = null;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (gl) {
      webgl2 = true;
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : null;
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    webgl2 = false;
  }
  const nav = typeof navigator === "undefined" ? null : navigator;
  return {
    webgl2,
    cores: nav?.hardwareConcurrency ?? null,
    memory: (nav as { deviceMemory?: number } | null)?.deviceMemory ?? null,
    renderer,
  };
}

export type Verdict =
  /** 3D cannot run here at all. */
  | "needs_2d"
  /** 3D runs, but this looks like a slow device: offer 2D. */
  | "offer_2d"
  | "ok";

export function verdict(capability: Capability): Verdict {
  if (!capability.webgl2) return "needs_2d";
  const weak =
    (capability.cores !== null && capability.cores < MIN_CORES) ||
    (capability.renderer !== null && SOFTWARE.test(capability.renderer));
  return weak ? "offer_2d" : "ok";
}

/** The tier to start on. */
export function startingTier(capability: Capability): Tier {
  if (verdict(capability) !== "ok") return "low";
  if ((capability.cores ?? 8) < 8 || (capability.memory ?? 8) < 8) return "medium";
  return "high";
}

export const FRAME_WATCH = {
  /** Below this many frames a second is too slow... */
  slowFps: 20,
  /** ...once it has lasted this long. One slow frame never counts. */
  slowForMs: 5000,
} as const;

/**
 * Watches the frame rate. `add` takes the time each frame took and returns true
 * at the moment the view has been slow for long enough to say something.
 */
export class FrameWatch {
  private windowMs = 0;
  private frames = 0;
  private slowMs = 0;
  /** The average over the last full second. */
  fps = 60;

  add(frameMs: number): boolean {
    // A tab left in the background reports one huge frame. It says nothing about speed.
    if (frameMs > 1000) return false;
    this.windowMs += frameMs;
    this.frames += 1;
    if (this.windowMs < 1000) return false;
    this.fps = (this.frames * 1000) / this.windowMs;
    const elapsed = this.windowMs;
    this.windowMs = 0;
    this.frames = 0;
    if (this.fps >= FRAME_WATCH.slowFps) {
      this.slowMs = 0;
      return false;
    }
    this.slowMs += elapsed;
    if (this.slowMs < FRAME_WATCH.slowForMs) return false;
    this.slowMs = 0;
    return true;
  }
}

/** The tier below, or null from the lowest: then 2D is what is left to offer. */
export function lowerTier(tier: Tier): Tier | null {
  const index = TIERS.indexOf(tier);
  return index > 0 ? TIERS[index - 1]! : null;
}
