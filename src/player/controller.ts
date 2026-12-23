import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { wrapAngle } from '../math/angles';
import type { InputState } from '../input';
import { MOVEMENT as M, centreAboveFeet } from './movement';
import { WATER_Y, waterDepth } from '../world/shore';
import { ANIMAL_GROUP, groundHeight, IGNORE_STEMS, IGUANA_GROUP, PLANT_STEM_GROUP, RIVAL_GROUP } from '../world/terrain';
import { riderOf } from './ride';

/**
 * The player's physics: a capsule lying along the lizard's body on Rapier's kinematic character
 * controller. Steering is
 * tank-style: left/right turns the lizard (in place when standing still), forward/back moves it
 * along its facing with acceleration. Vertical velocity (gravity, jumps) is integrated here. Rapier resolves collisions, slopes, steps and ground snapping.
 * Once the whole body is under water it swims instead: see `stepSwim`.
 */
/** Lays the capsule's long axis (Y) along the lizard's forward axis (+Z). */
const LAY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
const UP = new THREE.Vector3(0, 1, 0);

/** A step's downward move larger than this (m) is a fall, not walking down a slope. */
const FREE_FALL_DROP = 0.002;
/** Upward drift (m per step) the controller adds keeping its skin off a slope while sliding down it. */
const GRIP_LIFT = 1e-4;
/**
 * The capsule can rest on one end across a rim (half on a log, the rest over the drop), which a
 * lizard can't: it tips off. With nothing within this far under its centre, but something under one
 * end, it slides toward the overhang at TIP_SPEED until it falls.
 */
const SUPPORT_REACH = 0.015;
const TIP_SPEED = 0.15;
/** Where support is checked, from the centre along the facing (the capsule's straight part ends at ±0.048). */
const SUPPORT_CHECKS = [-0.058, -0.03, 0.03, 0.058];
/**
 * With none of those supported, these closer-spaced checks along the straight part tell balancing
 * on a bump between them (standing) from touching something only with an end cap, like the face of
 * a rock it landed against (not standing).
 */
const RESTING_CHECKS = Array.from({ length: 11 }, (_, i) => -0.05 + i * 0.01);
/**
 * Climbing: walking into something whose top is between CLIMB_MIN and CLIMB_MAX above the feet
 * (the log, the mid rock; autostep handles lower), with room to lie on top, scrambles up onto it.
 * Landing short with only the front of the body on a rim pulls up onto it the same way. The rim is
 * the first top found stepping out from the centre to CLIMB_SCAN.
 */
const CLIMB_MIN = 0.015;
const CLIMB_MAX = 0.075;
/** A front-only perch can pull up onto a top this far below the body's feet height. */
const PERCH_DROP = 0.03;
const CLIMB_SCAN = 0.12;
/** How far past the face the climb carries the centre, so the hind feet end up on top too. */
const CLIMB_OVER = 0.03;
/** How much further onto a domed top the climb may go looking for room to lie down (m). */
const CLIMB_ONTO_DOME = 0.06;
/** How far above a domed top the body may end the climb, to settle down onto it (m). */
const CLIMB_LIFT = 0.016;
/** A top this close to the ground's height (m) is the ground. */
const BANK_MATCH = 0.002;
/** Climbing a bank in one go (`bankReach`): how far ahead it looks for a place the body fits (m), and in what steps. */
const BANK_SCAN = 0.24;
const BANK_STEP = 0.01;
/** Half the length of ground (m) that has to lie clear under the level body there: the capsule's own. */
const BANK_ROOM = 0.06;
/** Climb time: a base plus this much per metre of height. */
const CLIMB_BASE_TIME = 0.2;
const CLIMB_TIME_PER_M = 6;
/**
 * From the water, a climb out waits until it has pushed on the face this long (s), and stops where
 * it is if forward is let go: nosing up to the side of a tide pool to graze doesn't haul it out.
 */
const WET_CLIMB_PUSH = 0.4;

/**
 * Rapier's controller can jam on a rounded or flat top it's resting on (another lizard's back, the
 * top of a cactus): every pass of its sweep hits that top at once and nothing moves, even straight
 * along it, and on some gentle slopes of the ground it creeps at a fraction of the pace. Asked to move
 * this much (m) and getting under JAM_SHARE of it, blocked only by ground it could walk up met within
 * JAM_TOI (m), it tries again without sinking, and then lifted this much clear of the top.
 */
const JAM_MOVE = 1e-4;
const JAM_SHARE = 0.5;
const JAM_TOI = 1e-3;
const JAM_LIFTS = [0, 5e-4];
/** Lifts tried when stopped dead against the ground and something else at once (see `step`). */
const WEDGE_LIFTS = [5e-4, 2e-3];
/**
 * Held up by an animal (a snake's coil, a tail across the way: thin rounded parts the controller
 * can't step onto, walkable or not), it clambers over: lifted by up to most of a body's thickness, a
 * little more each try.
 */
const ANIMAL_JAM_LIFTS = [0, 5e-4, 2e-3, 4e-3, 7e-3];

/**
 * Hopping off a cactus top (`hopOff`): up this high (m) and carried along at this speed (m/s) until
 * it lands, about 12 cm out at the height of the top: past the rim with the whole body, whichever way it lay.
 */
const HOP_HEIGHT = 0.03;
/**
 * A big animal shoving the lizard (`shove` with `knock`) leaves it moving on the way it was pushed, as
 * fast as it was pushed up to this (m/s), so it stumbles clear and slows (`groundDecel`) rather than
 * stopping dead the moment the animal does.
 */
const KNOCK_MAX = 0.5;
const HOP_SPEED = 0.5;

const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

export class PlayerController {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  private kcc: RAPIER.KinematicCharacterController;

  /** Capsule centre now and one physics step ago, for render interpolation. */
  readonly position = new THREE.Vector3();
  readonly prevPosition = new THREE.Vector3();
  /** Velocity actually achieved last step (after collisions), m/s. */
  readonly velocity = new THREE.Vector3();
  /** Direction the lizard faces, as a yaw about +Y where 0 faces +Z. */
  yaw = 0;
  prevYaw = 0;
  grounded = false;
  /** True for exactly one step: the step the character touched down. */
  landed = false;
  /** True for exactly one step: the step a jump started. */
  jumped = false;
  /** Seconds since leaving the ground (0 while grounded). */
  airTime = 0;
  /** How long (s) the last fall that ended in `landed` was in the air. */
  lastAirTime = 0;
  /** Turn input this step, -1 (left) to 1 (right); the visual turns the head into it. */
  turning = 0;
  /** True when the body itself turned this step (only while moving forward or back, or swimming). */
  bodyTurning = false;
  /** Swimming: the whole body went under water and hasn't stood up out of it since. */
  swimming = false;
  /** Swimming pitch (radians, positive raises the snout): Space tilts the lizard up for a moment. */
  swimPitch = 0;
  prevSwimPitch = 0;

  /** The climb in progress. */
  private climb: { from: THREE.Vector3; to: THREE.Vector3; t: number; duration: number; top: number; bank: boolean; wet: boolean; path?: number[] } | null = null;
  /** How long it has been pushing forward against something it can't get past (s). */
  private pushTime = 0;
  /** Forward input last step was mostly stopped by something ahead. */
  private blockedAhead = false;
  private vy = 0;
  private sinceGrounded = Infinity;
  private sinceJumpPressed = Infinity;
  private jumpHeld = false;
  private jumping = false;
  /** Hopping off a cactus: the level velocity it's carried at until it lands (m/s), and whether the hop starts next step. */
  private fling: { x: number; z: number } | null = null;
  private hopNext = false;
  /** Seconds left of the upward tilt Space started while swimming. */
  private tiltTimer = 0;
  /**
   * Swimming velocity the stroke is aiming for (m/s), eased by drag. Kept apart from the velocity
   * achieved: pressed against the sloping bed most of each stroke is absorbed, and easing from
   * what got through would never build up enough speed to glide up and out.
   */
  private swim = new THREE.Vector3();
  /** Scratch: where a turn refused nose-on tries again from, a touch further back. */
  private backoff = new THREE.Vector3();
  /** Scratch: the rise that frees a swimmer wedged in a crease of the bed. */
  private unwedge = new THREE.Vector3();
  private desired = new THREE.Vector3();
  /** Movement handed over by whatever the lizard stands on (the tortoise's shell), applied next step. */
  private carried = { x: 0, y: 0, z: 0, yaw: 0 };
  /** How far big animals shoved it since the last step (`shove` with `knock`), to carry on from. */
  private knock = { x: 0, z: 0 };
  /** The slide a knock left it in (m/s), on top of its own movement. */
  private slide = { x: 0, z: 0 };
  /** Carried this step: riding something that moves, and how far it carried it along the ground (this step or the last, whichever is more). */
  private riding = false;
  private carriedLevel = 0;
  private lastCarriedLevel = 0;
  /** Collision groups standing still checks against (Rapier's packed membership and filter); default everything. */
  stillGroups: number | undefined = undefined;
  /** The animal part it's standing on, if any (set by `Ride` before each step). */
  mount: RAPIER.Collider | null = null;
  /** Collision groups moving checks against; default everything. */
  moveGroups: number | undefined = undefined;
  /** What it can climb onto (Rapier's packed membership and filter): anything but plant stems by default. */
  climbGroups = IGNORE_STEMS;
  /**
   * How high (m) it climbs steep bare ground out of the water (feet below the surface) in one go, up
   * to a place its whole body fits; on dry land it doesn't, or it would clamber over every bump. 0 leaves
   * banks to the CLIMB_MAX climbs, which can leave it clinging partway up one taller than that. Only
   * the beach sets it: the other stages' cracks and channels are barriers because their banks aren't climbable.
   */
  bankReach = 0;
  /**
   * Whether a climb out of the water waits for a firm push and stops when forward is let go
   * (`WET_CLIMB_PUSH`): for the player, grazing at a pool's side. Other lizards (iguanas, hatchlings, rivals) climb at once.
   */
  wetClimbsHesitate = true;
  /** Colliders the last step's move on land ran into from the side. */
  readonly blockers: RAPIER.Collider[] = [];
  /** Speed multiplier from what the lizard is pushing through (vegetation) and how cold it is; 1 in the open and warm. */
  speedScale = 1;
  private world: RAPIER.World;
  private rot = new THREE.Quaternion();
  private supportRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private clearRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
  /** Turning is checked against everything but the terrain, which the controller lifts the body off. */
  private turnBlocker = (c: RAPIER.Collider) => c.shapeType() !== RAPIER.ShapeType.HeightField;

  /** `groups` are the body's collision groups (Rapier's packed membership and filter); default everything. */
  constructor(world: RAPIER.World, feet: THREE.Vector3, groups?: number) {
    this.position.copy(feet).y += centreAboveFeet();
    this.prevPosition.copy(this.position);
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(this.position.x, this.position.y, this.position.z),
    );
    const shape = RAPIER.ColliderDesc.capsule(M.bodyHalfLength, M.bodyRadius);
    if (groups !== undefined) shape.setCollisionGroups(groups);
    this.collider = world.createCollider(shape, this.body);
    this.world = world;
    this.body.setRotation(this.bodyRotation(this.yaw), true);

    const kcc = world.createCharacterController(M.skin);
    kcc.setUp({ x: 0, y: 1, z: 0 });
    kcc.setMaxSlopeClimbAngle(M.maxSlopeClimb);
    kcc.setMinSlopeSlideAngle(M.minSlopeSlide);
    kcc.enableAutostep(M.stepHeight, M.stepMinWidth, false);
    kcc.enableSnapToGround(M.snapToGround);
    kcc.setSlideEnabled(true);
    this.kcc = kcc;
  }

  /** Advance one fixed step. */
  step(dt: number, input: InputState) {
    this.prevPosition.copy(this.position);
    this.prevYaw = this.yaw;
    this.prevSwimPitch = this.swimPitch;
    this.landed = this.jumped = false;
    this.blockers.length = 0;
    if (this.hopNext) {
      this.jumped = true;
      this.hopNext = false;
    }
    this.applyCarry();
    const kx = this.knock.x;
    const kz = this.knock.z;
    this.knock.x = this.knock.z = 0;
    if (this.climb || this.swimming) this.slide.x = this.slide.z = 0;
    // Let go partway up out of the water: it stays where it got to (and slips back in from there).
    if (this.climb?.wet && this.wetClimbsHesitate && input.move.y <= 0) {
      this.climb = null;
      this.pushTime = 0;
    }
    if (this.climb) {
      this.stepClimb(dt);
      return;
    }
    // Walked or fell in deep enough to be wholly under: swim.
    if (this.swimming || this.submerged() > 0) {
      if (!this.swimming) {
        this.swimming = true;
        this.jumping = false;
        this.fling = null;
        this.tiltTimer = 0;
        this.swim.copy(this.velocity);
        // Snapping down onto the bed would drop a sinking swimmer the last centimetre at once.
        this.kcc.disableSnapToGround();
      }
      this.stepSwim(dt, input);
      return;
    }

    // Turn: right input turns right, which is clockwise seen from above (yaw decreasing). The body
    // only turns while moving forward or back; standing still, left/right just turns the head.
    this.turn(dt, input.move.x, input.move.y !== 0);

    // Horizontal: accelerate toward forward/back input along the facing.
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const forward = input.move.y;
    const speed = (forward < 0 ? M.backSpeed : input.run ? M.runSpeed : M.walkSpeed) * this.speedScale;
    const tx = forward * fx * speed;
    const tz = forward * fz * speed;
    const hasInput = forward !== 0;
    // Balanced on one end of the body over a rim isn't standing: it tips off, unless it climbs.
    // Nothing under the body at all (landed leaning on a steep face by the snout or tail) isn't
    // standing either: gravity takes it, so it slides off the face instead of hanging there.
    const support = this.grounded ? this.overhang(fx, fz) : 0;
    const tip = support ?? 0;
    const standing = this.grounded;
    if (support !== 0) this.grounded = false;
    // Front-only support (landed short) pulls up, unless backing away.
    const perched = tip === -1 && forward >= 0;
    const pushing = this.pushingToClimb(dt, forward);
    if (((standing && pushing) || perched) && this.startClimb(fx, fz, perched)) {
      this.stepClimb(dt);
      return;
    }
    const accel = !this.grounded ? M.airAccel : hasInput ? M.groundAccel : M.groundDecel;
    let vx = this.velocity.x;
    let vz = this.velocity.z;
    // Shoved last step: it slides on that way at the speed of the push, at least, slowing as its feet
    // catch. The slide isn't its own motion, so like a ride it never shows in its velocity (gait, or
    // what a snake or hawk sees moving).
    const knocked = Math.hypot(kx, kz);
    if (knocked > 0) {
      const want = Math.min(KNOCK_MAX, knocked / dt) - (this.slide.x * kx + this.slide.z * kz) / knocked;
      if (want > 0) {
        this.slide.x += (want * kx) / knocked;
        this.slide.z += (want * kz) / knocked;
      }
    }
    const sliding = Math.hypot(this.slide.x, this.slide.z);
    if (sliding > 0 && this.grounded) {
      const k = Math.max(0, sliding - M.groundDecel * dt) / sliding;
      this.slide.x *= k;
      this.slide.z *= k;
    }
    const sx = this.slide.x;
    const sz = this.slide.z;
    const dvx = tx - vx;
    const dvz = tz - vz;
    const dv = Math.hypot(dvx, dvz);
    const maxDv = accel * dt;
    if (dv <= maxDv) {
      vx = tx;
      vz = tz;
    } else {
      vx += (dvx / dv) * maxDv;
      vz += (dvz / dv) * maxDv;
    }
    if (tip !== 0 && (vx * fx + vz * fz) * tip < TIP_SPEED) {
      const add = TIP_SPEED * tip - (vx * fx + vz * fz);
      vx += add * fx;
      vz += add * fz;
    }
    // Hopping off a cactus, it's carried clear whatever the controls say.
    if (this.fling) {
      vx = this.fling.x;
      vz = this.fling.z;
    }

    // Vertical: buffered, coyote-timed jumps and asymmetric gravity.
    const jumpPressed = input.jump && !this.jumpHeld;
    this.jumpHeld = input.jump;
    this.sinceJumpPressed = jumpPressed ? 0 : this.sinceJumpPressed + dt;
    this.sinceGrounded = this.grounded ? 0 : this.sinceGrounded + dt;

    if (this.grounded && this.vy <= 0) {
      this.vy = 0;
      this.jumping = false;
    }
    if (this.sinceJumpPressed <= M.jumpBuffer && this.sinceGrounded <= M.coyoteTime && !this.jumping) {
      this.vy = Math.sqrt(2 * M.gravity * M.jumpHeight);
      this.jumping = this.jumped = true;
      this.sinceJumpPressed = this.sinceGrounded = Infinity;
    }
    let g = M.gravity;
    if (this.vy < 0) g *= M.fallGravityScale;
    else if (this.jumping && !input.jump && !this.fling) g *= M.jumpCutGravityScale;
    // Integrate gravity at mid-step so the jump apex lands on jumpHeight regardless of dt.
    const vy0 = this.vy;
    this.vy = Math.max(this.vy - g * dt, -M.maxFallSpeed);

    this.desired.set((vx + sx) * dt, ((vy0 + this.vy) / 2) * dt, (vz + sz) * dt);
    // Standing still, bodies passing close by (the other iguanas) are left out: near a moving
    // kinematic body the controller lets a lizard on a slope slip, and nothing should nudge a still one.
    const still = this.grounded && !hasInput && Math.hypot(vx, vz) < 1e-3;
    // Up on an animal (`Ride`), though, it's standing on one of those bodies, so it keeps to it.
    // Whoever is riding it (the lizard up on another iguana's back) doesn't hold it back: it walks out from under.
    const rider = riderOf(this.collider);
    const pass = rider ? (c: RAPIER.Collider) => c.handle !== rider.handle : undefined;
    this.kcc.computeColliderMovement(this.collider, this.desired, undefined, still && !this.mount ? this.stillGroups : this.moveGroups, pass);
    let moved = this.kcc.computedMovement();
    if (Math.hypot(this.desired.x, this.desired.z) > JAM_MOVE) {
      if (this.heldByAnimal(moved)) {
        // Only a lift that gets it on its way is taken: against a flank too high to clamber, it stays put.
        const first = { x: moved.x, y: moved.y, z: moved.z };
        let freed = false;
        for (const lift of ANIMAL_JAM_LIFTS) {
          this.kcc.computeColliderMovement(this.collider, { x: this.desired.x, y: Math.max(this.desired.y, lift), z: this.desired.z }, undefined, this.moveGroups, pass);
          moved = this.kcc.computedMovement();
          if ((freed = !this.stalled(moved))) break;
        }
        if (!freed) Object.assign(moved, first);
      } else if (this.jammed(moved)) {
        for (const lift of JAM_LIFTS) {
          this.kcc.computeColliderMovement(this.collider, { x: this.desired.x, y: Math.max(this.desired.y, lift), z: this.desired.z }, undefined, this.moveGroups, pass);
          moved = this.kcc.computedMovement();
          if (!this.jammed(moved)) break;
        }
      } else if (Math.hypot(moved.x, moved.z) < JAM_MOVE && this.kcc.numComputedCollisions() > 1 && !this.touching(ANIMAL_GROUP | IGUANA_GROUP | RIVAL_GROUP | PLANT_STEM_GROUP)) {
        // Wedged dead between the ground and something beside it (a cactus trunk, a rock's foot), the
        // controller can refuse even a move along or away from it. A lift off the ground frees it; one
        // that still gets nowhere (a wall head on) is dropped. Against an animal (iguanas included) it pushes instead (`noteBlockers`),
        // and a plant's stem holds it up: lifted there, it would shin up the stem.
        const first = { x: moved.x, y: moved.y, z: moved.z };
        let freed = false;
        for (const lift of WEDGE_LIFTS) {
          this.kcc.computeColliderMovement(this.collider, { x: this.desired.x, y: Math.max(this.desired.y, lift), z: this.desired.z }, undefined, this.moveGroups, pass);
          moved = this.kcc.computedMovement();
          if ((freed = !this.stalled(moved))) break;
        }
        if (!freed) Object.assign(moved, first);
      }
    }
    this.noteBlockers();
    const wasGrounded = this.grounded;
    // Rapier still reports grounded on the step a jump leaves the floor; rising from a jump is airborne.
    // It also reports grounded early when falling fast, as soon as the ground is within this step's
    // drop, while the capsule is still centimetres up. Taking that at face value zeroed the fall speed
    // and left the lizard drifting the last few centimetres down at snap speed. Still falling freely
    // (the whole drop was allowed) means not landed yet.
    const fellFreely = this.desired.y < -FREE_FALL_DROP && moved.y <= this.desired.y + 1e-5;
    this.grounded = this.kcc.computedGrounded() && !(this.jumping && this.vy > 0) && !fellFreely;
    if (this.grounded) this.fling = null;

    // Standing still on a rounded or faceted edge (the rim of a log, the shoulder of a rock), the
    // little push of gravity each step slides the lizard off a fraction of a millimetre at a time.
    // Lizards grip: below a slow creep, hold still. Real slides on steep ground are much faster.
    // (The controller keeps its skin off a sloping face by lifting a few microns while it slides, so
    // a lift that small still counts as creeping down, not climbing.)
    if (this.grounded && wasGrounded && !hasInput) {
      if (this.riding) {
        // Riding something that rises and falls under it, like the tortoise's shell, the controller
        // lifts it back off the surface as it comes up, by up to half a millimetre a step. Keep that
        // lift, but hold on where it stands rather than sliding with it. The controller also moves
        // it on by as much as the last step's carry again (the tortoise lurching forward, faster
        // than a creep), which would walk it off the front of the shell a stride at a time, or jolt
        // it as the tortoise stops.
        if (Math.hypot(moved.x, moved.z) < M.gripCreep * dt + this.carriedLevel) moved.x = moved.z = 0;
      } else if (moved.y <= GRIP_LIFT && Math.hypot(moved.x, moved.y, moved.z) < M.gripCreep * dt) {
        moved.x = moved.y = moved.z = 0;
      }
    }

    // Sliding down a rounded side (coming off the log) turns the drop into sideways motion, several
    // times walking speed. Never move sideways faster than the speed asked for.
    const sideways = Math.hypot(moved.x, moved.z);
    const allowed = Math.max(Math.hypot(vx + sx, vz + sz), TIP_SPEED) * dt;
    if (sideways > allowed) {
      moved.x *= allowed / sideways;
      moved.z *= allowed / sideways;
    }

    // Blocked going up (a ceiling): stop vertical speed so it doesn't build up. Grazing a rounded
    // side (the underside of a log against the snout) only slows the rise, so that keeps the jump.
    if (this.vy > 0 && moved.y < this.desired.y * 0.25) this.vy = 0;
    this.position.x += moved.x;
    this.position.y += moved.y;
    this.position.z += moved.z;
    this.body.setNextKinematicTranslation(this.position);
    const wanted = this.desired.x * fx + this.desired.z * fz;
    this.blockedAhead = forward > 0 && wanted > 0 && moved.x * fx + moved.z * fz < wanted * 0.3;

    // Keep the velocity actually achieved, so walls absorb momentum instead of storing it.
    this.velocity.set(moved.x / dt, this.vy, moved.z / dt);
    if (sx !== 0 || sz !== 0) {
      // Take out the slide, as much of it as it got; stopped by something, it's over.
      const asked = Math.hypot(this.desired.x, this.desired.z);
      const got = asked > 0 ? Math.min(1, Math.hypot(moved.x, moved.z) / asked) : 0;
      this.velocity.x -= sx * got;
      this.velocity.z -= sz * got;
      if (got < 0.5) this.slide.x = this.slide.z = 0;
    }
    if (this.grounded) this.velocity.y = moved.y / dt;

    if (this.grounded && !wasGrounded && this.airTime > 0.05) {
      this.landed = true;
      this.lastAirTime = this.airTime;
    }
    this.airTime = this.grounded ? 0 : this.airTime + dt;
  }

  /** The last move got under JAM_SHARE of the way asked along the ground. */
  private stalled(moved: { x: number; z: number }): boolean {
    return Math.hypot(moved.x, moved.z) <= Math.hypot(this.desired.x, this.desired.z) * JAM_SHARE;
  }

  /** The last move stalled, every hit on it being walkable ground met at once. */
  private jammed(moved: { x: number; z: number }): boolean {
    const n = this.kcc.numComputedCollisions();
    if (n === 0 || !this.stalled(moved)) return false;
    for (let i = 0; i < n; i++) {
      const c = this.kcc.computedCollision(i);
      if (!c || c.toi > JAM_TOI || c.normal1.y < 0.7) return false;
    }
    return true;
  }

  /** The last move stalled against animals' bodies met at once, and nothing else (a coil, however steep its side). */
  private heldByAnimal(moved: { x: number; z: number }): boolean {
    const n = this.kcc.numComputedCollisions();
    if (n === 0 || !this.stalled(moved)) return false;
    for (let i = 0; i < n; i++) {
      const c = this.kcc.computedCollision(i);
      const member = (c?.collider?.collisionGroups() ?? 0xffff0000) >>> 16;
      if (!c || c.toi > JAM_TOI || member === 0xffff || !(member & ANIMAL_GROUP)) return false;
    }
    return true;
  }

  /** The last move met a collider in one of `groups`. */
  private touching(groups: number): boolean {
    for (let i = 0; i < this.kcc.numComputedCollisions(); i++) {
      const member = (this.kcc.computedCollision(i)?.collider?.collisionGroups() ?? 0xffff0000) >>> 16;
      if (member !== 0xffff && member & groups) return true;
    }
    return false;
  }

  /** Remember what the last move ran into side-on (not stood on), for whoever wants to push it. */
  private noteBlockers() {
    for (let i = 0; i < this.kcc.numComputedCollisions(); i++) {
      const c = this.kcc.computedCollision(i);
      if (c?.collider && Math.abs(c.normal1.y) < 0.7 && !this.blockers.includes(c.collider)) this.blockers.push(c.collider);
    }
  }

  /**
   * Ride along with what the lizard is standing on: move it by (dx, dy, dz) and turn it by `dyaw`
   * at the start of the next step. The ride isn't the lizard's own motion, so it never shows in its
   * velocity (and so its gait): standing still on a walking tortoise, it idles.
   */
  carry(dx: number, dy: number, dz: number, dyaw: number) {
    this.carried.x += dx;
    this.carried.y += dy;
    this.carried.z += dz;
    this.carried.yaw += dyaw;
  }

  private applyCarry() {
    const c = this.carried;
    this.riding = c.x !== 0 || c.y !== 0 || c.z !== 0 || c.yaw !== 0;
    const level = Math.hypot(c.x, c.z);
    this.carriedLevel = Math.max(level, this.lastCarriedLevel);
    this.lastCarriedLevel = level;
    if (!this.riding) return;
    this.position.x += c.x;
    this.position.y += c.y;
    this.position.z += c.z;
    this.yaw += c.yaw;
    this.body.setTranslation(this.position, true);
    this.body.setRotation(this.bodyRotation(this.yaw), true);
    c.x = c.y = c.z = c.yaw = 0;
  }

  /** How far the top of the body is under the water surface (m); negative when any of it is out. */
  private submerged(): number {
    return waterDepth({ x: this.position.x, y: this.position.y + M.bodyRadius, z: this.position.z });
  }

  /**
   * Turn by `input` (-1..1, right +) if `allowed`. The body is long, so a turn that would swing it
   * into a rock or log is refused, unless it is already touching one where it faces now (sunk onto a
   * sharp edge, say): refusing every turn then would leave it wedged for good.
   */
  private turn(dt: number, input: number, allowed: boolean) {
    this.turning = input;
    this.bodyTurning = false;
    if (input !== 0 && allowed) {
      const yaw = wrapAngle(this.yaw - input * M.turnRate * dt);
      const overlaps = (at: number, from: THREE.Vector3 = this.position) =>
        this.world.intersectionWithShape(
          from,
          this.bodyRotation(at),
          this.collider.shape,
          undefined,
          IGNORE_STEMS,
          undefined,
          this.body,
          this.turnBlocker,
        );
      if (!overlaps(yaw) || overlaps(this.yaw)) {
        this.yaw = yaw;
        this.bodyTurning = true;
      } else {
        // Nose up against something (another iguana, a rock), the snout's swing is what's refused:
        // shuffle back a touch as it turns, as a lizard does, rather than stand stuck facing it.
        this.backoff.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).multiplyScalar(M.turnBackoff * dt).add(this.position);
        if (!overlaps(yaw, this.backoff)) {
          this.position.copy(this.backoff);
          this.body.setNextKinematicTranslation(this.position);
          this.yaw = yaw;
          this.bodyTurning = true;
        }
      }
    }
    this.body.setNextKinematicRotation(this.bodyRotation(this.yaw));
  }

  /**
   * Swimming: no gravity or jumps. Forward and back drive the lizard along its facing, left and
   * right turn it even when it isn't moving, and water drag eases every change. Left alone it sinks
   * slowly; Space tilts it snout-up for a second, rising (faster when also swimming forward). The
   * top of the body never breaks the surface, and rocks and the bed still block it. It stops
   * swimming by standing up out of the water on the shore, or by climbing out onto a rock.
   */
  private stepSwim(dt: number, input: InputState) {
    this.turn(dt, input.move.x, true);
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const forward = input.move.y;

    // Climbing only gets it out of the water: onto a top where its back would be out.
    const outOfWater = WATER_Y + M.swimExitMargin - centreAboveFeet() - M.bodyRadius;
    if (this.pushingToClimb(dt, forward) && this.startClimb(fx, fz, false, outOfWater)) {
      this.stopSwimming();
      this.stepClimb(dt);
      return;
    }

    const jumpPressed = input.jump && !this.jumpHeld;
    this.jumpHeld = input.jump;
    if (jumpPressed) this.tiltTimer = M.swimTiltTime;
    this.tiltTimer = Math.max(0, this.tiltTimer - dt);
    const tiltGoal = this.tiltTimer > 0 ? M.swimTilt : 0;
    this.swimPitch += (tiltGoal - this.swimPitch) * (1 - Math.exp(-M.swimTiltRate * dt));
    const up = this.swimPitch / M.swimTilt;

    const speed = (forward < 0 ? M.swimBackSpeed : input.run ? M.swimFastSpeed : M.swimSpeed) * this.speedScale;
    const along = forward * speed;
    const horizontal = along * Math.cos(this.swimPitch);
    const rise = -M.sinkSpeed + (M.swimRiseSpeed + M.sinkSpeed) * up + Math.max(0, along) * Math.sin(this.swimPitch);
    const drag = 1 - Math.exp(-M.swimDrag * dt);
    this.swim.x += (horizontal * fx - this.swim.x) * drag;
    this.swim.z += (horizontal * fz - this.swim.z) * drag;
    this.vy += (rise - this.vy) * (1 - Math.exp(-M.swimVerticalDrag * dt));

    this.desired.set(this.swim.x * dt, this.vy * dt, this.swim.z * dt);
    // The back stays just under the surface.
    const ceiling = WATER_Y - M.bodyRadius - this.position.y;
    if (this.desired.y > ceiling) {
      this.desired.y = Math.min(this.desired.y, Math.max(0, ceiling));
      this.vy = Math.min(this.vy, 0);
    }
    this.kcc.computeColliderMovement(this.collider, this.desired);
    let moved = this.kcc.computedMovement();
    let groundedNow = this.kcc.computedGrounded();
    // Sinking onto a steep bed, one end of the level body can slip under the heightfield, which has
    // no inside: from there the controller refuses every move, so a swimmer pushing on stays wedged
    // for good. Lift it back out so both ends clear the bed.
    if (forward !== 0 && Math.hypot(moved.x, moved.z) < Math.hypot(this.desired.x, this.desired.z) * 0.05 && Math.abs(moved.y) < 1e-6) {
      const centre = this.position.y + centreAboveFeet();
      let lift = 0;
      for (const end of [-M.bodyHalfLength, M.bodyHalfLength]) {
        const bed = groundHeight(this.position.x + fx * end, this.position.z + fz * end);
        if (bed !== null) lift = Math.max(lift, bed + M.bodyRadius + M.skin - centre);
      }
      if (lift > 0) {
        this.position.y += lift;
        this.vy = 0;
        groundedNow = false;
      } else if (ceiling > 0) {
        // Or wedged in a crease of the bed, two faces refusing the stroke: rise straight off it.
        this.unwedge.set(0, Math.min(ceiling, M.sinkSpeed * dt), 0);
        this.kcc.computeColliderMovement(this.collider, this.unwedge);
        const up = this.kcc.computedMovement();
        if (up.y > 1e-6) {
          moved = up;
          this.desired.copy(this.unwedge);
          this.vy = 0;
          groundedNow = false;
        }
      }
    }
    // Rapier counts ground a centimetre or two below as grounded; drifting down freely isn't.
    this.grounded = groundedNow && this.desired.y <= 0 && moved.y > this.desired.y + 1e-5;
    // Gliding down the bed, the controller can carry the body further than asked. Never move
    // sideways faster than the stroke.
    const sideways = Math.hypot(moved.x, moved.z);
    const allowed = Math.hypot(this.desired.x, this.desired.z);
    if (sideways > allowed) {
      moved.x *= allowed / sideways;
      moved.z *= allowed / sideways;
    }
    if (this.vy > 0 && moved.y < this.desired.y * 0.25) this.vy = 0;
    this.position.x += moved.x;
    this.position.y += moved.y;
    this.position.z += moved.z;
    this.body.setNextKinematicTranslation(this.position);
    const wanted = this.desired.x * fx + this.desired.z * fz;
    this.blockedAhead = forward > 0 && wanted > 0 && moved.x * fx + moved.z * fz < wanted * 0.3;
    this.velocity.set(moved.x / dt, this.vy, moved.z / dt);
    this.airTime = 0;

    // Swum up the shore far enough to stand with its back out of the water: walking again.
    if (this.grounded && this.submerged() < -M.swimExitMargin) this.stopSwimming();
  }

  private stopSwimming() {
    this.swimming = false;
    this.swimPitch = this.tiltTimer = this.vy = 0;
    this.kcc.enableSnapToGround(M.snapToGround);
  }

  /**
   * Hop up off what it's standing on and away along (dx, dz) (level, unit length), carried that way
   * until it lands: what a lizard does on finding itself on a cactus's spines.
   */
  hopOff(dx: number, dz: number) {
    this.climb = null;
    this.vy = Math.sqrt(2 * M.gravity * HOP_HEIGHT);
    this.jumping = this.hopNext = true;
    this.grounded = false;
    this.fling = { x: dx * HOP_SPEED, z: dz * HOP_SPEED };
  }

  /** Climbing in progress: the visual bends the body up over the rim. */
  get climbing(): boolean {
    return this.climb !== null;
  }

  /** Height of the top being climbed onto, while climbing. */
  get climbTop(): number | null {
    return this.climb?.top ?? null;
  }

  /** Pushing forward against something it can't get past, for long enough to climb it (`WET_CLIMB_PUSH` from the water). */
  private pushingToClimb(dt: number, forward: number): boolean {
    const pushing = forward > 0 && this.blockedAhead;
    this.pushTime = pushing ? this.pushTime + dt : 0;
    return pushing && (!this.wetClimbsHesitate || this.position.y - centreAboveFeet() > WATER_Y || this.pushTime >= WET_CLIMB_PUSH - 1e-9);
  }

  /** Start a climb onto what's ahead if it's the right height, no lower than `minTop`, and there's room on top. */
  private startClimb(fx: number, fz: number, perched: boolean, minTop = -Infinity): boolean {
    if (!perched && this.startBank(fx, fz, minTop)) return true;
    const feetY = this.position.y - centreAboveFeet();
    const from = feetY + CLIMB_MAX + 0.005;
    const lowest = perched ? feetY - PERCH_DROP : feetY + CLIMB_MIN;
    const topAt = (s: number) => {
      this.supportRay.origin = { x: this.position.x + fx * s, y: from, z: this.position.z + fz * s };
      const hit = this.world.castRay(this.supportRay, from - lowest, true, undefined, this.climbGroups, undefined, this.body);
      // A ray that starts inside something means its top is out of reach.
      return hit && hit.timeOfImpact > 1e-4 ? from - hit.timeOfImpact : null;
    };
    let rim = -1;
    for (let s = 0.02; s <= CLIMB_SCAN && rim < 0; s += 0.01) if (topAt(s) !== null) rim = s;
    if (rim < 0) return false;
    // The body ends up with its hind feet past the rim, lying on the top found there. A domed top
    // (a boulder's crown) has no flat spot right past the rim for the straight body to lie on, so
    // it goes on further up the dome and rests a little higher, over the rise, and settles from there.
    const to = new THREE.Vector3();
    let top: number | null = null;
    // The highest top passed over on the way, for the check below.
    let highest = -Infinity;
    for (let s = rim; s < rim + CLIMB_OVER; s += 0.01) highest = Math.max(highest, topAt(s) ?? -Infinity);
    search: for (let over = rim + CLIMB_OVER; over <= rim + CLIMB_OVER + CLIMB_ONTO_DOME + 1e-6; over += 0.01) {
      const at = topAt(over);
      if (at === null) break;
      highest = Math.max(highest, at);
      if (at < minTop) continue;
      for (let lift = 0.001; lift <= CLIMB_LIFT + 1e-6; lift += 0.003) {
        to.set(this.position.x + fx * over, at + centreAboveFeet() + lift, this.position.z + fz * over);
        if (!this.world.intersectionWithShape(to, this.bodyRotation(this.yaw), this.collider.shape, undefined, undefined, undefined, this.body)) {
          top = at;
          break search;
        }
      }
    }
    if (top === null) return false;
    // The way there is clear: up then across for a climb (both over everything passed and at the
    // height it ends at), across then down for a drop off a perch, traced from the body's middle (in
    // the open) so a top found by a ray that started inside solid rock (ground behind a wall, or
    // under a sloping wall's foot) can't carry it through the wall.
    const p = this.position;
    const level = Math.max(to.y, highest + centreAboveFeet());
    if (to.y >= p.y) {
      if (this.blocked(p.x, p.y, p.z, p.x, level, p.z) || this.blocked(p.x, level, p.z, to.x, level, to.z) || this.blocked(p.x, to.y, p.z, to.x, to.y, to.z)) return false;
    } else if (this.blocked(p.x, p.y, p.z, to.x, p.y, to.z) || this.blocked(to.x, p.y, to.z, to.x, to.y, to.z)) return false;
    const height = Math.abs(top - feetY);
    // Onto the ground itself (a steep shore, the side of a pool), with nothing on it along the way.
    const isGround = (s: number, y: number | null) => {
      const ground = groundHeight(this.position.x + fx * s, this.position.z + fz * s);
      return ground !== null && y !== null && Math.abs(y - ground) < BANK_MATCH;
    };
    const span = Math.hypot(to.x - this.position.x, to.z - this.position.z);
    let bank = to.y >= this.position.y && isGround(span, top);
    for (let s = rim; bank && s < span; s += 0.01) bank = isGround(s, topAt(s));
    this.climb = { from: this.position.clone(), to, t: 0, duration: CLIMB_BASE_TIME + CLIMB_TIME_PER_M * height, top, bank, wet: feetY < WATER_Y };
    this.vy = 0;
    this.jumping = false;
    return true;
  }

  /** Start a climb up the bare bank ahead to the first place the level body fits, within `bankReach` and no lower than `minTop`. */
  private startBank(fx: number, fz: number, minTop: number): boolean {
    const p = this.position;
    const feetY = p.y - centreAboveFeet();
    if (this.bankReach <= 0 || feetY > WATER_Y) return false;
    // The ground, or a low stone lying on it; null off the edge or where something taller stands.
    const surfaceAt = (s: number) => {
      const x = p.x + fx * s;
      const z = p.z + fz * s;
      const ground = groundHeight(x, z);
      if (ground === null) return null;
      const over = Math.max(ground, feetY) + 2 * centreAboveFeet();
      this.supportRay.origin = { x, y: over, z };
      const hit = this.world.castRay(this.supportRay, over - ground, true, undefined, this.climbGroups, undefined, this.body);
      const y = hit ? over - hit.timeOfImpact : ground;
      return y - ground < CLIMB_MIN ? y : null;
    };
    const path = [feetY];
    for (let s = BANK_STEP; s <= BANK_SCAN + 1e-6; s += BANK_STEP) {
      const top = surfaceAt(s);
      if (top === null || top > feetY + this.bankReach) return false;
      path.push(top);
      if (top < minTop || top < feetY + CLIMB_MIN) continue;
      let highest = top;
      for (let r = -BANK_ROOM; r <= BANK_ROOM + 1e-6; r += BANK_STEP) highest = Math.max(highest, groundHeight(p.x + fx * (s + r), p.z + fz * (s + r)) ?? Infinity);
      const lift = Math.max(0.001, highest - top - M.skin);
      if (lift > CLIMB_LIFT) continue;
      const to = new THREE.Vector3(p.x + fx * s, top + centreAboveFeet() + lift, p.z + fz * s);
      if (this.world.intersectionWithShape(to, this.bodyRotation(this.yaw), this.collider.shape, undefined, undefined, undefined, this.body)) continue;
      this.climb = { from: p.clone(), to, t: 0, duration: CLIMB_BASE_TIME + CLIMB_TIME_PER_M * (top - feetY), top, bank: true, wet: true, path };
      this.vy = 0;
      this.jumping = false;
      return true;
    }
    return false;
  }

  /** Height of a bank climb's surface `s` metres along it. */
  private pathAt(path: number[], s: number): number {
    const i = Math.min(Math.floor(s / BANK_STEP), path.length - 2);
    return path[i] + (path[i + 1] - path[i]) * Math.min(1, s / BANK_STEP - i);
  }

  /** Whether anything lies on the straight line from one point to another (other than the lizard). */
  private blocked(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    const d = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
    if (d < 1e-5) return false;
    this.clearRay.origin = { x: x0, y: y0, z: z0 };
    this.clearRay.dir = { x: (x1 - x0) / d, y: (y1 - y0) / d, z: (z1 - z0) / d };
    return this.world.castRay(this.clearRay, d, true, undefined, this.climbGroups, undefined, this.body) !== null;
  }

  /**
   * Follow the climb path: up and over together, the rise finishing a little early so the body
   * clears the rim. The capsule cuts the corner, but nothing else moves into the space it passes.
   */
  private stepClimb(dt: number) {
    const c = this.climb!;
    c.t = Math.min(1, c.t + dt / c.duration);
    const rise = smooth(c.t / 0.75);
    const over = smooth(c.t);
    const x = c.from.x + (c.to.x - c.from.x) * over;
    const z = c.from.z + (c.to.z - c.from.z) * over;
    let y = c.from.y + (c.to.y - c.from.y) * rise;
    // Up a bank there's no rim to clear: it goes up the face, not up and then across.
    const bank = c.path ? this.pathAt(c.path, Math.hypot(x - c.from.x, z - c.from.z)) : c.bank ? groundHeight(x, z) : null;
    if (bank !== null) y = Math.min(c.to.y, Math.max(c.from.y, bank + centreAboveFeet()));
    this.position.set(x, y, z);
    this.body.setNextKinematicTranslation(this.position);
    this.velocity.subVectors(this.position, this.prevPosition).divideScalar(dt);
    this.grounded = true;
    this.airTime = 0;
    this.turning = 0;
    this.bodyTurning = false;
    if (c.t >= 1) {
      this.climb = null;
      this.blockedAhead = false;
    }
  }

  /**
   * Which way to slide when balanced on one end: +1 (forward) when only the rear is supported, -1
   * when only the front is, 0 when the centre or both ends are supported, null when nothing under
   * the body is (the capsule is only touching something with an end or a side).
   */
  private overhang(fx: number, fz: number): number | null {
    const reach = M.bodyRadius + M.skin + SUPPORT_REACH;
    const supported = (s: number) => {
      this.supportRay.origin = { x: this.position.x + fx * s, y: this.position.y, z: this.position.z + fz * s };
      return this.world.castRay(this.supportRay, reach, true, undefined, IGNORE_STEMS, undefined, this.body) !== null;
    };
    if (supported(0)) return 0;
    let side = 0;
    let ends = 0;
    for (const s of SUPPORT_CHECKS) {
      if (supported(s)) {
        side += Math.sign(s);
        ends++;
      }
    }
    if (side !== 0) return -Math.sign(side);
    return ends > 0 || RESTING_CHECKS.some(supported) ? 0 : null;
  }

  /** Feet position for rendering, interpolated between the last two steps. */
  feetAt(alpha: number, out: THREE.Vector3): THREE.Vector3 {
    out.lerpVectors(this.prevPosition, this.position, alpha);
    out.y -= centreAboveFeet();
    return out;
  }

  swimPitchAt(alpha: number): number {
    return this.prevSwimPitch + (this.swimPitch - this.prevSwimPitch) * alpha;
  }

  yawAt(alpha: number): number {
    const diff = wrapAngle(this.yaw - this.prevYaw);
    return this.prevYaw + diff * alpha;
  }

  get horizontalSpeed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  /**
   * Something big walked into the lizard: slide it (dx, dz) along the ground, stopping at anything
   * solid except `pusher` itself (and anything else on its body) and plant stems. Returns how far it actually went (m).
   * A `knock` (a big animal barging into it) also leaves it moving on that way (`KNOCK_MAX`).
   */
  shove(dx: number, dz: number, pusher: RAPIER.Collider, knock = false): number {
    this.desired.set(dx, 0, dz);
    const body = pusher.parent();
    this.kcc.computeColliderMovement(this.collider, this.desired, undefined, IGNORE_STEMS, (c) => c.handle !== pusher.handle && !(body && c.parent()?.handle === body.handle));
    const m = this.kcc.computedMovement();
    this.position.x += m.x;
    this.position.z += m.z;
    this.body.setTranslation(this.position, true);
    if (knock && !this.swimming) {
      this.knock.x += m.x;
      this.knock.z += m.z;
    }
    return Math.hypot(m.x, m.z);
  }

  /** Teleport (tests and respawn). */
  setFeet(feet: THREE.Vector3, yaw = this.yaw) {
    this.position.copy(feet).y += centreAboveFeet();
    this.prevPosition.copy(this.position);
    this.velocity.set(0, 0, 0);
    this.slide.x = this.slide.z = this.knock.x = this.knock.z = 0;
    this.vy = 0;
    this.climb = null;
    this.fling = null;
    this.hopNext = false;
    this.blockedAhead = false;
    this.stopSwimming();
    this.prevSwimPitch = 0;
    this.yaw = this.prevYaw = yaw;
    this.body.setTranslation(this.position, true);
    this.body.setRotation(this.bodyRotation(yaw), true);
  }

  private bodyRotation(yaw: number): THREE.Quaternion {
    return this.rot.setFromAxisAngle(UP, yaw).multiply(LAY);
  }
}
