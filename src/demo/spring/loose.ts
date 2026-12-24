import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { toonGradient } from '../../render/toon';
import { terrainHeight } from '../../world/terrain';
import { inOcean, WATER_Y } from '../../world/shore';
import { SURGE } from './springLizard';

/** Sea water's density (kg/m³), for what floats. */
const WATER = 1025;

interface Loose {
  body: RAPIER.RigidBody;
  mesh: THREE.Mesh;
  /** Its bounding radius (m) and volume (m³), for how far under it is and how much it's held up. */
  radius: number;
  volume: number;
  prev: THREE.Vector3;
  prevQ: THREE.Quaternion;
}

/**
 * Loose things for the spring demo, all dynamic bodies: beach pebbles the lizard can shove and step
 * on, and bits of driftwood that float and roll in the surge. Drawn at interpolated poses.
 */
export class LooseThings {
  readonly list: Loose[] = [];
  private clock = 0;

  constructor(
    private scene: THREE.Scene,
    private world: RAPIER.World,
  ) {}

  /** Scatter them round (x, z), on land and in the shallows, from a fixed seed so every load is alike. */
  scatter(x: number, z: number) {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const gradient = toonGradient();
    const stone = [0x3b3836, 0x55504a, 0x6d665c, 0x2e2c2b].map((c) => new THREE.MeshToonMaterial({ color: c, gradientMap: gradient }));
    const wood = new THREE.MeshToonMaterial({ color: 0xb9ab92, gradientMap: gradient });
    for (let i = 0; i < 26; i++) {
      const a = rand() * Math.PI * 2;
      const d = 0.12 + rand() * 0.55;
      const px = x + Math.cos(a) * d;
      const pz = z + Math.sin(a) * d;
      const r = 0.006 + rand() * 0.008;
      const g = new THREE.IcosahedronGeometry(r, 1);
      // Squash and nick each one so they're water-worn cobbles, not marbles.
      const pos = g.attributes.position;
      for (let k = 0; k < pos.count; k++) {
        const s = 0.85 + rand() * 0.25;
        pos.setXYZ(k, pos.getX(k) * s * 1.15, pos.getY(k) * s * 0.7, pos.getZ(k) * s);
      }
      g.computeVertexNormals();
      this.add(px, pz, r, g, stone[i % stone.length], RAPIER.ColliderDesc.convexHull(pos.array as Float32Array)!.setDensity(2600), (4 / 3) * Math.PI * r ** 3 * 0.8);
    }
    for (let i = 0; i < 4; i++) {
      const a = rand() * Math.PI * 2;
      const d = 0.2 + rand() * 0.5;
      const half = 0.035 + rand() * 0.04;
      const r = 0.005 + rand() * 0.004;
      const g = new THREE.CapsuleGeometry(r, half * 2, 3, 7);
      g.rotateZ(Math.PI / 2);
      const px = x + Math.cos(a) * d;
      const pz = z + Math.sin(a) * d;
      const capsule = RAPIER.ColliderDesc.capsule(half, r).setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2)).setDensity(550);
      this.add(px, pz, half + r, g, wood, capsule, Math.PI * r * r * half * 2, rand() * Math.PI);
    }
  }

  private add(x: number, z: number, radius: number, g: THREE.BufferGeometry, material: THREE.Material, shape: RAPIER.ColliderDesc, volume: number, yaw = 0) {
    const y = Math.max(terrainHeight(x, z), WATER_Y - 0.01) + radius + 0.01;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z).setRotation(q).setCcdEnabled(true).setLinearDamping(0.05).setAngularDamping(0.4));
    this.world.createCollider(shape.setFriction(0.6).setRestitution(0.1), body);
    const mesh = new THREE.Mesh(g, material);
    mesh.castShadow = true;
    this.scene.add(mesh);
    this.list.push({ body, mesh, radius, volume, prev: new THREE.Vector3(x, y, z), prevQ: q.clone() });
  }

  /** Buoyancy and the surge's drag, before the physics step. */
  step(dt: number) {
    this.clock += dt;
    const surge = SURGE.speed * Math.sin((this.clock * 2 * Math.PI) / SURGE.period);
    for (const l of this.list) {
      const t = l.body.translation();
      const r = l.body.rotation();
      l.prev.set(t.x, t.y, t.z);
      l.prevQ.set(r.x, r.y, r.z, r.w);
      if (!inOcean(t.x, t.z)) continue;
      const sub = THREE.MathUtils.clamp((WATER_Y - (t.y - l.radius * 0.5)) / l.radius, 0, 1);
      if (sub <= 0) continue;
      const m = l.body.mass();
      const v = l.body.linvel();
      const w = l.body.angvel();
      const up = WATER * l.volume * sub * 9.81 * dt;
      l.body.applyImpulse({ x: (surge - v.x) * 2 * sub * m * dt, y: up - v.y * 3 * sub * m * dt, z: -v.z * 2 * sub * m * dt }, true);
      l.body.setAngvel({ x: w.x * (1 - 2 * dt * sub), y: w.y * (1 - 2 * dt * sub), z: w.z * (1 - 2 * dt * sub) }, true);
    }
  }

  /** Draw each where it is, `alpha` of the way from the last step's pose. */
  update(alpha: number) {
    for (const l of this.list) {
      const t = l.body.translation();
      const r = l.body.rotation();
      l.mesh.position.lerpVectors(l.prev, new THREE.Vector3(t.x, t.y, t.z), alpha);
      l.mesh.quaternion.slerpQuaternions(l.prevQ, new THREE.Quaternion(r.x, r.y, r.z, r.w), alpha);
    }
  }
}
