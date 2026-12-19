import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { ANIMAL_GROUP, IGUANA_GROUP } from '../world/terrain';
import { centreAboveFeet } from './movement';
import type { PlayerController } from './controller';

/**
 * Standing on an animal that moves carries the lizard with it, the way the tortoise's shell does:
 * a basking iguana that walks off with it on its back, a sea lion rolling over, a snake sliding
 * under it. Each step, whatever part of an animal is just under the middle of the body (an animal's
 * fitted capsule, `ANIMAL_GROUP`, or another iguana's, `IGUANA_GROUP`) is remembered where it lies;
 * if it's still the one under it next step, the lizard's feet move as if fixed to it, turning with
 * it too. Grip holds it on (`PlayerController.carry` makes a still rider hold where it stands), but
 * only so well: a part lurching further than `GRIP` in a step leaves it behind, to slide or fall off.
 *
 * The tortoise carries its rider itself: its shell isn't an animal part, so it's never under here.
 */

/** Riding is checked this far below the feet (m). */
const PROBE = 0.012;
/** Leaping off (rising this fast, m/s) isn't riding. */
const LEAP = 0.1;
/** The most a part can carry it in one step (m), and turn it (rad): past that its grip slips. */
const GRIP = 0.012;
const GRIP_TURN = 0.08;
/** Moves under this (m) are left alone: a resting animal's breathing isn't a ride. */
const STILL = 2e-5;

const RIDDEN = ANIMAL_GROUP | IGUANA_GROUP;
const ALL = 0xffff;

const q = new THREE.Quaternion();
const rNow = new THREE.Quaternion();
const off = new THREE.Vector3();
const ahead = new THREE.Vector3();

/** Who is riding each body (by its collider's handle): the rider's collider, for the body to move out from under. */
const RIDERS = new Map<number, RAPIER.Collider>();

/** The collider of whoever is riding the body whose collider is `c`, if anyone is. */
export function riderOf(c: RAPIER.Collider): RAPIER.Collider | undefined {
  return RIDERS.size ? RIDERS.get(c.handle) : undefined;
}

export class Ride {
  /** The part under it last step, and where that part was then. */
  private on: RAPIER.Collider | null = null;
  private at = new THREE.Vector3();
  private turn = new THREE.Quaternion();
  private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private feet = new THREE.Vector3();

  constructor(private world: RAPIER.World) {}

  /** The animal part just under the lizard's middle, or null (the ground, a rock, the shell, or nothing). */
  under(player: PlayerController): RAPIER.Collider | null {
    if (player.swimming || player.climbing || player.velocity.y > LEAP) return null;
    this.ray.origin = player.position;
    const hit = this.world.castRay(this.ray, centreAboveFeet() + PROBE, true, undefined, undefined, undefined, player.body);
    if (!hit) return null;
    const c = hit.collider;
    const member = c.collisionGroups() >>> 16;
    return member !== ALL && member & RIDDEN ? c : null;
  }

  /** Before the lizard steps: carry it with the part it stood on, as that part has moved since. */
  step(player: PlayerController) {
    const c = this.under(player);
    if (c && this.on && c.handle === this.on.handle && c.isEnabled()) {
      const t = c.translation();
      const r = c.rotation();
      q.copy(this.turn).invert().premultiply(rNow.set(r.x, r.y, r.z, r.w));
      player.feetAt(1, this.feet);
      off.subVectors(this.feet, this.at).applyQuaternion(q);
      let dx = t.x + off.x - this.feet.x;
      let dy = t.y + off.y - this.feet.y;
      let dz = t.z + off.z - this.feet.z;
      const level = Math.hypot(dx, dz);
      if (level > GRIP) {
        dx *= GRIP / level;
        dz *= GRIP / level;
      }
      dy = Math.max(-GRIP, Math.min(GRIP, dy));
      ahead.set(Math.sin(player.yaw), 0, Math.cos(player.yaw)).applyQuaternion(q);
      let dyaw = Math.hypot(ahead.x, ahead.z) > 0.5 ? Math.atan2(ahead.x, ahead.z) - player.yaw : 0;
      dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
      dyaw = Math.max(-GRIP_TURN, Math.min(GRIP_TURN, dyaw));
      if (Math.hypot(dx, dy, dz) > STILL || Math.abs(dyaw) > 1e-4) player.carry(dx, dy, dz, dyaw);
    }
    if (this.on) RIDERS.delete(this.on.handle);
    if (c) RIDERS.set(c.handle, player.collider);
    this.on = player.mount = c;
    if (c) {
      const t = c.translation();
      const r = c.rotation();
      this.at.set(t.x, t.y, t.z);
      this.turn.set(r.x, r.y, r.z, r.w);
    }
  }
}
