import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { groundHeight, IGNORE_STEMS } from '../world/terrain';
import { LIZARD_GAIT_SPEED, LIZARD_SWIM_SPEED, type LizardModel } from './lizardModel';
import type { PlayerController } from './controller';
import type { MoveState } from './state';
import { fitSpine, type SpineFit } from './spineFit';
import { LegReach } from './legReach';
import { BodyClearance } from './bodyClearance';
import { castSurfaceRay } from '../world/exactSurface';

/**
 * On the tortoise's shell, how fast the drawn body's height over the shell eases to the physics
 * body's (per second). The physics body jostles on the bobbing shell by a fraction of a millimetre
 * from step to step, and is a step out from the shell as drawn between steps; the drawn body sits
 * steady on the drawn shell instead and moves with it exactly.
 */
const SHELL_SETTLE_RATE = 4;
/** How fast the side-to-side tilt eases onto a new ground slope (per second, exponential). */
const TILT_RATE = 12;
/** Steepest side-to-side tilt the body follows; beyond it the lizard stays more upright. */
const MAX_TILT = (35 * Math.PI) / 180;
/**
 * The surface is sampled at these points along the body (m from the physics centre, + toward the
 * snout), tail tip (-0.1245) to snout. The spine fit interpolates between them.
 */
const SAMPLES = Array.from({ length: 14 }, (_, i) => -0.125 + (i * 0.195) / 13);
/**
 * Rays start this far above the physics feet height. Within the capsule's footprint nothing can sit
 * between there and the body, so whatever a ray hits is under the lizard, not beside it.
 */
const SAMPLE_UP = 0.025;
const SAMPLE_DOWN = 0.1;
/** Climbing, the front of the body reaches this far ahead for the top, so the front feet lead. */
const CLIMB_LOOKAHEAD = 0.025;
/**
 * The spine fit follows ground up to about 30 degrees by bending at the hips and chest. On anything
 * steeper (climbing out of the water up a rock face) the whole body leans with the face first, by as
 * much as it's steeper than LEAN_FROM (radians), up to MAX_LEAN, and the fit works in that leaning
 * frame. The lean eases at LEAN_RATE per second.
 */
const LEAN_FROM = 0.45;
const MAX_LEAN = 1.1;
const LEAN_RATE = 14;
/** How far under the body the hind feet can hang and still set the lean (m). */
const LEAN_HANG = 0.06;
/** How fast sampled heights ease to new values (per second): smooths stepping over an edge. */
const SURFACE_RATE = 30;
/**
 * Head turn at full turn input (radians): standing still, left/right only turns the head, so it goes
 * further; on the move the head leads the body's turn. Eases in and out at HEAD_TURN_RATE per second.
 */
const HEAD_LOOK = 0.8;
const HEAD_LEAD = 0.3;
const HEAD_TURN_RATE = 10;
/** How fast the legs start or stop reaching for the ground on landing and take-off (per second). */
const REACH_RATE = 15;
/** Feet look for the surface this far above and below where the pose put them. */
const FOOT_PROBE = 0.012;
const CROSS_FADE: Partial<Record<MoveState, number>> = { jump: 0.08, land: 0.06, fall: 0.15, swim: 0.3 };
/**
 * Swimming, the drawn body is raised this much so it sits centred on the physics capsule (on land
 * the feet hold it lower), and eases there at SWIM_LIFT_RATE per second.
 */
const SWIM_LIFT = 0.01;
const SWIM_LIFT_RATE = 6;
/** Tail beat rate when drifting with no swimming input, relative to the clip. */
const SWIM_IDLE_RATE = 0.4;
/** In low detail, the surface is sampled once every this many frames. */
const LOW_DETAIL_EVERY = 4;

const UP = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);

/**
 * Draws the lizard where the physics capsule is: interpolated position and facing, the spine fitted
 * to the surface under it so the feet stand on it and the body bends over rims and up steps, tilted
 * side to side with the ground, and the clip for the current movement state with gait playback
 * scaled to ground speed so the feet don't skate. Never moves the capsule.
 */
export class LizardVisual {
  private normal = UP.clone();
  private targetNormal = new THREE.Vector3();
  private feet = new THREE.Vector3();
  private yawQ = new THREE.Quaternion();
  private rollQ = new THREE.Quaternion();
  private pitchQ = new THREE.Quaternion();
  private local = new THREE.Vector3();
  /** Up off the face the body leans with; straight up on anything gentler. */
  private bodyUp = UP.clone();
  private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  /** Surface height at each sample, relative to the physics feet height, eased. */
  private heights = SAMPLES.map(() => 0);
  private hindSlope = 0;
  /** How far the body leans back with a steep face under it (radians, positive raises the snout), and the surface in that frame. */
  private lean = 0;
  private leaning = SAMPLES.map((s) => ({ s, y: 0 }));
  private sampleUp = SAMPLE_UP;
  private legs: LegReach;
  readonly clearance: BodyClearance;
  private reach = 1;
  private swimLift = 0;
  private footRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  /** On the shell, the drawn feet's eased height over it; null when not standing on it. */
  private shellGap: number | null = null;
  /** The spine fit drawn last frame. */
  fit: SpineFit | null = null;
  /**
   * Knocked down by the hawk: it plays the collapse, rolling onto its side, and lies limp. The body
   * isn't fitted to the ground then (it lies straight, tilted with the ground under it) and the legs
   * don't reach for it.
   */
  downed = false;
  /**
   * Off screen or far off (the other iguanas): the surface is sampled only every LOW_DETAIL_EVERY
   * frames, and the legs aren't fitted to it nor the body kept out of the rock. Movement and physics
   * don't depend on it.
   */
  lowDetail = false;
  private lowFrame = 0;

  constructor(
    readonly model: LizardModel,
    private player: PlayerController,
    private world: RAPIER.World,
  ) {
    this.legs = new LegReach(model);
    this.clearance = new BodyClearance(model, world, player.body);
  }

  update(state: MoveState, alpha: number, dt: number) {
    const p = this.player;
    p.feetAt(alpha, this.feet);
    this.settleOnShell(dt);
    const yaw = p.yawAt(alpha);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    // Climbing, look down from above the top so the front feet find it before the body is up.
    const top = p.climbTop;
    this.sampleUp = top === null ? SAMPLE_UP : Math.max(SAMPLE_UP, top - this.feet.y + 0.005);

    // Sample the surface along the body. In the air or the water the body just straightens. In low
    // detail, only every LOW_DETAIL_EVERY frames, holding the last samples in between.
    const standing = p.grounded && !p.swimming && !this.downed;
    const resample = !this.lowDetail || this.lowFrame++ % LOW_DETAIL_EVERY === 0;
    if (resample) this.sampleSurface(standing, fx, fz, this.lowDetail ? dt * LOW_DETAIL_EVERY : dt);

    this.leanWithFace(standing, dt);
    // Up a face it's already leaning on, the feet are on it and don't reach ahead.
    const ahead = top === null ? 0 : CLIMB_LOOKAHEAD * Math.max(0, 1 - Math.abs(this.lean) / LEAN_FROM);
    const fit = (this.fit = fitSpine(this.model.rig, (s) => this.surfaceAt(s > 0 ? s + ahead : s), this.hindSlope - this.lean));
    const bend = this.model.bend;
    bend.chest = fit.chest - fit.hips;
    bend.neck = fit.neck - fit.chest;
    bend.head = fit.head - fit.neck;
    bend.tail1 = fit.tail[0] - fit.hips;
    bend.tail2 = fit.tail[1] - fit.tail[0];
    bend.tail3 = fit.tail[2] - fit.tail[1];
    bend.tail4 = fit.tail[3] - fit.tail[2];

    // Side-to-side tilt from the ground normal in the lizard's own frame; pitch from the fit.
    this.yawQ.setFromAxisAngle(UP, yaw);
    this.local.copy(this.normal).applyQuaternion(this.rollQ.copy(this.yawQ).invert());
    this.rollQ.setFromAxisAngle(Z, Math.atan2(-this.local.x, this.local.y));
    this.pitchQ.setFromAxisAngle(X, -fit.hips - this.lean - p.swimPitchAt(alpha));
    this.swimLift += ((p.swimming ? SWIM_LIFT : 0) - this.swimLift) * (1 - Math.exp(-SWIM_LIFT_RATE * dt));
    const back = fit.rootY * Math.sin(this.lean);
    this.model.root.position.copy(this.feet);
    this.model.root.position.x -= fx * back;
    this.model.root.position.z -= fz * back;
    this.model.root.position.y += fit.rootY * Math.cos(this.lean) + this.swimLift;
    this.bodyUp.set(-fx * Math.sin(this.lean), Math.cos(this.lean), -fz * Math.sin(this.lean));
    this.model.root.quaternion.copy(this.yawQ).multiply(this.rollQ).multiply(this.pitchQ);

    this.model.play(this.downed ? 'collapse' : state, this.downed ? 0.1 : (CROSS_FADE[state] ?? 0.2));
    if (state === 'walk' || state === 'run') {
      const speed = p.climbing ? p.velocity.length() : p.horizontalSpeed;
      this.model.setRate(THREE.MathUtils.clamp(speed / LIZARD_GAIT_SPEED[state], 0.3, 5));
    } else if (state === 'swim') {
      // Beat the tail with the swimming speed, and briskly while rising, which the tail drives.
      const effort = Math.max(p.horizontalSpeed / LIZARD_SWIM_SPEED, p.velocity.y > 0 ? 1 : 0);
      this.model.setRate(THREE.MathUtils.clamp(effort, SWIM_IDLE_RATE, 2));
    }
    // Lead turns with the head: turning right (positive input) swings the head to the lizard's right.
    const goal = p.turning * (p.bodyTurning ? HEAD_LEAD : HEAD_LOOK);
    this.model.headTurn += (goal - this.model.headTurn) * (1 - Math.exp(-HEAD_TURN_RATE * dt));
    this.model.update(dt);
    this.reach += ((standing ? 1 : 0) - this.reach) * (1 - Math.exp(-REACH_RATE * dt));
    // Far off, the feet keep the clip's pose and nothing is pushed out of the rock: too small to see.
    if (this.lowDetail) return;
    this.legs.apply((x, y, z) => this.footGround(x, y, z), this.reach);
    if (!this.downed) this.clearance.apply(dt);
  }

  /** Sample the surface under the body, easing the heights, the ground normal and the hind slope toward it. */
  private sampleSurface(standing: boolean, fx: number, fz: number, dt: number) {
    const p = this.player;
    const ease = 1 - Math.exp(-SURFACE_RATE * dt);
    this.targetNormal.copy(UP);
    let hindSlope = 0;
    for (let i = 0; i < SAMPLES.length; i++) {
      let h = 0;
      if (standing) {
        const hit = this.cast(this.feet.x + fx * SAMPLES[i], this.feet.z + fz * SAMPLES[i]);
        h = hit === null ? -SAMPLE_DOWN : this.sampleUp - hit.timeOfImpact;
        // Ground rising steeply ahead is above where the ray starts, which then misses it.
        const ground = groundHeight(this.feet.x + fx * SAMPLES[i], this.feet.z + fz * SAMPLES[i]);
        if (ground !== null) h = Math.max(h, ground - this.feet.y);
      }
      this.heights[i] += (h - this.heights[i]) * ease;
    }
    if (this.downed && p.grounded) {
      const centre = this.cast(this.feet.x, this.feet.z);
      if (centre) this.targetNormal.set(centre.normal.x, centre.normal.y, centre.normal.z);
    }
    if (standing) {
      const centre = this.cast(this.feet.x, this.feet.z);
      if (centre) this.targetNormal.set(centre.normal.x, centre.normal.y, centre.normal.z);
      const hind = this.model.rig.hindFoot.s;
      const hindHit = this.cast(this.feet.x + fx * hind, this.feet.z + fz * hind);
      if (hindHit) {
        // Ground rising toward the snout leans the normal back (against the facing).
        this.local.set(hindHit.normal.x, hindHit.normal.y, hindHit.normal.z);
        hindSlope = Math.atan2(-(this.local.x * fx + this.local.z * fz), this.local.y);
      }
    }
    this.hindSlope += (hindSlope - this.hindSlope) * ease;
    const angle = this.targetNormal.angleTo(UP);
    if (angle > MAX_TILT) this.targetNormal.lerp(UP, 1 - MAX_TILT / angle).normalize();
    this.normal.lerp(this.targetNormal, 1 - Math.exp(-TILT_RATE * dt)).normalize();
  }

  /** On the shell, draw the feet at an eased height over it instead of the physics body's. */
  private settleOnShell(dt: number) {
    const p = this.player;
    const hit = p.grounded && !p.swimming ? this.castFrom(this.feet.x, this.feet.y + SAMPLE_UP, this.feet.z, SAMPLE_UP + SAMPLE_DOWN) : null;
    if (!hit?.exact) {
      this.shellGap = null;
      return;
    }
    const surface = this.feet.y + SAMPLE_UP - hit.timeOfImpact;
    const gap = this.feet.y - surface;
    this.shellGap = this.shellGap === null ? gap : this.shellGap + (gap - this.shellGap) * (1 - Math.exp(-SHELL_SETTLE_RATE * dt));
    this.feet.y = surface + this.shellGap;
  }

  /**
   * Lean the body back or forward with a face too steep for the spine to follow by bending, and
   * turn the sampled surface into that leaning frame (about the feet under the body's centre).
   */
  private leanWithFace(standing: boolean, dt: number) {
    const { hindFoot, frontFoot } = this.model.rig;
    const at = (s: number) => {
      const t = (s - SAMPLES[0]) / (SAMPLES[1] - SAMPLES[0]);
      const i = Math.min(Math.floor(t), SAMPLES.length - 2);
      return this.heights[i] + (this.heights[i + 1] - this.heights[i]) * (t - i);
    };
    // Over a drop the feet hang rather than reach down it, so only what's near the body's height counts.
    const slope = Math.atan2(at(frontFoot.s) - Math.max(at(hindFoot.s), -LEAN_HANG), frontFoot.s - hindFoot.s);
    const goal = standing ? THREE.MathUtils.clamp(slope - LEAN_FROM, 0, MAX_LEAN) : 0;
    this.lean += (goal - this.lean) * (1 - Math.exp(-LEAN_RATE * dt));
    if (this.lean < 1e-3) this.lean = 0;
    const c = Math.cos(this.lean);
    const n = Math.sin(this.lean);
    SAMPLES.forEach((s, i) => {
      this.leaning[i].s = s * c + this.heights[i] * n;
      this.leaning[i].y = this.heights[i] * c - s * n;
    });
  }

  /** The surface just under a foot, or null if it's out of the leg's reach. */
  private footGround(x: number, y: number, z: number): number | null {
    const u = this.bodyUp;
    this.footRay.origin = { x: x + u.x * FOOT_PROBE, y: y + u.y * FOOT_PROBE, z: z + u.z * FOOT_PROBE };
    this.footRay.dir = { x: -u.x, y: -u.y, z: -u.z };
    const hit = castSurfaceRay(this.world, this.footRay, 2 * FOOT_PROBE, IGNORE_STEMS, this.player.body);
    return hit && hit.timeOfImpact > 0 ? y + FOOT_PROBE - hit.timeOfImpact : null;
  }

  private cast(x: number, z: number) {
    return this.castFrom(x, this.feet.y + this.sampleUp, z, this.sampleUp + SAMPLE_DOWN);
  }

  private castFrom(x: number, y: number, z: number, length: number) {
    this.ray.origin = { x, y, z };
    return castSurfaceRay(this.world, this.ray, length, IGNORE_STEMS, this.player.body);
  }

  /** Eased surface height at `s` along the body in its leaning frame, linear between samples. */
  private surfaceAt(s: number): number {
    const p = this.leaning;
    let i = 0;
    while (i < p.length - 2 && p[i + 1].s < s) i++;
    const t = THREE.MathUtils.clamp((s - p[i].s) / Math.max(1e-6, p[i + 1].s - p[i].s), 0, 1);
    return p[i].y + (p[i + 1].y - p[i].y) * t;
  }
}
