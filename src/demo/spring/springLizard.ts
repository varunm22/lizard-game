import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { wrapAngle } from '../../math/angles';
import type { InputState } from '../../input';
import { MOVEMENT as M } from '../../player/movement';
import { IGNORE_STEMS } from '../../world/terrain';
import { inOcean, WATER_Y } from '../../world/shore';

/**
 * The spring-suspended lizard of the demo (`spring-demo.html`): a dynamic Rapier body instead of the
 * game's kinematic character controller, after the Godot hermit crab demo. Nothing in the game uses it.
 *
 * - Four legs, each a ray down from a shoulder or hip to the ground, feeding a spring and damper
 *   that push the body up at that point. The body's height, pitch and roll come out of those forces,
 *   so it rocks onto rocks nose first, settles on uneven ground, and tips off a rim it overhangs.
 * - Walking is a force toward the wanted velocity along the body, with a capped acceleration, only
 *   while legs are on the ground. Turning (yaw) is the one thing set directly, as the crab's heading.
 * - In the sea it is buoyant (a little heavier than the water, so left alone it sinks slowly), drag
 *   eases it toward the swell's surge, and strokes push it along its facing.
 * - What the legs stand on gets pushed back (a pebble, floating driftwood).
 *
 * The capsule is the same as the game's (radius 12 mm, straight part 96 mm) and rides as high, so the
 * game's drawing code (`LizardVisual`) draws it unchanged through the same fields the controller has.
 */

/** Body centre above the feet when standing (m), as the game's capsule (`centreAboveFeet`). */
export const RIDE = M.bodyRadius + M.skin;
/** Gravity on the lizard (m/s²): the game's floaty 3.5, a touch more so landings come down firmly. */
const GRAVITY = 4;
/** Falling, gravity is this much stronger (the game's fallGravityScale). */
const FALL_SCALE = 1.3;
/** Mass (kg) of a lizard of this size. */
const MASS = 0.05;
/**
 * Moments of inertia (kg m²) about the body's own axes: pitch (x), yaw (y) and roll (z). The tail and
 * legs make it far harder to pitch than the bare capsule.
 */
const INERTIA = { pitch: MASS * 0.0025, yaw: MASS * 0.0025, roll: MASS * 0.0004 };

/** Where the legs are, from the body centre: along the body (+ toward the snout) and to each side (m). */
const LEGS = [
  { s: 0.036, side: 0.014 },
  { s: 0.036, side: -0.014 },
  { s: -0.034, side: 0.016 },
  { s: -0.034, side: -0.016 },
];
/** How far below its rest length a leg still reaches down to the ground (m). */
const LEG_REACH = 0.022;
/**
 * Each leg looks for ground from this far above the body centre (m), so a front leg finds the top of
 * a rock up to about the game's climb height (7.5 cm over the feet) and pulls the body up onto it.
 */
const LOOK_UP = 0.06;
/** How far ahead of its shoulder a front foot reaches for a ledge while pushing on (m): past the snout. */
const REACH_AHEAD = 0.035;
/** A top higher than this above the feet is a wall, not something to put a foot on (m). */
const CLIMB_MAX = 0.075;
/** Spring stiffness and damping per leg, as accelerations of the whole body (1/s², 1/s). */
const SPRING = 210;
const DAMPING = 10;
/** Most a leg can push (m/s² of the whole body), so a big step is a scramble, not a launch. */
const LEG_MAX = 22;

/** Walking: how quickly velocity eases to the wanted one (1/s), and the acceleration cap (m/s²). */
const DRIVE_GAIN = 14;
const DRIVE_MAX = 5;
/** Scrambling up, the legs haul harder (m/s²). */
const CLIMB_DRIVE_MAX = 9;
/** Standing still, the feet grip: the drive holds it still with this cap instead (m/s²). */
const GRIP_MAX = 9;
/** Yaw follows the heading this fast (1/s). */
const YAW_GAIN = 14;
/** Most the heading may run ahead of a body held from turning (radians). */
const HEADING_SLACK = 0.35;
/** Beyond these the body is turned back (radians): it leans up a face, but doesn't flip over. */
const MAX_PITCH = 1.0;
/** Head first down off something, it noses down only this far (radians). */
const MAX_PITCH_DOWN = 0.6;
const MAX_ROLL = 0.7;
/** In the air or the water, how fast it rights itself (1/s). */
const RIGHTING = 6;

/** Water: the lizard's density relative to sea water (just over, so it sinks slowly when still). */
const DENSITY = 1.09;
/** Drag toward the water's own motion (1/s), across and up and down. */
const DRAG = { horizontal: 2.4, vertical: 5 };
/** A stroke's push (1/s toward the stroke speed) and its cap (m/s²). */
const STROKE_GAIN = 5;
const STROKE_MAX = 2;
/**
 * The stroke aims at this many times the game's swim speed, since drag takes its share: at the
 * gains above the lizard cruises near the game's 0.14 m/s (0.24 with Shift).
 */
const STROKE_OVER = 1.5;
/** Fully under (submerged share) it swims; it stops once it's this little under with feet down. */
const SWIM_IN = 0.95;
const SWIM_OUT = 0.6;
/** Swimming, ground this deep under the surface or shallower (from its back, standing) can be stood on (m). */
const STAND_DEPTH = 0.006;
/** The capsule's friction on land, and in the water (where it slides off the bed rather than snag). */
const FRICTION = { land: 0.2, water: 0.02 };
/** The swell's surge along the shore-normal (m/s) and its period (s). */
export const SURGE = { speed: 0.035, period: 9 };

const UP = new THREE.Vector3(0, 1, 0);

export class SpringLizard {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;

  readonly position = new THREE.Vector3();
  readonly prevPosition = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  yaw: number;
  prevYaw: number;
  /** Where steering wants the body to face; the body's yaw is servoed to it. */
  private heading: number;
  grounded = false;
  landed = false;
  jumped = false;
  airTime = 0;
  turning = 0;
  bodyTurning = false;
  swimming = false;
  swimPitch = 0;
  private prevSwimPitch = 0;
  private tiltTimer = 0;
  private jumpHeld = false;
  /** After a jump, the legs don't push for this long (s). */
  private legsOff = 0;
  /** Scrambling up: the front feet are on something well above the hind feet. */
  climbing = false;
  /** While climbing, the height of the top the front feet are on, for the drawing. */
  climbTop: number | null = null;
  /** Legs on the ground last step (0 to 4). */
  legsDown = 0;
  /** How much of the body is under water (0 to 1). */
  submerged = 0;
  /** Each leg's gap from its hip to the ground last step (m), or null when it found none. For the readout. */
  readonly gaps: (number | null)[] = LEGS.map(() => null);
  /** Plants and the cold slow it in the game; the demo has neither, but the drawing reads it. */
  speedScale = 1;
  private clock = 0;

  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private w = new THREE.Vector3();
  private p = new THREE.Vector3();
  private r = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private side = new THREE.Vector3();
  private bodyUp = new THREE.Vector3();
  private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

  constructor(
    private world: RAPIER.World,
    feet: THREE.Vector3,
    yaw: number,
    groups: number,
  ) {
    this.yaw = this.prevYaw = this.heading = yaw;
    this.position.copy(feet).y += RIDE;
    this.prevPosition.copy(this.position);
    this.q.setFromAxisAngle(UP, yaw);
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(this.position.x, this.position.y, this.position.z)
        .setRotation(this.q)
        .setGravityScale(GRAVITY / 9.81)
        .setCanSleep(false)
        .setCcdEnabled(true)
        .setAdditionalMassProperties(MASS, { x: 0, y: 0, z: 0 }, { x: INERTIA.pitch, y: INERTIA.yaw, z: INERTIA.roll }, { x: 0, y: 0, z: 0, w: 1 }),
    );
    // The capsule's long axis (its Y) lies along the body's forward (+Z).
    const lay = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.capsule(M.bodyHalfLength, M.bodyRadius)
        .setRotation(lay)
        .setDensity(0)
        .setFriction(FRICTION.land)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setCollisionGroups(groups),
      this.body,
    );
  }

  get horizontalSpeed() {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  feetAt(alpha: number, out: THREE.Vector3) {
    return out.lerpVectors(this.prevPosition, this.position, alpha).setY(THREE.MathUtils.lerp(this.prevPosition.y, this.position.y, alpha) - RIDE);
  }

  yawAt(alpha: number) {
    return this.prevYaw + wrapAngle(this.yaw - this.prevYaw) * alpha;
  }

  swimPitchAt(alpha: number) {
    return THREE.MathUtils.lerp(this.prevSwimPitch, this.swimPitch, alpha);
  }

  /** Put it down standing at `feet`, facing `yaw`, still. */
  place(feet: THREE.Vector3, yaw: number) {
    this.position.copy(feet).y += RIDE;
    this.prevPosition.copy(this.position);
    this.yaw = this.prevYaw = this.heading = yaw;
    this.body.setTranslation(this.position, true);
    this.body.setRotation(this.q.setFromAxisAngle(UP, yaw), true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.swimming = false;
  }

  /** Apply this step's forces. Call before `world.step()`, then `afterStep()`. */
  step(dt: number, input: InputState) {
    this.clock += dt;
    this.prevPosition.copy(this.position);
    this.prevYaw = this.yaw;
    this.prevSwimPitch = this.swimPitch;
    this.landed = this.jumped = false;
    this.legsOff = Math.max(0, this.legsOff - dt);

    const t = this.body.translation();
    const rot = this.body.rotation();
    this.q.set(rot.x, rot.y, rot.z, rot.w);
    const lv = this.body.linvel();
    this.v.set(lv.x, lv.y, lv.z);
    const av = this.body.angvel();
    this.w.set(av.x, av.y, av.z);
    this.fwd.set(0, 0, 1).applyQuaternion(this.q);
    this.side.set(1, 0, 0).applyQuaternion(this.q);
    this.bodyUp.set(0, 1, 0).applyQuaternion(this.q);
    const m = MASS;

    // Water: how much of the body is under, and the sea's push.
    this.submerged = inOcean(t.x, t.z) ? THREE.MathUtils.clamp((WATER_Y - (t.y - M.bodyRadius)) / (2 * M.bodyRadius), 0, 1) : 0;
    const sub = this.submerged;
    if (sub > 0) {
      const surge = SURGE.speed * Math.sin((this.clock * 2 * Math.PI) / SURGE.period);
      this.impulse(0, GRAVITY * (sub / DENSITY) * m * dt, 0);
      this.impulse((surge - this.v.x) * DRAG.horizontal * sub * m * dt, -this.v.y * DRAG.vertical * sub * m * dt, -this.v.z * DRAG.horizontal * sub * m * dt);
    }
    // The way down out of a hop is quicker than the way up.
    if (sub === 0 && this.v.y < 0 && this.legsDown === 0) this.impulse(0, -GRAVITY * (FALL_SCALE - 1) * m * dt, 0);

    // Legs. Swimming, they only take hold of ground near the surface while pushing on toward it, so
    // the lizard climbs out onto a rock or walks up the beach, but drifting over the bed doesn't stand.
    const pushing = input.move.y > 0;
    let down = 0;
    let frontTop = -Infinity;
    let hindTop = Infinity;
    const normal = this.r.set(0, 0, 0);
    const reachable = this.legsOff > 0 ? [] : LEGS;
    const support = GRAVITY * Math.max(0, 1 - sub / DENSITY);
    const hits: { i: number; y: number; n: RAPIER.Vector; collider: RAPIER.Collider }[] = [];
    for (let i = 0; i < reachable.length; i++) {
      const leg = reachable[i];
      // The hip, on the body as it lies now.
      this.p.set(t.x, t.y, t.z).addScaledVector(this.fwd, leg.s).addScaledVector(this.side, leg.side);
      const look = this.headroom(this.p);
      this.ray.origin = { x: this.p.x, y: this.p.y + look, z: this.p.z };
      const hit = this.world.castRayAndGetNormal(this.ray, look + RIDE + LEG_REACH, true, undefined, IGNORE_STEMS, undefined, this.body);
      this.gaps[i] = null;
      if (!hit) continue;
      let groundY = this.p.y + look - hit.timeOfImpact;
      // Pushing on, a front foot reaches forward past the snout for a ledge to pull up onto.
      if (leg.s > 0 && pushing) {
        this.r.copy(this.p).addScaledVector(this.fwd, REACH_AHEAD);
        const above = this.headroom(this.r);
        this.ray.origin = { x: this.r.x, y: this.r.y + above, z: this.r.z };
        const ahead = this.world.castRay(this.ray, above + RIDE + LEG_REACH, true, undefined, IGNORE_STEMS, undefined, this.body);
        if (ahead) {
          const top = this.r.y + above - ahead.timeOfImpact;
          if (top > groundY && top - (t.y - RIDE) <= CLIMB_MAX) groundY = top;
        }
      }
      // Too high to step onto: a wall the capsule meets instead.
      if (groundY - (t.y - RIDE) > CLIMB_MAX) continue;
      // Swimming, a foot only takes hold where standing would bring its back up to the surface.
      if (this.swimming && !(pushing && groundY + RIDE + M.bodyRadius > WATER_Y - STAND_DEPTH)) continue;
      hits.push({ i, y: groundY, n: hit.normal, collider: hit.collider });
    }
    for (const h of hits) {
      const leg = LEGS[h.i];
      this.p.set(t.x, t.y, t.z).addScaledVector(this.fwd, leg.s).addScaledVector(this.side, leg.side);
      const gap = this.p.y - h.y;
      this.gaps[h.i] = gap;
      // The hip's own vertical speed, from the body's spin as well as its travel.
      this.r.set(this.p.x - t.x, this.p.y - t.y, this.p.z - t.z);
      const vy = this.v.y + (this.w.z * this.r.x - this.w.x * this.r.z);
      const a = THREE.MathUtils.clamp(support / hits.length + SPRING * (RIDE - gap) - DAMPING * vy, 0, LEG_MAX);
      const f = a * m * dt;
      this.body.applyImpulseAtPoint({ x: 0, y: f, z: 0 }, this.p, true);
      // Pushing off something loose pushes it down.
      const other = h.collider.parent();
      if (other && other.isDynamic()) other.applyImpulseAtPoint({ x: 0, y: -f, z: 0 }, { x: this.p.x, y: h.y, z: this.p.z }, true);
      normal.x += h.n.x;
      normal.y += h.n.y;
      normal.z += h.n.z;
      if (leg.s > 0) frontTop = Math.max(frontTop, h.y);
      else hindTop = Math.min(hindTop, h.y);
      down++;
    }
    const wasGrounded = this.grounded;
    this.legsDown = down;
    if (down > 0) normal.normalize();
    else normal.copy(UP);

    // Swimming starts once it's wholly under with no footing, and stops standing up out of the water.
    if (!this.swimming && sub >= SWIM_IN) {
      this.swimming = true;
      this.tiltTimer = 0;
    } else if (this.swimming && down >= 2 && sub < SWIM_OUT) {
      this.swimming = false;
    }
    this.grounded = !this.swimming && down >= 2;
    this.collider.setFriction(sub > 0.5 ? FRICTION.water : FRICTION.land);
    if (this.grounded && !wasGrounded && this.airTime > 0.12) this.landed = true;
    this.airTime = this.grounded || this.swimming ? 0 : this.airTime + dt;
    this.climbing = this.grounded && pushing && frontTop - hindTop > 0.015;
    this.climbTop = this.climbing ? frontTop : null;

    // Turning: tank steering as in the game, right input turning right (yaw decreasing). On land
    // the body only turns while moving forward or back; standing, left/right just turns the head.
    this.turning = input.move.x;
    this.bodyTurning = input.move.x !== 0 && (input.move.y !== 0 || this.swimming || down === 0);
    if (this.bodyTurning) this.heading = wrapAngle(this.heading - input.move.x * M.turnRate * dt);
    const yawNow = Math.atan2(this.fwd.x, this.fwd.z);
    const lag = wrapAngle(this.heading - yawNow);
    if (Math.abs(lag) > HEADING_SLACK) this.heading = wrapAngle(yawNow + Math.sign(lag) * HEADING_SLACK);
    const yawRate = wrapAngle(this.heading - yawNow) * YAW_GAIN;

    // Pitch and roll come from the legs on the ground; past the limits, or with no footing, the
    // body is turned back toward level (or the swimming tilt).
    const pitch = Math.asin(THREE.MathUtils.clamp(this.fwd.y, -1, 1));
    const roll = Math.asin(THREE.MathUtils.clamp(this.side.y, -1, 1));
    // The legs' pushes have just changed the spin: read it again. About the body's side axis it
    // raises the snout when negative; about its long axis, it rolls.
    const spun = this.body.angvel();
    this.w.set(spun.x, spun.y, spun.z);
    let pitchRate = this.w.dot(this.side);
    let rollRate = this.w.dot(this.fwd);
    if (this.swimming) {
      const jumpPressed = input.jump && !this.jumpHeld;
      if (jumpPressed) this.tiltTimer = M.swimTiltTime;
      this.tiltTimer = Math.max(0, this.tiltTimer - dt);
      const goal = this.tiltTimer > 0 ? M.swimTilt : 0;
      this.swimPitch += (goal - this.swimPitch) * (1 - Math.exp(-M.swimTiltRate * dt));
      pitchRate = -(this.swimPitch - pitch) * RIGHTING;
      rollRate = -roll * RIGHTING;
    } else {
      this.swimPitch += (0 - this.swimPitch) * (1 - Math.exp(-M.swimTiltRate * dt));
      if (down === 0) {
        pitchRate += (pitch * RIGHTING - pitchRate) * (1 - Math.exp(-RIGHTING * dt));
        rollRate += (-roll * RIGHTING - rollRate) * (1 - Math.exp(-RIGHTING * dt));
      }
      if (pitch > MAX_PITCH) pitchRate = (pitch - MAX_PITCH) * RIGHTING * 2;
      if (pitch < -MAX_PITCH_DOWN) pitchRate = (pitch + MAX_PITCH_DOWN) * RIGHTING * 2;
      if (Math.abs(roll) > MAX_ROLL) rollRate = -(Math.sign(roll) * (Math.abs(roll) - MAX_ROLL)) * RIGHTING * 2;
    }
    // Rebuild the spin from its three parts: pitch about the side axis, roll about the long axis,
    // yaw about straight up.
    this.w.copy(this.side).multiplyScalar(pitchRate).addScaledVector(this.fwd, rollRate);
    this.w.addScaledVector(UP, yawRate - this.w.y);
    this.body.setAngvel(this.w, true);

    // Moving.
    const forward = input.move.y;
    if (this.swimming) {
      const speed = (forward < 0 ? M.swimBackSpeed : input.run ? M.swimFastSpeed : M.swimSpeed) * STROKE_OVER;
      const fx = Math.sin(this.heading);
      const fz = Math.cos(this.heading);
      // The stroke drives along the facing, tilted up by the Space tilt; Space alone rises.
      const c = Math.cos(this.swimPitch);
      const sn = Math.sin(this.swimPitch);
      const up = this.swimPitch / M.swimTilt;
      const target = this.p.set(fx * c * forward * speed, Math.max(0, forward) * sn * speed + up * M.swimRiseSpeed, fz * c * forward * speed);
      this.r.copy(target).sub(this.v);
      // With no stroke drag alone acts; with no tilt the lizard neither dives nor rises by stroking.
      if (forward === 0) this.r.x = this.r.z = 0;
      if (up < 0.05) this.r.y = 0;
      this.r.multiplyScalar(STROKE_GAIN);
      if (this.r.length() > STROKE_MAX) this.r.setLength(STROKE_MAX);
      // The back stays under: no stroke up through the surface.
      if (t.y + M.bodyRadius > WATER_Y) this.r.y = Math.min(this.r.y, 0);
      this.impulse(this.r.x * m * dt, this.r.y * m * dt, this.r.z * m * dt);
    } else if (down > 0) {
      const speed = forward < 0 ? M.backSpeed : input.run ? M.runSpeed : M.walkSpeed;
      // Along the ground under the feet, in the direction it faces.
      // Scrambling up onto something, it drives along its own rearing body instead, up over the lip.
      const along = this.climbing ? this.p.copy(this.fwd) : this.p.set(Math.sin(yawNow), 0, Math.cos(yawNow));
      if (!this.climbing) along.addScaledVector(normal, -along.dot(normal));
      along.normalize().multiplyScalar(forward * speed);
      const dv = this.r.copy(along).sub(this.v);
      if (!this.climbing) dv.addScaledVector(normal, -dv.dot(normal));
      dv.multiplyScalar(DRIVE_GAIN);
      const cap = (forward === 0 ? GRIP_MAX : this.climbing ? CLIMB_DRIVE_MAX : DRIVE_MAX) * (down / LEGS.length);
      if (dv.length() > cap) dv.setLength(cap);
      this.impulse(dv.x * m * dt, dv.y * m * dt, dv.z * m * dt);

      // Jump: up off the ground, keeping the run's speed.
      const jumpPressed = input.jump && !this.jumpHeld;
      if (jumpPressed && this.grounded) {
        const vy = Math.sqrt(2 * GRAVITY * M.jumpHeight);
        this.impulse(0, (vy - this.v.y) * m, 0);
        this.legsOff = 0.15;
        this.jumped = true;
      }
    }
    // Let go of jump while still rising: a shorter hop.
    if (!this.swimming && down === 0 && !input.jump && this.v.y > 0) this.impulse(0, -GRAVITY * (M.jumpCutGravityScale - 1) * m * dt, 0);
    this.jumpHeld = input.jump;
  }

  /** Read back where the step left it. */
  afterStep() {
    const t = this.body.translation();
    this.position.set(t.x, t.y, t.z);
    const lv = this.body.linvel();
    this.velocity.set(lv.x, lv.y, lv.z);
    const rot = this.body.rotation();
    this.q.set(rot.x, rot.y, rot.z, rot.w);
    this.fwd.set(0, 0, 1).applyQuaternion(this.q);
    this.yaw = Math.atan2(this.fwd.x, this.fwd.z);
  }

  /** How far up from `p` a leg can look for ground before something overhead (m). */
  private headroom(p: THREE.Vector3) {
    this.ray.origin = { x: p.x, y: p.y, z: p.z };
    this.ray.dir = { x: 0, y: 1, z: 0 };
    const hit = this.world.castRay(this.ray, LOOK_UP, false, undefined, IGNORE_STEMS, undefined, this.body);
    this.ray.dir = { x: 0, y: -1, z: 0 };
    return hit ? Math.max(0, hit.timeOfImpact - 0.003) : LOOK_UP;
  }

  private impulse(x: number, y: number, z: number) {
    this.body.applyImpulse({ x, y, z }, true);
  }
}
