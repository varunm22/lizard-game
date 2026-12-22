import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PlayerController } from '../player/controller';
import { MOVEMENT as M } from '../player/movement';
import { lineWeight } from '../render/cel';
import { toonGradient } from '../render/toon';
import { WATER_Y } from '../world/shore';
import { terrainHeight } from '../world/terrain';
import { rng } from '../world/noise';
import { CORMORANT_ROCKS, depthAt } from './layout';

/** Where the drift seaweed starts: afloat off the point's west side, south of the swimming penguins. */
export const SEAWEED_START = { x: 1.95, z: -3.35 } as const;
/** The clump's radius seen from above (m), and how far under the surface it rides. */
export const CLUMP_R = 0.032;
const FLOAT = 0.003;
/** How far down its fronds trail (m): a lizard swimming this deep under it still pushes it. */
const TRAIL = 0.2;
/** Shoved, it takes this share of the lizard's speed along the shove; slowed by the water (per s). */
const CARRY = 1.05;
const WATER_DRAG = 1.4;
/** It floats in water this deep (m); shallower it grounds and stops. */
const AFLOAT = 0.006;
/** Brought this near a cormorant standing on its rock (m, from its feet), it comes down to the water for it: noticed well off the rock's edge, on any side. */
export const GIFT_REACH = 0.75;
/** Seen, it washes in to the edge where the bird will take it, this fast (m/s). */
const WASH_SPEED = 0.15;
/** The cormorant walks to it and back at this pace (m/s), and displays over its new nest this long (s). */
const FETCH_SPEED = 0.1;
export const DISPLAY_TIME = 4;

export type SeaweedState = 'adrift' | 'fetch' | 'carry' | 'display' | 'nest';

/**
 * A clump of drift seaweed afloat off the point, for the flightless cormorant drying its wings: the
 * males bring seaweed to the nest, a gift the pair builds with. The lizard noses it through the water
 * (it shoves it with its body, as the lagoon's propagules), and brought near the cormorant's rock
 * it comes down to the water's edge, takes it in its bill, carries it back and lays it by its feet,
 * then displays over it, neck snaking, wings half spread. The clump is drawn from the beach's own
 * algae (sea lettuce and red turf) tangled into a loose floating mat, and has no collider.
 */
export class Seaweed {
  state: SeaweedState = 'adrift';
  readonly pos = new THREE.Vector3();
  readonly vel = { x: 0, z: 0 };
  spin = 0;
  readonly mesh: THREE.Mesh;
  /** Shoves so far, and gifts given (tests, goal). */
  shoves = 0;
  given = 0;
  /** Into the current state (s). */
  t = 0;
  /** Which cormorant it's for (of `CORMORANT_ROCKS`), where it comes down to take it, and its nest by the rock. */
  to = 0;
  readonly pick = new THREE.Vector3();
  readonly nest = new THREE.Vector3();
  private yaw = 0;

  constructor(
    geometry: { green: THREE.BufferGeometry; red: THREE.BufferGeometry },
    scene: THREE.Scene,
    private player: PlayerController,
  ) {
    this.mesh = new THREE.Mesh(clumpGeometry(geometry), clumpMaterial());
    this.mesh.name = 'drift-seaweed';
    scene.add(this.mesh);
    this.reset();
  }

  reset() {
    this.state = 'adrift';
    this.t = 0;
    this.to = 0;
    this.vel.x = this.vel.z = 0;
    this.spin = 0;
    this.pos.set(SEAWEED_START.x, WATER_Y - FLOAT, SEAWEED_START.z);
    this.yaw = 0.7;
    this.place();
  }

  /** Whether it's close enough to a cormorant (its feet at `bird`) for it to come for it. */
  near(bird: THREE.Vector3) {
    return this.state === 'adrift' && Math.hypot(this.pos.x - bird.x, this.pos.z - bird.z) < GIFT_REACH;
  }

  /** Cormorant `to` has seen it: it goes to the water's edge nearest it, on the rock. */
  take(to: number, bird: THREE.Vector3) {
    this.to = to;
    const home = CORMORANT_ROCKS[to];
    // The nest a little behind it on the rock, away from the water.
    this.nest.set(home.x + 0.07, 0, home.z + 0.06);
    this.nest.y = terrainHeight(this.nest.x, this.nest.z);
    this.state = 'fetch';
    this.t = 0;
    this.vel.x = this.vel.z = 0;
    this.edge(bird);
  }

  /** `pick`: on the lava, just short of the clump, stepping from the bird toward it until the water starts. */
  private edge(bird: THREE.Vector3) {
    const dx = this.pos.x - bird.x;
    const dz = this.pos.z - bird.z;
    const d = Math.hypot(dx, dz) || 1;
    let k = 0;
    for (let s = 0; s <= d; s += 0.01) {
      if (depthAt(bird.x + (dx / d) * s, bird.z + (dz / d) * s) > 0.002) break;
      k = s;
    }
    this.pick.set(bird.x + (dx / d) * k, 0, bird.z + (dz / d) * k);
    this.pick.y = terrainHeight(this.pick.x, this.pick.z);
  }

  /** Where the cormorant walks to (fetch), carrying it (carry), and done with it (display). */
  step(dt: number, bill: THREE.Vector3 | null) {
    this.t += dt;
    if (this.state === 'adrift') this.drift(dt);
    else if (this.state === 'fetch') this.wash(dt);
    else if (this.state === 'carry' && bill) this.pos.copy(bill);
    else if (this.state === 'display' || this.state === 'nest') this.pos.copy(this.nest);
    this.place();
  }

  /** The bird reached the clump (fetch → carry), its nest (carry → display), finished (display → nest). */
  advance() {
    if (this.state === 'fetch') this.state = 'carry';
    else if (this.state === 'carry') {
      this.state = 'display';
      this.given++;
    } else if (this.state === 'display') this.state = 'nest';
    this.t = 0;
  }

  /** How fast the cormorant walks fetching and carrying it. */
  static readonly walk = FETCH_SPEED;

  /** In toward `pick`, afloat, as the bird comes down for it. */
  private wash(dt: number) {
    const dx = this.pick.x - this.pos.x;
    const dz = this.pick.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    const step = Math.min(WASH_SPEED * dt, Math.max(0, d - CLUMP_R * 0.6));
    if (d > 1e-4) {
      this.pos.x += (dx / d) * step;
      this.pos.z += (dz / d) * step;
    }
    this.pos.y = WATER_Y - FLOAT + 0.0015 * Math.sin(this.t * 1.7);
  }

  private drift(dt: number) {
    this.shove(dt);
    const k = Math.exp(-WATER_DRAG * dt);
    this.vel.x *= k;
    this.vel.z *= k;
    this.spin *= k;
    const nx = this.pos.x + this.vel.x * dt;
    const nz = this.pos.z + this.vel.z * dt;
    // Into water too shallow, or out of the square: it grounds there and stops.
    if (depthAt(nx, nz) < AFLOAT || Math.abs(nx) > 5.6 || Math.abs(nz) > 5.6) this.vel.x = this.vel.z = 0;
    else {
      this.pos.x = nx;
      this.pos.z = nz;
    }
    this.yaw += this.spin * dt;
    // A slow bob on the swell.
    this.pos.y = WATER_Y - FLOAT + 0.0015 * Math.sin(this.t * 1.7);
  }

  /**
   * The lizard's body (seen from above) meeting the clump. Met head on, it catches on the snout and is
   * pushed along ahead of it, drawn a little toward the middle of the snout, so it can be steered; met
   * side on, it's pushed out of the way.
   */
  private shove(dt: number) {
    const p = this.player.position;
    // Its fronds trail well down into the water, so a lizard swimming under the surface catches them too.
    if (p.y > this.pos.y + M.bodyRadius + 0.02 || p.y < this.pos.y - TRAIL) return;
    const fx = Math.sin(this.player.yaw);
    const fz = Math.cos(this.player.yaw);
    const rx = this.pos.x - p.x;
    const rz = this.pos.z - p.z;
    // Along the body (forward) and across it (to the right).
    const a = rx * fx + rz * fz;
    const l = rx * fz - rz * fx;
    const snout = M.bodyHalfLength + M.bodyRadius;
    if (Math.abs(l) > M.bodyRadius + CLUMP_R || a < -snout - CLUMP_R || a > snout + CLUMP_R) return;
    const v = this.player.velocity;
    const speed = v.x * fx + v.z * fz;
    if (a > M.bodyHalfLength && speed > 0.005) {
      // On the snout: kept just ahead of it, centring on it, moving with it.
      const ahead = snout + CLUMP_R * 0.7;
      const across = l * Math.exp(-3 * dt);
      this.pos.x = p.x + fx * ahead + fz * across;
      this.pos.z = p.z + fz * ahead - fx * across;
      this.vel.x = fx * speed * CARRY;
      this.vel.z = fz * speed * CARRY;
      this.spin = -across * 20;
      this.shoves++;
      return;
    }
    // Against its side: out of the way.
    const out = M.bodyRadius + CLUMP_R - Math.abs(l);
    const side = Math.sign(l) || 1;
    this.pos.x += fz * side * out;
    this.pos.z -= fx * side * out;
  }

  private place() {
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.y = this.yaw;
    // Carried, it hangs from the bill a little squashed; laid down, it slumps flat.
    const s = this.state === 'carry' ? 0.7 : 1;
    this.mesh.scale.set(s, this.state === 'adrift' ? 1 : 0.8, s);
  }
}

/** A loose floating mat: a dozen fronds of sea lettuce and red turf, tangled and lying flat, a few tips curling up out of the water. */
function clumpGeometry(g: { green: THREE.BufferGeometry; red: THREE.BufferGeometry }): THREE.BufferGeometry {
  const rand = rng(91);
  const parts: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  for (let i = 0; i < 20; i++) {
    const red = rand() < 0.4;
    const src = (red ? g.red : g.green).clone();
    // The base attribute set only (positions, normals, colours), so they merge.
    for (const name of Object.keys(src.attributes)) if (!['position', 'normal', 'color'].includes(name)) src.deleteAttribute(name);
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * CLUMP_R * 0.95;
    // Lying flat on the water, fanned out every which way from the middle, the odd tip curling up.
    const tip = rand() < 0.15 ? 1.1 + rand() * 0.25 : 1.45 + rand() * 0.2;
    e.set(tip * Math.cos(a + 1.3), rand() * Math.PI * 2, tip * Math.sin(a + 1.3));
    q.setFromEuler(e);
    const k = (red ? 0.9 : 1.1) * (0.75 + rand() * 0.5);
    m.compose(new THREE.Vector3(Math.cos(a) * r, (rand() - 0.6) * 0.003, Math.sin(a) * r), q, new THREE.Vector3(k, k * (0.5 + rand() * 0.3), k));
    src.applyMatrix4(m);
    parts.push(src.index ? src.toNonIndexed() : src);
  }
  const merged = mergeGeometries(parts, false)!;
  // Drift weed is darker and browner than living turf: sun-faded and wet.
  const col = merged.getAttribute('color') as THREE.BufferAttribute | undefined;
  if (col) {
    const c = new THREE.Color();
    const brown = new THREE.Color(0x5e5226);
    for (let i = 0; i < col.count; i++) {
      c.fromBufferAttribute(col, i).lerp(brown, 0.5 + 0.25 * ((i * 0.618) % 1));
      col.setXYZ(i, c.r, c.g, c.b);
    }
  }
  merged.computeBoundingSphere();
  return merged;
}

function clumpMaterial() {
  const material = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), side: THREE.DoubleSide });
  lineWeight(material, 0.75);
  return material;
}
