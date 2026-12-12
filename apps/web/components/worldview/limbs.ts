/**
 * What a person's arms and legs do, and what they carry, at one moment.
 *
 * The tools are always those of the person's job, which is what they did last
 * year: a worker carries a hoe out to the fields, digs, and brings a basket of
 * the harvest home; a builder carries a plank to the site and hammers; an
 * explorer walks with a staff and a pack and shades their eyes at the edge of
 * the land; a migrant carries everything they own in a bundle and waves at the
 * end of the road; a learner sits with a scroll and puts a hand up now and
 * then; a rester sits by the fire with a bowl. Someone new just walks about.
 *
 * Like motion.ts, this is plain maths from the pose and the clock: the same
 * moment always gives the same posture, on every screen.
 */
import { type Activity, DIG_RATE, HAMMER_RATE, type Pose } from "./motion";

/** Everything someone can carry. Order matters: it is the order of the meshes. */
export const TOOLS = [
  "hoe",
  "basket",
  "hammer",
  "plank",
  "staff",
  "pack",
  "bundle",
  "scroll",
  "bowl",
] as const;
export type ToolId = (typeof TOOLS)[number];

/** Which hand holds a tool, or "body" for what is worn or shouldered. */
export const TOOL_GRIP: Record<ToolId, "right" | "left" | "body"> = {
  hoe: "right",
  basket: "left",
  hammer: "right",
  plank: "body",
  staff: "right",
  pack: "body",
  bundle: "body",
  scroll: "left",
  bowl: "right",
};

/**
 * A limb's turn at its joint, in radians: `swing` about the side-to-side axis
 * (negative brings it forward), then `spread` about the front-to-back axis
 * (outwards is negative for the left, positive for the right).
 */
export interface Joint {
  swing: number;
  spread: number;
}

export interface Limbs {
  armL: Joint;
  armR: Joint;
  legL: Joint;
  legR: Joint;
  /** Sitting on the ground: the body drops by the length of the legs. */
  seated: boolean;
  /** What is carried right now. */
  tools: readonly ToolId[];
  /** How far a hand tool is tipped forward in the hand, in radians. */
  toolTilt: number;
}

/** The tools of each job, carried all day, coming and going. */
export const JOB_TOOLS: Record<Activity, readonly ToolId[]> = {
  work: ["hoe"],
  build: ["hammer"],
  explore: ["staff", "pack"],
  migrate: ["bundle"],
  learn: ["scroll"],
  rest: ["bowl"],
  idle: [],
};

const joint = (swing: number, spread = 0): Joint => ({ swing, spread });
const HANGING_L = joint(0, -0.08);
const STANDING = joint(0);
/** Legs out in front, for sitting on the ground. */
const SITTING_L = joint(-1.45, -0.1);
const SITTING_R = joint(-1.45, 0.1);
/** Knees out, for sitting cross-legged. */
const CROSSED_L = joint(-1.35, -0.6);
const CROSSED_R = joint(-1.35, 0.6);

/** Smoothly 0 most of the time and 1 for a short while every `period` seconds. */
function now_and_then(beat: number, period: number, offset: number): number {
  const s = Math.sin((beat / period) * Math.PI * 2 + offset);
  return Math.max(0, (s - 0.86) / 0.14);
}

export function limbs(activity: Activity, pose: Pose, seed: number): Limbs {
  const jobTools = JOB_TOOLS[activity];

  if (pose.doing === "walking") {
    const swing = Math.sin(pose.step) * 0.6;
    const legs = { legL: joint(swing), legR: joint(-swing) };
    const armsSwinging = { armL: joint(-swing * 0.7, -0.08), armR: joint(swing * 0.7, 0.08) };
    switch (activity) {
      case "work":
        // A hoe over the shoulder on the way out; home with the harvest too.
        return {
          ...legs,
          armL: pose.trip === "back" ? joint(-0.12, -0.12) : armsSwinging.armL,
          armR: joint(-0.5 + swing * 0.15, 0.1),
          seated: false,
          tools: pose.trip === "back" ? ["hoe", "basket"] : jobTools,
          toolTilt: -1.1,
        };
      case "build":
        // A plank on the shoulder going out, steadied with the left hand.
        return {
          ...legs,
          armL: pose.trip === "out" ? joint(0, -2.75) : armsSwinging.armL,
          armR: joint(swing * 0.5, 0.08),
          seated: false,
          tools: pose.trip === "out" ? ["hammer", "plank"] : jobTools,
          toolTilt: -0.3,
        };
      case "explore":
        // The staff goes forward with each stride.
        return {
          ...legs,
          armL: armsSwinging.armL,
          armR: joint(-0.35 - swing * 0.25, 0.12),
          seated: false,
          tools: jobTools,
          toolTilt: 0.35,
        };
      case "migrate":
        // Both hands on the straps of the bundle.
        return {
          ...legs,
          armL: joint(-0.25, -0.35),
          armR: joint(-0.25, 0.35),
          seated: false,
          tools: jobTools,
          toolTilt: 0,
        };
      case "learn":
        return {
          ...legs,
          armL: joint(-0.7, -0.1),
          armR: armsSwinging.armR,
          seated: false,
          tools: jobTools,
          toolTilt: 0,
        };
      case "rest":
        return {
          ...legs,
          armL: armsSwinging.armL,
          armR: joint(-0.6, 0.1),
          seated: false,
          tools: jobTools,
          toolTilt: 0,
        };
      default:
        return { ...legs, ...armsSwinging, seated: false, tools: jobTools, toolTilt: 0 };
    }
  }

  const beat = pose.beat;
  const offset = (seed % 97) / 15;

  switch (pose.doing) {
    case "work": {
      // Both hands on the hoe: up high, then down into the ground, in time with
      // the body bending.
      const dig = Math.sin(beat * DIG_RATE);
      const arms = -1.55 + dig * 0.85;
      return {
        armL: joint(arms, -0.18),
        armR: joint(arms, 0.18),
        legL: joint(-0.25),
        legR: joint(0.2),
        seated: false,
        tools: jobTools,
        toolTilt: -0.9,
      };
    }
    case "build": {
      // Up, and strike. The left hand holds the work steady.
      const stroke = Math.sin(beat * HAMMER_RATE);
      return {
        armL: joint(-0.9, -0.1),
        armR: joint(-1.5 - stroke * 0.75, 0.1),
        legL: joint(-0.15),
        legR: joint(0.15),
        seated: false,
        tools: jobTools,
        toolTilt: -1.2,
      };
    }
    case "rest": {
      // Sitting by the fire, bowl in hand, eating now and then.
      const eat = now_and_then(beat, 6, offset);
      return {
        armL: joint(-0.6, -0.25),
        armR: joint(-0.8 - eat * 1.1, 0.15),
        legL: SITTING_L,
        legR: SITTING_R,
        seated: true,
        tools: jobTools,
        toolTilt: 0,
      };
    }
    case "learn": {
      // Cross-legged with a scroll; a hand goes up with a question now and then.
      const question = now_and_then(beat, 11, offset);
      return {
        armL: joint(-1.0, -0.2),
        armR: joint(-0.4 - question * 2.6, 0.12),
        legL: CROSSED_L,
        legR: CROSSED_R,
        seated: true,
        tools: jobTools,
        toolTilt: 0,
      };
    }
    case "explore": {
      // At the edge of the land: leaning on the staff, a hand over the eyes.
      return {
        armL: joint(-2.55, 0.45),
        armR: joint(-0.25, 0.12),
        legL: STANDING,
        legR: joint(0.1),
        seated: false,
        tools: jobTools,
        toolTilt: 0.2,
      };
    }
    case "migrate": {
      // At the end of the road, a last wave goodbye.
      return {
        armL: joint(-0.25, -0.35),
        armR: joint(0, 2.5 + Math.sin(beat * 7) * 0.3),
        legL: STANDING,
        legR: STANDING,
        seated: false,
        tools: jobTools,
        toolTilt: 0,
      };
    }
    default: {
      // New here: looking about, with a wave now and then.
      const wave = now_and_then(beat, 9, offset);
      return {
        armL: HANGING_L,
        armR: joint(0, 0.08 + wave * (2.4 + Math.sin(beat * 8) * 0.3)),
        legL: STANDING,
        legR: STANDING,
        seated: false,
        tools: jobTools,
        toolTilt: 0,
      };
    }
  }
}
