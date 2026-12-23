import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadGltf } from '../render/gltf';
import { toonGradient } from '../render/toon';
import { lineWeight } from '../render/cel';
import { rng, smoothstep, valueNoise } from '../world/noise';
import { WATER_Y } from '../world/shore';
import { CACTUS_GROUP, groundHeight, terrainHeight } from '../world/terrain';
import { covers, type Obstacle } from '../world/obstacles';
import type { Bush } from './bushes';
import {
  BURROWS,
  COLONY,
  cove,
  DUNES_EDGE,
  duneBelt,
  duneLava,
  duneRidges,
  duneSand,
  duneShoreX,
  lavaShape,
  NEST,
  RACER_HOMES,
  SAFE_POINTS,
  WIND,
} from './layout';

/**
 * The dunes' ground cover (models in assets-src/dune_floor.py), so the crossing reads like the
 * photos of a Galapagos nesting beach rather than clean sand with tufts dotted evenly over it:
 *
 * - Salt grass (Sporobolus) as it really grows on dunes: stiff single shoots in lines along buried
 *   runners across the open sand, thickening into grey-green mats on the crests and lee slopes, and
 *   long stretches with none at all.
 * - Under and round each saltbush: its dry leaves heaped under the canopy, dead grey twigs and
 *   straw, blown out downwind.
 * - Dead twigs strewn about, every size; black lava pebbles weathering off the flows and dug up in
 *   the burrows' spoil; bleached coral rubble along the strand; mangrove leaves under the mangroves.
 * - On the lava: lava cactus in big sprawling mats (solid, as the small clumps are), marine iguana
 *   skeletons and scattered bones, red crab moults by the water.
 *
 * Everything draws from its own random numbers and is laid down after every other prop and plant,
 * so nothing else moves. The drawn pieces are merged per ground tile and only drawn near the camera.
 */
const SEED = 113;
const TILE = 1;
/** Pieces are drawn within this reach of the camera (m); the grass and the fine litter nearer still. */
const DRAW_REACH = 3.4;
const NEAR_REACH = 2.2;
const EDGE = DUNES_EDGE;

export interface DuneFloorOptions {
  /** Everything already standing: the new pieces keep clear of it. */
  placed: readonly Obstacle[];
  bushes: readonly Bush[];
}

export class DuneFloor {
  /** The cactus mats, solid like the other cactus. */
  readonly obstacles: Obstacle[] = [];
  private tiles: { mesh: THREE.Mesh; reach: number }[] = [];

  static async load(url: string, scene: THREE.Scene, world: RAPIER.World, options: DuneFloorOptions) {
    const gltf = await loadGltf(url);
    const kit = new Map<string, { geometry: THREE.BufferGeometry; extras: Record<string, number> }>();
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.computeBoundingBox();
      kit.set(mesh.name, { geometry: mesh.geometry, extras: (mesh.userData ?? {}) as Record<string, number> });
    });
    return new DuneFloor(kit, scene, world, options);
  }

  private constructor(
    kit: Map<string, { geometry: THREE.BufferGeometry; extras: Record<string, number> }>,
    scene: THREE.Scene,
    world: RAPIER.World,
    { placed, bushes }: DuneFloorOptions,
  ) {
    const need = (name: string) => {
      const k = kit.get(name);
      if (!k) throw new Error(`dune-floor.glb has no ${name}`);
      return k;
    };
    const named = (prefix: string) => [...kit.keys()].filter((n) => n.startsWith(prefix)).sort();
    const rand = rng(SEED);
    const range = (a: number, b: number) => a + (b - a) * rand();
    const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)];
    const Y = new THREE.Vector3(0, 1, 0);
    const built = (x: number, z: number) => groundHeight(x, z) ?? terrainHeight(x, z);
    const s = (x: number, z: number) => x - duneShoreX(z);
    const all = () => [...placed, ...this.obstacles];
    /** Ground kept bare: burrow mouths, the nest, the safe points' crevices, among the adults. */
    const kept = (x: number, z: number, r: number) =>
      Math.abs(x) > EDGE - r ||
      Math.abs(z) > EDGE - r ||
      built(x, z) < WATER_Y + 0.004 ||
      Math.hypot(x - NEST.x, z - NEST.z) < r + 0.12 ||
      Math.hypot(x - COLONY.x, z - COLONY.z) < r + COLONY.r + 0.05 ||
      SAFE_POINTS.some((p) => Math.hypot(x - p.x, z - p.z) < r + p.r * 0.8) ||
      BURROWS.some((b) => Math.hypot(x - b.x, z - b.z) < r + 0.07 * b.size);

    // Cactus mats on the open lava, solid, well away from where the snakes lie up and the safe points.
    for (let i = 0, made = 0; i < 4000 && made < 8; i++) {
      const variant = made % 2 ? 'cactus_mat_1' : 'cactus_mat_0';
      const { geometry, extras } = need(variant);
      const sc = range(0.8, 1.2);
      const r = extras.radius * sc;
      const x = range(-EDGE, EDGE);
      const z = range(-EDGE, EDGE);
      if (kept(x, z, r) || s(x, z) > -0.25) continue;
      if (Math.hypot(x - COLONY.x, z - COLONY.z) < 1.4 || RACER_HOMES.some((h) => Math.hypot(x - h.x, z - h.z) < r + 0.75)) continue;
      if (SAFE_POINTS.some((p) => Math.hypot(x - p.x, z - p.z) < r + 0.6)) continue;
      let lava = true;
      for (let k = 0; k < 8 && lava; k++) lava = duneLava(x + Math.cos(k) * r, z + Math.sin(k) * r) > 0.85;
      if (!lava || duneLava(x, z) < 0.9 || all().some((o) => covers(o, x, z, r + 0.04))) continue;
      const yaw = range(0, 2 * Math.PI);
      // Set at the lava's mean height under it: the columns are rooted deep enough for the dips.
      let low = built(x, z);
      for (let k = 0; k < 8; k++) low += built(x + Math.cos(k) * r * 0.7, z + Math.sin(k) * r * 0.7);
      low /= 9;
      const mesh = new THREE.Mesh(geometry, solidMaterial.clone());
      mesh.position.set(x, low - 0.002, z);
      mesh.quaternion.setFromAxisAngle(Y, yaw);
      mesh.scale.setScalar(sc);
      mesh.castShadow = mesh.receiveShadow = true;
      const h = extras.height * sc;
      const collider = world.createCollider(
        RAPIER.ColliderDesc.cylinder(h / 2, r * 0.8)
          .setTranslation(x, low + h / 2, z)
          .setCollisionGroups((CACTUS_GROUP << 16) | 0xffff)
          .setFriction(0.9),
      );
      const name = `cactus-mat-${made}`;
      mesh.name = name;
      scene.add(mesh);
      this.obstacles.push({ name, kind: 'cactus', position: mesh.position, height: h, radius: r * 0.8, mesh, collider });
      made++;
    }

    const solidNow = all();
    /** Not inside a rock, log, trunk or cactus. */
    const bare = (x: number, z: number, r = 0) => !solidNow.some((o) => covers(o, x, z, r));
    const pieces = new Map<string, THREE.BufferGeometry[]>();
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const tint = new THREE.Color();
    const put = (name: string, x: number, z: number, scale: number, opts: { yaw?: number; sink?: number; shade?: number; lift?: number; near?: boolean; grass?: boolean; flat?: boolean } = {}) => {
      if (kept(x, z, 0.005)) return;
      const src = need(name).geometry;
      const e = 0.02;
      const dx = (built(x + e, z) - built(x - e, z)) / (2 * e);
      const dz = (built(x, z + e) - built(x, z - e)) / (2 * e);
      // Grass stands up out of the slope; litter lies on it.
      const up = opts.grass ? new THREE.Vector3(-dx * 0.3, 1, -dz * 0.3).normalize() : new THREE.Vector3(-dx, 1, -dz).normalize();
      q.setFromUnitVectors(Y, up).multiply(new THREE.Quaternion().setFromAxisAngle(Y, opts.yaw ?? range(0, 2 * Math.PI)));
      const box = src.boundingBox!;
      const y = built(x, z) + (opts.lift ?? 0) - (opts.sink ?? 0) * (box.max.y - box.min.y) * scale;
      m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(scale, scale, scale));
      const g = src.clone().applyMatrix4(m);
      const k = opts.shade ?? 0.15;
      tint.setRGB(1 + range(-k, k), 1 + range(-k, k) * 0.8, 1 + range(-k, k) * 0.6);
      const dim = 1 - range(0, k);
      const col = g.getAttribute('color') as THREE.BufferAttribute;
      for (let i = 0; i < col.count; i++) col.setXYZ(i, col.getX(i) * tint.r * dim, col.getY(i) * tint.g * dim, col.getZ(i) * tint.b * dim);
      const key = `${opts.grass ? 'g' : opts.near ? 'n' : 'f'}${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;
      const list = pieces.get(key) ?? [];
      list.push(g);
      pieces.set(key, list);
    };
    const shape = { hump: 0, lee: 0 };
    /** Patches where the salt grass has a hold and long stretches where it has none, a few metres across. */
    const holds = (x: number, z: number) => smoothstep(-0.15, 0.45, valueNoise(x / 1.1 - 21, z / 1.1 + 13, 117));
    const sandy = (x: number, z: number) => duneSand(x, z) > 0.97 && s(x, z) < -0.3;

    // Salt grass. Mats on the dune crests and down their lee, where blown sand keeps burying it and it
    // grows up through: big and small, some only a few shoots.
    const shoots = named('shoot_');
    const mats = named('mat_');
    const crest = (x: number, z: number) => {
      duneRidges(x, z, shape);
      return duneBelt(x) * Math.max(shape.hump, shape.lee * 0.8) * holds(x, z);
    };
    for (let i = 0, made = 0; i < 20000 && made < 160; i++) {
      const x = range(-EDGE, EDGE);
      const z = range(-EDGE, EDGE);
      if (!sandy(x, z) || rand() > crest(x, z) || !bare(x, z, 0.08)) continue;
      put(pick(mats), x, z, 0.45 + 1.0 * rand() ** 1.6, { grass: true, shade: 0.15, yaw: Math.atan2(WIND.x, WIND.z) + range(-0.5, 0.5) });
      // Loose shoots straggling out of it, downwind and along.
      for (let j = Math.floor(range(2, 10)); j > 0; j--) {
        const a = range(0, 2 * Math.PI);
        const d = range(0.07, 0.2);
        put(pick(shoots), x + Math.cos(a) * d, z + Math.sin(a) * d, range(0.5, 1.15), { grass: true, shade: 0.12 });
      }
      made++;
    }
    // Runners across the open sand: a line of shoots every few centimetres where a buried stem runs,
    // tallest in the middle of its run, gaps where it dips too deep, in the grass's patches.
    for (let i = 0, made = 0; i < 20000 && made < 300; i++) {
      let x = range(-EDGE, EDGE);
      let z = range(-EDGE, EDGE);
      if (!sandy(x, z) || rand() > 0.15 + 0.85 * holds(x, z)) continue;
      made++;
      let dir = range(0, 2 * Math.PI);
      const len = 0.12 + 0.55 * rand() ** 1.5;
      const tall = range(0.55, 1.2);
      for (let d = 0; d < len; ) {
        const stepLen = range(0.025, 0.06);
        d += stepLen;
        dir += range(-0.35, 0.35);
        x += Math.sin(dir) * stepLen;
        z += Math.cos(dir) * stepLen;
        if (!sandy(x, z) || !bare(x, z, 0.01) || rand() < 0.15) continue;
        const mid = Math.sin((d / len) * Math.PI);
        put(pick(shoots), x + range(-0.008, 0.008), z + range(-0.008, 0.008), tall * (0.45 + 0.6 * mid) * range(0.8, 1.15), { grass: true, shade: 0.12 });
        if (rand() < 0.25) put(pick(shoots), x + range(-0.015, 0.015), z + range(-0.015, 0.015), tall * range(0.35, 0.7), { grass: true, shade: 0.12 });
      }
    }
    // The odd lone shoot anywhere on the sand.
    for (let i = 0; i < 260; i++) {
      const x = range(-EDGE, EDGE);
      const z = range(-EDGE, EDGE);
      if (sandy(x, z) && bare(x, z, 0.01)) put(pick(shoots), x, z, range(0.4, 1.0), { grass: true, shade: 0.12 });
    }

    // Under and round each saltbush: its dry leaves heaped under the canopy, twigs and straw, and more
    // blown out downwind of it.
    const leaves = named('leaf_');
    const twigs = named('twig_');
    const straws = named('straw_');
    const downwind = Math.atan2(WIND.x, WIND.z);
    for (const b of bushes) {
      const n = Math.round(b.radius * 260);
      for (let j = 0; j < n; j++) {
        const a = range(0, 2 * Math.PI);
        const d = b.radius * Math.sqrt(rand()) * 0.95;
        const x = b.x + Math.sin(a) * d;
        const z = b.z + Math.cos(a) * d;
        if (bare(x, z, 0.004)) put(pick(leaves), x, z, range(0.7, 1.3), { shade: 0.3, lift: rand() * 0.002, near: true });
      }
      for (let j = Math.round(range(4, 9)); j > 0; j--) {
        const a = range(0, 2 * Math.PI);
        const d = b.radius * range(0.2, 1.1);
        const x = b.x + Math.sin(a) * d;
        const z = b.z + Math.cos(a) * d;
        if (bare(x, z, 0.02)) put(pick(twigs), x, z, range(0.6, 1.2), { shade: 0.12 });
      }
      // Blown out downwind: a tail of leaves and straw on the sand past its edge.
      for (let j = Math.round(range(8, 24)); j > 0; j--) {
        const a = downwind + range(-0.6, 0.6);
        const d = b.radius * (0.9 + 0.9 * rand() ** 1.5);
        const x = b.x + Math.sin(a) * d;
        const z = b.z + Math.cos(a) * d;
        if (!bare(x, z, 0.01)) continue;
        if (rand() < 0.75) put(pick(leaves), x, z, range(0.6, 1.2), { shade: 0.3, near: true });
        else put(pick(straws), x, z, range(0.6, 1.3), { shade: 0.15, near: true, yaw: downwind + range(-0.4, 0.4) });
      }
    }
    // Twigs and straw over the open sand, every size, thicker in the grass's patches and on the flats.
    for (let i = 0; i < 1400; i++) {
      const x = range(-EDGE, EDGE);
      const z = range(-EDGE, EDGE);
      if (duneSand(x, z) < 0.9 || rand() > 0.35 + 0.65 * holds(x, z) || !bare(x, z, 0.02)) continue;
      if (rand() < 0.7) put(pick(twigs), x, z, 0.5 + 0.9 * rand() ** 2, { shade: 0.12 });
      else put(pick(straws), x, z, range(0.6, 1.2), { shade: 0.15, near: true });
    }

    // Black lava pebbles: weathering off the flows onto the sand round them, and dug up in the burrows' spoil.
    const pebbles = named('pebble_');
    for (let i = 0; i < 14000; i++) {
      const x = range(-EDGE, EDGE);
      const z = range(-EDGE, EDGE);
      const fringe = smoothstep(-0.25, 0.05, lavaShape(x, z)) * duneSand(x, z);
      const patch = smoothstep(0.0, 0.6, valueNoise(x / 0.3 + 5, z / 0.3 - 9, 118));
      if (fringe < 0.05 || rand() > fringe * (0.25 + 0.75 * patch) || !bare(x, z, 0.01)) continue;
      put(pick(pebbles), x, z, 0.002 + 0.012 * rand() ** 3, { sink: 0.4, shade: 0.12, near: true });
    }
    for (const b of BURROWS) {
      for (let j = Math.round(range(3, 10)); j > 0; j--) {
        const back = range(0.1, 0.2) * b.size;
        const x = b.x - Math.sin(b.yaw) * back + range(-0.05, 0.05);
        const z = b.z - Math.cos(b.yaw) * back + range(-0.05, 0.05);
        if (bare(x, z, 0.01)) put(pick(pebbles), x, z, 0.003 + 0.01 * rand() ** 2, { sink: 0.35, shade: 0.12, near: true });
      }
    }
    // Bleached coral rubble along the strand and round the cove.
    const corals = named('coral_');
    for (let i = 0; i < 6000; i++) {
      const z = range(-EDGE, EDGE);
      const x = duneShoreX(z) - range(0, 0.9) ** 1.5;
      if (duneSand(x, z) < 0.8 || rand() > 0.3 + 0.7 * cove(z) || !bare(x, z, 0.01)) continue;
      if (i % 4 === 0) put(pick(corals), x, z, range(0.6, 1.4), { shade: 0.1 });
    }
    // Fallen mangrove leaves under the mangroves.
    for (const o of solidNow) {
      if (!o.name.startsWith('mangrove')) continue;
      for (let j = 0; j < 70; j++) {
        const a = range(0, 2 * Math.PI);
        const d = range(0.05, 0.4);
        const x = o.position.x + Math.cos(a) * d;
        const z = o.position.z + Math.sin(a) * d;
        if (bare(x, z, 0.005)) put(rand() < 0.6 ? 'mleaf_0' : 'mleaf_1', x, z, range(0.7, 1.2), { shade: 0.25, lift: rand() * 0.002 });
      }
    }
    // On the lava: bones of iguanas that died there (one skeleton out on the flat by the colony, one
    // in the lava field), scattered bones, and red crab moults by the water.
    const onLava = (x: number, z: number, r: number) => duneLava(x, z) > 0.9 && bare(x, z, r);
    const spot = (where: (x: number, z: number) => boolean) => {
      for (let i = 0; i < 3000; i++) {
        const x = range(-EDGE, EDGE);
        const z = range(-EDGE, EDGE);
        if (where(x, z)) return [x, z] as const;
      }
      return null;
    };
    for (const where of [
      (x: number, z: number) => Math.hypot(x - COLONY.x, z - COLONY.z) > 1.1 && Math.hypot(x - COLONY.x, z - COLONY.z) < 1.8 && onLava(x, z, 0.3),
      (x: number, z: number) => Math.abs(x) < 1.5 && onLava(x, z, 0.3) && RACER_HOMES.every((h) => Math.hypot(x - h.x, z - h.z) > 0.4),
    ]) {
      const at = spot(where);
      if (at) put('skeleton_0', at[0], at[1], range(0.85, 1.05), { shade: 0.08 });
    }
    for (let i = 0; i < 5; i++) {
      const at = spot((x, z) => onLava(x, z, 0.1) && s(x, z) > -1.6);
      if (at) put('bones_0', at[0], at[1], range(0.8, 1.2), { shade: 0.08 });
    }
    for (let i = 0; i < 18; i++) {
      const at = spot((x, z) => onLava(x, z, 0.04) && s(x, z) > -0.5);
      if (at) put(i % 3 ? 'claw_0' : 'moult_0', at[0], at[1], range(0.8, 1.2), { shade: 0.12 });
    }

    for (const [key, list] of pieces) {
      const merged = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, key.startsWith('g') ? grassMaterial : litterMaterial);
      mesh.name = `dune-floor-${key}`;
      mesh.receiveShadow = true;
      // The bigger pieces (twigs, bones, coral) cast their own small shadows.
      mesh.castShadow = key.startsWith('f');
      scene.add(mesh);
      this.tiles.push({ mesh, reach: key.startsWith('f') ? DRAW_REACH : NEAR_REACH });
    }
  }

  /** Show only what's near the camera: past its reach a twig or a shoot is a speck in the haze. */
  update(camera: THREE.Vector3) {
    for (const { mesh, reach } of this.tiles) {
      const c = mesh.geometry.boundingSphere!.center;
      mesh.visible = Math.hypot(c.x - camera.x, c.z - camera.z) < reach + TILE * 0.71;
    }
  }
}

/** Each cactus mat gets its own copy: the camera cuts its see-through hole into each one's material. */
const solidMaterial = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() });
/** Litter: double-sided so a curled leaf's underside shows, inked lightly so the pieces don't turn to scribble. */
const litterMaterial = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), side: THREE.DoubleSide });
lineWeight(litterMaterial, 0.35);
/** The grass: inked more lightly still, or its fine leaves turn to black scribble. */
const grassMaterial = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), side: THREE.DoubleSide });
lineWeight(grassMaterial, 0.12);
