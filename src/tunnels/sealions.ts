import * as THREE from 'three';
import { SeaLionBody, type SeaLionKind, type SeaLionKit } from '../beach/sealionBody';
import { WATER_Y } from '../world/shore';
import { terrainHeight } from '../world/terrain';
import { ISLET } from './layout';

/**
 * The colony on the outer islet's beach, across the water from the cove: Galapagos sea lions
 * (the beach's own rebuilt bodies, assets-src/sea_lions.py, at real size here: the islet is seen from
 * afar), the bigger animals of the stage still to come. A bull, cows and pups, hauled out above the
 * waterline: each placed along the beach by x (its z found where the islet's sand comes out of the
 * water), turned to face more or less down the beach, scaled (`scale` 1 is a 1.52 m cow) and tinted.
 * Some lie flat or curled, some prop themselves up on their fore-flippers.
 */
const HERD: { x: number; yaw: number; scale: number; tint: number; up: number; kind: SeaLionKind; lift: number; curl: number }[] = [
  { x: 2.6, yaw: 2.6, scale: 1.45, tint: 1, up: 0.8, kind: 'Bull', lift: 0.9, curl: 0 },
  { x: 3.9, yaw: 3.5, scale: 1, tint: 1, up: 0.35, kind: 'Cow', lift: 0, curl: 0.8 },
  { x: 4.6, yaw: 0.6, scale: 0.5, tint: 1, up: 0.6, kind: 'Pup', lift: 0, curl: -0.6 },
  { x: 5.6, yaw: 2.1, scale: 1.05, tint: 1, up: 0.3, kind: 'Cow', lift: 0.5, curl: 0 },
  { x: 6.6, yaw: 4.0, scale: 0.95, tint: 1, up: 0.6, kind: 'Cow', lift: 0, curl: -0.9 },
  { x: 7.0, yaw: 1.2, scale: 0.48, tint: 1, up: 1.1, kind: 'Pup', lift: 0.6, curl: 0 },
  { x: 7.9, yaw: 2.9, scale: 1, tint: 1, up: 0.3, kind: 'Cow', lift: 0, curl: 0.5 },
];
/** The tunnels' old sea lion's length (m) at `scale` 1. */
const COW_LENGTH = 1.52;

const UP = new THREE.Vector3(0, 1, 0);
const r = new THREE.Quaternion();
const v = new THREE.Vector3();
const e = new THREE.Euler();
/** Its slope is read this far either side of its middle: nose to tail and flank to flank (body lengths). */
const SLOPE_SPAN = 0.35;
/** Lying, a sea lion's skin sinks this far into the sand (m, at full size): it settles in, the way a heavy body does. */
const SETTLE = 0.01;

class SeaLion {
  readonly body: SeaLionBody;
  readonly at = new THREE.Vector3();
  /** Its turn: facing `yaw`, pitched and rolled to lie along the sand under it. */
  readonly turn = new THREE.Quaternion();
  readonly size: number;
  private time: number;
  private readonly lift: number;

  constructor(
    kit: SeaLionKit,
    h: (typeof HERD)[number],
    i: number,
    x: number,
    z: number,
  ) {
    this.body = new SeaLionBody(kit, h.kind, i);
    this.body.root.name = `sealion-${i}`;
    this.size = (h.scale * COW_LENGTH) / this.body.length;
    this.body.root.scale.setScalar(this.size);
    this.lift = h.lift;
    this.body.lift = h.lift;
    this.body.curl = h.curl;
    this.body.rest = h.lift > 0.3 ? 0 : 1;
    this.at.set(x, terrainHeight(x, z), z);
    this.time = i * 2.3;
    this.body.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      // Out in the daylight: not the tubes' dark fog, seen from in there.
      const own = (m: THREE.Material) => {
        const c = m.clone() as THREE.MeshToonMaterial;
        c.fog = false;
        c.color.multiplyScalar(h.tint);
        return c;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(own) : own(mesh.material);
    });
    this.lieDown(h.yaw, x, z);
  }

  /**
   * Lie along the beach rather than level on it: pitched to the slope nose to tail, rolled to it
   * flank to flank, then let down until the belly rests on the sand (a lying body isn't a plank: on
   * a slope a level one buries its uphill end and holds the other up in the air).
   */
  private lieDown(yaw: number, x: number, z: number) {
    const mesh = this.mesh();
    const half = SLOPE_SPAN * this.body.length * this.size;
    const side = 0.3 * half;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    // Its left (+X in its own space), on the ground.
    const lx = fz;
    const lz = -fx;
    const nose = terrainHeight(x + fx * half, z + fz * half);
    const tail = terrainHeight(x - fx * half, z - fz * half);
    const left = terrainHeight(x + lx * side, z + lz * side);
    const right = terrainHeight(x - lx * side, z - lz * side);
    e.set(Math.atan2(tail - nose, 2 * half), 0, Math.atan2(left - right, 2 * side), 'XYZ');
    this.turn.setFromAxisAngle(UP, yaw).multiply(r.setFromEuler(e));
    // Then down (or up) until its lowest skin is just into the sand.
    this.at.y = (nose + tail + left + right) / 4;
    this.pose(0);
    this.body.root.updateMatrixWorld(true);
    const pos = mesh.geometry.getAttribute('position');
    let gap = Infinity;
    const step = Math.max(1, Math.floor(pos.count / 2000));
    for (let k = 0; k < pos.count; k += step) {
      mesh.getVertexPosition(k, v).applyMatrix4(mesh.matrixWorld);
      gap = Math.min(gap, v.y - terrainHeight(v.x, v.z));
    }
    this.at.y -= gap + SETTLE * this.size * 0.2;
  }

  private mesh(): THREE.SkinnedMesh {
    let found: THREE.SkinnedMesh | null = null;
    this.body.root.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh && !found) found = o as THREE.SkinnedMesh;
    });
    if (!found) throw new Error('sea lion has no skinned mesh');
    return found;
  }

  /** Breathing, and now and then the head up to look about before it sinks back to sleep (each frame). */
  pose(dt: number) {
    this.time += dt;
    const t = this.time;
    const b = this.body;
    b.root.position.copy(this.at);
    b.root.quaternion.copy(this.turn);
    // Head up for a few seconds in every twenty or so, turning slowly.
    const cycle = (t % 21) / 21;
    const up = THREE.MathUtils.smoothstep(cycle, 0.6, 0.66) * (1 - THREE.MathUtils.smoothstep(cycle, 0.85, 0.92));
    b.rest = this.lift > 0.3 ? 0 : 1 - up;
    b.look = 0.5 * up * Math.sin(t * 0.7);
    b.advance(dt, 0);
    b.pose();
  }
}

export class SeaLions {
  readonly list: SeaLion[] = [];

  constructor(kit: SeaLionKit, scene: THREE.Scene) {
    HERD.forEach((h, i) => {
      // Up the beach from where the islet's north shore comes out of the sea.
      let z = ISLET.z - ISLET.r;
      while (z < ISLET.z && terrainHeight(h.x, z) < WATER_Y + 0.04) z += 0.05;
      const s = new SeaLion(kit, h, i, h.x, z + h.up);
      this.list.push(s);
      scene.add(s.body.root);
      s.pose(0);
    });
  }

  pose(dt: number) {
    for (const s of this.list) s.pose(dt);
  }
}
