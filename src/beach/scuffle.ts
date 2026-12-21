import { MOVEMENT as M } from '../player/movement';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Face-offs on the lek are bodies, not a mini-game (the user's ask 2026-12-21: "organic", the normal
 * controls, a goal you can see). Two lizards touching push along the line between their bodies; the
 * stronger one holds and the weaker one is slid back, through the real world, off ledges and down
 * slopes. Strength is weight (a male drawn bigger is heavier), how squarely each faces the other,
 * whether each is pushing on or bracing, the slope between them, and the lizard's warmth. A lunge
 * (Shift) that lands knocks the other back; one that misses leaves the lunger off balance.
 * Everything here is pure: `Rivals` applies it to the bodies.
 */

/** The midline a lizard's body is drawn round, level: its centre, heading, and the scale it's drawn at. */
export interface Flat {
  x: number;
  z: number;
  yaw: number;
  scale: number;
}

/** Half the straight middle of a body drawn at `scale`, and its radius (m). */
export const halfOf = (scale: number) => M.bodyHalfLength * scale;
export const radiusOf = (scale: number) => M.bodyRadius * scale;

/** Their bodies this near (m, skin to skin) are touching. */
export const TOUCH = 0.006;

/**
 * How the two bodies meet: the gap between them (m, skin to skin; negative overlapping), the unit
 * normal from b to a, and how squarely each faces the other (1 head on, 0 side on or turned away).
 */
export function meet(a: Flat, b: Flat): { gap: number; nx: number; nz: number; aFaces: number; bFaces: number } {
  const ha = halfOf(a.scale);
  const hb = halfOf(b.scale);
  const ax = Math.sin(a.yaw);
  const az = Math.cos(a.yaw);
  const bx = Math.sin(b.yaw);
  const bz = Math.cos(b.yaw);
  // Closest points between the two midlines (segments a.x ± ha·a, b.x ± hb·b), level.
  const rx = a.x - b.x;
  const rz = a.z - b.z;
  const d = ax * bx + az * bz;
  const e = ax * rx + az * rz;
  const f = bx * rx + bz * rz;
  const den = 1 - d * d;
  let s = den > 1e-6 ? clamp((d * f - e) / den, -ha, ha) : 0;
  let t = clamp(f + d * s, -hb, hb);
  s = clamp(d * t - e, -ha, ha);
  t = clamp(f + d * s, -hb, hb);
  let nx = rx + ax * s - bx * t;
  let nz = rz + az * s - bz * t;
  const dist = Math.hypot(nx, nz);
  if (dist > 1e-6) {
    nx /= dist;
    nz /= dist;
  } else {
    const c = Math.hypot(rx, rz) || 1;
    nx = rx / c || 1;
    nz = rz / c;
  }
  return {
    gap: dist - radiusOf(a.scale) - radiusOf(b.scale),
    nx,
    nz,
    aFaces: Math.max(0, -(ax * nx + az * nz)),
    bFaces: Math.max(0, bx * nx + bz * nz),
  };
}

/** How each male fights: his weight against the lizard's, how hard he braces and pushes, how fast he turns, and his way of fighting. */
export interface Temper {
  mass: number;
  /** Braced, standing his ground (0 to about 1): what a push must beat before it moves him. */
  brace: number;
  /** How hard he pushes on when he does. */
  push: number;
  /** How fast he turns to face the lizard (rad/s). */
  turn: number;
  /**
   * 'rush': runs at the lizard, shoves, falls back to his rock; never braces. 'lunge': braces on his
   * rock, then rears (the tell) and lunges, off balance after. 'wall': heavy, braced, pushes back
   * slowly, and comes off his rock to chase an intruder away.
   */
  tactic: 'rush' | 'lunge' | 'wall';
  /** A gape (F) at him makes him hesitate this long (s). */
  gape: number;
  /** His rock is won by being up on its top, him off it, this long (s); his retaking it, the same. */
  hold: number;
}

export const TEMPERS = {
  young: { mass: 1, brace: 0.15, push: 1.1, turn: 3, tactic: 'rush', gape: 1.2, hold: 1.5 },
  seasoned: { mass: 1.69, brace: 0.8, push: 0.9, turn: 2.4, tactic: 'lunge', gape: 0.7, hold: 1.8 },
  old: { mass: 3.06, brace: 1.2, push: 1.0, turn: 0.8, tactic: 'wall', gape: 0.5, hold: 3.5 },
} as const satisfies Record<string, Temper>;

/** At strength 1 over the other's, the weaker is slid back this fast (m/s). */
export const SHOVE_SPEED = 0.22;
/** The fastest a shove slides the weaker (m/s), approached smoothly. */
export const SHOVE_MAX = 0.3;
/** A landed lunge knocks the other back at up to this (m/s), easing off at `KNOCK_EASE` (1/s); this fast, or faster, it tumbles. */
export const BUTT_SPEED = 0.55;
export const KNOCK_EASE = 7;
export const TUMBLE = 0.3;
/** A tumbling lizard can't push or brace for this long (s); a lunge that misses leaves the lunger off balance this long. */
export const TUMBLE_TIME = 0.55;
export const MISS_TIME = 0.45;
/** A lunge reaches this far (m, skin to skin) for this long after it starts (s). */
export const LUNGE_REACH = 0.03;
export const LUNGE_WINDOW = 0.2;

/** How much the slope between them helps the higher one (dy, m, from it down to the other): up to half again. */
export function uphill(dy: number): number {
  return 1 + 0.5 * clamp(dy / 0.03, -1, 1);
}

/** One side of a push: how hard it pushes on (0 to 1, facing scaled), how it braces, its weight, and the slope and vigour on its side. */
export interface Side {
  push: number;
  brace: number;
  mass: number;
  /** Uphill and vigour, multiplied. */
  k: number;
  faces: number;
}

/**
 * One step of two bodies pushing: how fast (m/s) the first is slid back along the normal (positive),
 * or the second (negative). Each pushes with its weight times its push, squarely only facing the
 * other; the winner's surplus must beat the loser's brace (also only facing), and moves it the
 * slower the heavier it is.
 */
export function shove(a: Side, b: Side): number {
  const fa = 0.3 + 0.7 * a.faces;
  const fb = 0.3 + 0.7 * b.faces;
  const pa = a.push * a.mass * a.k * fa;
  const pb = b.push * b.mass * b.k * fb;
  const drive = pa - pb;
  // However much stronger, a shove tops out at a steady push (`SHOVE_MAX`), not a catapult.
  const top = (v: number) => SHOVE_MAX * Math.tanh(v / SHOVE_MAX);
  if (drive > 0) return -top((Math.max(0, drive - b.brace * b.mass * b.k * fb) / b.mass) * SHOVE_SPEED);
  return top((Math.max(0, -drive - a.brace * a.mass * a.k * fa) / a.mass) * SHOVE_SPEED);
}

/**
 * A lunge from `by` landing on `on`: how fast `on` is knocked back (m/s), and how fast `by`
 * bounces off a braced, heavier body. Off balance, `on` takes it half again.
 */
export function butt(by: Side, on: Side & { offBalance: boolean }): { knock: number; bounce: number } {
  const held = on.offBalance ? 0 : on.brace * on.faces;
  const knock = (BUTT_SPEED * by.k * Math.sqrt(by.mass / on.mass) * (on.offBalance ? 1.5 : 1) * (1 - 0.55 * Math.min(1, held))) / Math.max(0.7, on.k);
  const bounce = 0.35 * BUTT_SPEED * Math.min(1, held) * Math.sqrt(on.mass / by.mass);
  return { knock, bounce };
}
