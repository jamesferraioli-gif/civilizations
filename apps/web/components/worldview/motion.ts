/**
 * How people move about. Each person lives at a home spot and spends their day
 * acting out what they did in the last resolved year: walking out to the
 * fields to work, to a site to build, to the edge of the land to explore, to
 * the fire to rest, to the teaching circle to learn, or along the road out of
 * the region to migrate. Then they walk home, and the day starts again.
 *
 * Everything comes from the person's seed and the clock: no state is kept and
 * nothing is asked of the server. The same seed and time always give the same
 * pose, so a reload, another viewer and a replay all agree.
 */
import { seeded } from "./layout";

export const ACTIVITIES = ["work", "explore", "build", "rest", "learn", "migrate", "idle"] as const;
export type Activity = (typeof ACTIVITIES)[number];

/** A figure's place and posture at one moment, relative to its region's centre. */
export interface Pose {
  x: number;
  z: number;
  /** Lift off the ground: the bounce of a step, or below 0 when sitting. */
  y: number;
  /** Which way the figure faces, about the vertical. */
  turn: number;
  /** Leaning forward (bending to dig) or back. */
  lean: number;
  /** Rocking side to side, as a walker does. */
  rock: number;
  /** Height as a share of standing height: below 1 when sitting or stooping. */
  squash: number;
  /** What the figure is doing at this moment. */
  doing: "walking" | Activity;
  /** Where in the day: setting out, at it, coming home, or standing at home. */
  trip: "out" | "at" | "back" | "home";
  /** The stride's phase in radians while walking, for swinging the legs; 0 otherwise. */
  step: number;
  /** Seconds into the activity, for its own rhythm (digging, hammering); 0 while walking. */
  beat: number;
}

/** What a region offers people to walk to. Every distance is in metres from its centre. */
export interface Grounds {
  /** How far out the houses reach. People live within it. */
  homeRadius: number;
  /** Where the building site is, when the region has a project. */
  buildSite: [number, number] | null;
}

/** How long one day of activity lasts, in seconds, and how it is split. */
const DAY = {
  work: 46,
  build: 40,
  rest: 50,
  learn: 44,
  explore: 76,
  migrate: 70,
  idle: 34,
} as const;
/** Strokes a second, in radians: the body and the arms keep the same beat. */
export const DIG_RATE = 2.4;
export const HAMMER_RATE = 7;
/** Share of the day spent walking out, then doing, then walking back. */
const OUT = 0.18;
const BACK = 0.82;
const WALK_BOUNCE = 0.22;
/** The teaching circle and the fields sit in fixed directions for the whole region. */
const LEARN_ANGLE = -2.2;
const FIELD_ANGLE = 1.15;
const FIELD_SPREAD = 1.4;

/** The activity for a figure, from what it did last year. Unknown or none: it potters about. */
export function activityOf(lastAction: string | null | undefined): Activity {
  return ACTIVITIES.includes(lastAction as Activity) ? (lastAction as Activity) : "idle";
}

const ease = (t: number) => t * t * (3 - 2 * t);

/** Where a person's day takes them, fixed by their seed. */
export function destination(
  activity: Activity,
  seed: number,
  home: [number, number],
  grounds: Grounds,
): [number, number] {
  const random = seeded(seed ^ 0x5bd1e995);
  const angle = random() * Math.PI * 2;
  const r = grounds.homeRadius;
  switch (activity) {
    case "work": {
      // Out to the fields, beyond the houses, on one side of the settlement.
      const a = FIELD_ANGLE + (random() - 0.5) * FIELD_SPREAD;
      const d = r + 5 + random() * 16;
      return [Math.sin(a) * d, Math.cos(a) * d];
    }
    case "build": {
      const [sx, sz] = grounds.buildSite ?? [Math.sin(angle) * r * 0.8, Math.cos(angle) * r * 0.8];
      return [sx + (random() - 0.5) * 12, sz + (random() - 0.5) * 12];
    }
    case "explore": {
      // To the edge of the land, and a look at what lies beyond.
      const d = 72 + random() * 20;
      return [Math.sin(angle) * d, Math.cos(angle) * d];
    }
    case "migrate": {
      // Everyone leaving heads the same way, down the one road out.
      const a = 2.6 + (random() - 0.5) * 0.25;
      const d = 82 + random() * 10;
      return [Math.sin(a) * d, Math.cos(a) * d];
    }
    case "rest": {
      // Round the fire in the middle.
      const d = 4 + random() * 5;
      return [Math.sin(angle) * d, Math.cos(angle) * d];
    }
    case "learn": {
      // A ring round the teacher's spot.
      const cx = Math.sin(LEARN_ANGLE) * r * 0.55;
      const cz = Math.cos(LEARN_ANGLE) * r * 0.55;
      const d = 2.5 + random() * 2.5;
      return [cx + Math.sin(angle) * d, cz + Math.cos(angle) * d];
    }
    default: {
      // Potter about near home.
      const d = 3 + random() * 6;
      return [home[0] + Math.sin(angle) * d, home[1] + Math.cos(angle) * d];
    }
  }
}

/** The teaching circle's middle: learners face it. */
export function learningSpot(grounds: Grounds): [number, number] {
  return [
    Math.sin(LEARN_ANGLE) * grounds.homeRadius * 0.55,
    Math.cos(LEARN_ANGLE) * grounds.homeRadius * 0.55,
  ];
}

/**
 * A figure's pose at `time` seconds. `home` is where it lives and `homeTurn`
 * which way it faces there. With `still`, it stands at home, as for people who
 * ask their device for less motion.
 */
export function pose(
  activity: Activity,
  seed: number,
  home: [number, number],
  homeTurn: number,
  grounds: Grounds,
  time: number,
  still = false,
): Pose {
  const standing: Pose = {
    x: home[0],
    z: home[1],
    y: 0,
    turn: homeTurn,
    lean: 0,
    rock: 0,
    squash: 1,
    doing: activity,
    trip: "home",
    step: 0,
    beat: 0,
  };
  if (still) return standing;

  const length = DAY[activity];
  // Each person starts their day at a different moment, so a crowd is never in step.
  const offset = (seed % 10007) / 10007;
  const day = (time / length + offset) % 1;
  const [tx, tz] = destination(activity, seed, home, grounds);
  const stride = 2.6 + (seed % 7) * 0.12;
  const step = time * stride * 2.2 + (seed % 13);

  const walking = (
    from: [number, number],
    to: [number, number],
    t: number,
    trip: "out" | "back",
  ): Pose => {
    const e = ease(t);
    return {
      x: from[0] + (to[0] - from[0]) * e,
      z: from[1] + (to[1] - from[1]) * e,
      y: Math.abs(Math.sin(step)) * WALK_BOUNCE,
      turn: Math.atan2(to[0] - from[0], to[1] - from[1]),
      lean: 0.06,
      rock: Math.sin(step) * 0.12,
      squash: 1,
      doing: "walking",
      trip,
      step,
      beat: 0,
    };
  };

  if (day < OUT) return walking(home, [tx, tz], day / OUT, "out");
  if (day > BACK) return walking([tx, tz], home, (day - BACK) / (1 - BACK), "back");

  // At the destination, doing the thing.
  const t = time + (seed % 101);
  const at = {
    x: tx,
    z: tz,
    y: 0,
    rock: 0,
    squash: 1,
    doing: activity,
    trip: "at",
    step: 0,
    beat: t,
  } as const;
  const facing = Math.atan2(tx - home[0], tz - home[1]);
  switch (activity) {
    case "work":
      // Bending to dig and straightening, over and over.
      return { ...at, turn: facing, lean: 0.3 + Math.sin(t * DIG_RATE) * 0.22 };
    case "build":
      // Quick hammer strokes.
      return {
        ...at,
        turn: facing + Math.PI,
        lean: 0.12 + Math.max(0, Math.sin(t * HAMMER_RATE)) * 0.12,
      };
    case "rest": {
      // Sitting by the fire, facing it, gently swaying.
      return {
        ...at,
        turn: Math.atan2(-tx, -tz),
        rock: Math.sin(t * 0.9) * 0.05,
        lean: 0,
      };
    }
    case "learn": {
      const [cx, cz] = learningSpot(grounds);
      // Facing the teacher, nodding now and then.
      return {
        ...at,
        turn: Math.atan2(cx - tx, cz - tz),
        lean: Math.max(0, Math.sin(t * 1.3)) * 0.08,
      };
    }
    case "explore":
    case "migrate": {
      // A slow look around at the far edge before turning back.
      return { ...at, turn: facing + Math.sin(t * 0.6) * 1.1, lean: -0.05 };
    }
    default: {
      // Pottering: a little shuffle and a look about.
      return {
        ...at,
        turn: homeTurn + Math.sin(t * 0.5) * 0.8,
        rock: Math.sin(t * 1.7) * 0.04,
        lean: 0,
      };
    }
  }
}

/** How people describe what someone did. */
export const ACTIVITY_TEXT: Record<Activity, string> = {
  work: "Working the fields",
  explore: "Exploring",
  build: "Building",
  rest: "Resting",
  learn: "Learning",
  migrate: "Setting out to migrate",
  idle: "New here",
};
