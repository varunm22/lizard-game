import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadBinary, loadGltf } from '../render/gltf';
import { lineWeight } from '../render/cel';
import { rng, smoothstep, valueNoise } from '../world/noise';
import { WATER_Y } from '../world/shore';
import { hull } from '../world/obstacles';
import {
  band,
  FINISH,
  FLOOR_GRID,
  FLOORS,
  HOLES,
  JAMEO,
  KEEP_CLEAR,
  lightAt,
  outside,
  POOLS,
  RAMPS,
  rockShade,
  ROOSTS,
  segmentDistance,
  START,
  SUNLIT,
  tunnelsHeight,
  type XZ,
} from './layout';

/**
 * What lies on the tunnels' floors (models in assets-src/tunnels_litter.py), so they read as the
 * floors of real lava tubes rather than a clean pour. Photos of the Galapagos tubes show:
 *
 * - Grit and angular chips spalled off the roof, heaped against the walls and round fallen blocks,
 *   spread thin down the middle, in patches; flat plates of roof lying where they fell; now and then a
 *   piece big enough to climb, solid, by the walls (never in the routes, `KEEP_CLEAR`).
 * - Reddish-brown silt washed into low spots down the middle of the tubes.
 * - Lavacicles, drips of glaze hanging from the roofs in clusters.
 * - The twilight zone: under skylights, holes and the jameo, moss cushions, ferns, maidenhair on the
 *   wet foot of the walls and pennywort, thick in the light and thinning into the dark (by the baked
 *   glow), a few tufts of grass where the sun falls.
 * - Out at the sea mouth and on the cove's beach, sea-worn black cobbles, green with algae at the water.
 *
 * Everything is drawn unlit like the rock, its colour baked from the light where it lies, merged per
 * floor tile and only drawn near the camera. It draws from its own random numbers, so nothing else in
 * the level moves.
 */
const SEED = 131;
/** Merged per square tile this wide (m) and floor, drawn within REACH of the camera (grit within NEAR). */
const TILE = 0.75;
const REACH = 2.6;
const NEAR = 1.5;

type Kit = Map<string, THREE.BufferGeometry>;
interface PutOptions {
  /** Share of its height sunk below the floor. */
  sink?: number;
  /** Tilted to lie at a random small angle. */
  tilt?: number;
  /** Squash its height by this (silt patches stay a few millimetres high). */
  flat?: number;
  /** Green: drawn double-sided, inked lightly, lit evenly rather than by its faces. */
  green?: boolean;
  /** Only drawn close (grit). */
  near?: boolean;
  /** Hang from the roof point given (drips): y is the roof, nothing sunk. */
  hang?: boolean;
  /** Darken by this. */
  dim?: number;
}

export class TunnelsLitter {
  /** The stones big enough to climb, solid. */
  readonly solids: { x: number; z: number; r: number; floor: number; collider: RAPIER.Collider }[] = [];
  /** How many pieces of each kind were laid, for the tests. */
  readonly counts: Record<string, number> = {};
  /** Where the green things grew (x, y, z, glow there), for the tests. */
  readonly green: { x: number; y: number; z: number; glow: number }[] = [];
  readonly materials: THREE.Material[] = [stoneMaterial, greenMaterial];
  private tiles: { mesh: THREE.Mesh; reach: number }[] = [];

  static async load(kitUrl: string, gridUrl: string, scene: THREE.Scene, world: RAPIER.World, rock: RAPIER.Collider) {
    const [gltf, grid] = await Promise.all([loadGltf(kitUrl), loadBinary(gridUrl)]);
    const kit: Kit = new Map();
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.computeBoundingBox();
      kit.set(mesh.name, mesh.geometry);
    });
    return new TunnelsLitter(kit, new Uint8Array(grid), scene, world, rock);
  }

  private constructor(kit: Kit, grid: Uint8Array, scene: THREE.Scene, world: RAPIER.World, rock: RAPIER.Collider) {
    const need = (name: string) => {
      const g = kit.get(name);
      if (!g) throw new Error(`tunnels-litter.glb has no ${name}`);
      return g;
    };
    const named = (prefix: string) => [...kit.keys()].filter((n) => n.startsWith(prefix)).sort();
    const rand = rng(SEED);
    const range = (a: number, b: number) => a + (b - a) * rand();
    const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)];
    const [sx, sz] = FLOOR_GRID.size;
    const cell = FLOOR_GRID.cell;
    const [ox, oz] = FLOOR_GRID.origin;
    const byte = (fl: number, i: number, k: number, c: number) =>
      i < 0 || k < 0 || i >= sx || k >= sz ? 0 : grid[(((fl * sz + k) * sx + i) * 2) + c];
    /** Distance (m) from (x, z), 3 cm over floor fl, to the nearest rock; 0 in the rock. */
    const wallAt = (fl: number, x: number, z: number) => {
      const fx = (x - ox) / cell;
      const fz = (z - oz) / cell;
      const i = Math.floor(fx);
      const k = Math.floor(fz);
      const u = fx - i;
      const v = fz - k;
      const w = (a: number, b: number) => byte(fl, a, b, 0);
      return ((w(i, k) * (1 - u) + w(i + 1, k) * u) * (1 - v) + (w(i, k + 1) * (1 - u) + w(i + 1, k + 1) * u) * v) / 1000;
    };
    /** The air's height (m) over floor fl at (x, z), Infinity open to the sky, 0 in the rock. */
    const roofAt = (fl: number, x: number, z: number) => {
      const r = byte(fl, Math.round((x - ox) / cell), Math.round((z - oz) / cell), 1);
      return r === 255 ? Infinity : r * 0.004;
    };
    const down = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    const up = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    /** The floor's height at (x, z): the heightfield below, the rock's upper floor exactly as built. */
    const floorY = (fl: number, x: number, z: number) => {
      if (fl === 0) return tunnelsHeight(x, z);
      down.origin = { x, y: FLOORS[1] + 0.04, z };
      const hit = rock.castRay(down, 0.08, true);
      return hit === null ? null : FLOORS[1] + 0.04 - hit;
    };
    const lanes = (fl: number, x: number, z: number, r: number) =>
      KEEP_CLEAR.some((l) => l.floor === fl && segmentDistance(x, z, l.a, l.b) < l.r + r) ||
      HOLES.some((h) => segmentDistance(x, z, h.a, h.b) < h.r + r + 0.1) ||
      RAMPS.some((rp) => {
        const len = Math.hypot(rp.top.x - rp.foot.x, rp.top.z - rp.foot.z);
        const ux = (rp.top.x - rp.foot.x) / len;
        const uz = (rp.top.z - rp.foot.z) / len;
        const a: XZ = { x: rp.foot.x - ux * 0.3, z: rp.foot.z - uz * 0.3 };
        const b: XZ = { x: rp.top.x + ux * 0.25, z: rp.top.z + uz * 0.25 };
        return segmentDistance(x, z, a, b) < 0.26 + r;
      }) ||
      POOLS.some((p) => Math.hypot((x - p.x) / (p.rx + 0.1), (z - p.z) / (p.rz + 0.1)) < 1.25) ||
      ROOSTS.some((ro) => Math.hypot(x - ro.x, z - ro.z) < 0.25 + r) ||
      Math.hypot(x - START.x, z - START.z) < 0.35 + r ||
      Math.hypot(x - FINISH.x, z - FINISH.z) < FINISH.r + 0.15 + r;

    const pieces = new Map<string, THREE.BufferGeometry[]>();
    const lit = { sun: 0, glow: 0 };
    const tint = new THREE.Color();
    const sunTint = new THREE.Color();
    const Y = new THREE.Vector3(0, 1, 0);
    const n = new THREE.Vector3();
    /** Lay a piece of the kit at (x, y, z) on floor fl, scaled by s (or s and a flatter height). */
    const put = (name: string, fl: number, x: number, y: number, z: number, s: number, o: PutOptions = {}) => {
      const base = need(name);
      const box = base.boundingBox!;
      const g = base.clone();
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion().setFromAxisAngle(Y, range(0, 2 * Math.PI));
      if (o.tilt) q.premultiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(range(-o.tilt, o.tilt), 0, range(-o.tilt, o.tilt))));
      const sy = s * (o.flat ?? 1);
      const lift = o.hang ? 0.003 : -box.min.y * sy - (o.sink ?? 0) * (box.max.y - box.min.y) * sy;
      m.compose(new THREE.Vector3(x, y + lift, z), q, new THREE.Vector3(s, sy, s));
      g.applyMatrix4(m);
      // Baked light, as the rock's: toon bands of the glow, warm where the sun falls, and for stone
      // the faces' own shading; green things lit evenly, a touch brighter in the light they grow toward.
      lightAt(x, y + 0.03, z, lit);
      const sun = smoothstep(0.25, 0.6, lit.sun);
      const glow = band(lit.glow);
      const pos = g.getAttribute('position') as THREE.BufferAttribute;
      const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
      const col = g.getAttribute('color') as THREE.BufferAttribute;
      const out = new Float32Array(pos.count * 3);
      const jitter = range(0.85, 1.12) * (o.dim ?? 1);
      for (let i = 0; i < pos.count; i++) {
        tint.fromBufferAttribute(col, i).multiplyScalar(jitter * glow);
        if (!o.green) {
          n.fromBufferAttribute(nrm, i);
          tint.multiplyScalar(rockShade(n.x, n.y, n.z, 1) * (0.85 + 0.15 * Math.max(0, n.y)));
        }
        tint.lerp(sunTint.copy(tint).multiply(SUNLIT).multiplyScalar(o.green ? 1.5 : 2.1), sun);
        if (y < WATER_Y) tint.multiplyScalar(0.75);
        tint.toArray(out, i * 3);
      }
      g.deleteAttribute('normal');
      g.setAttribute('color', new THREE.BufferAttribute(out, 3));
      const key = `${o.green ? 'g' : o.near ? 'n' : 's'}${fl}:${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;
      pieces.set(key, [...(pieces.get(key) ?? []), g]);
      const kind = name.replace(/_\d+$/, '');
      this.counts[kind] = (this.counts[kind] ?? 0) + 1;
      if (o.green) this.green.push({ x, y, z, glow: lit.glow });
      return { g, box, s, q, at: new THREE.Vector3(x, y + lift, z) };
    };
    /** A stone big enough to climb: drawn like the rest and solid (its hull), by a wall, off the routes. */
    const solid = (name: string, fl: number, x: number, y: number, z: number, r: number, sink: number) => {
      const base = need(name);
      const box = base.boundingBox!;
      const s = r / Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z);
      if (this.solids.some((o) => o.floor === fl && Math.hypot(o.x - x, o.z - z) < o.r + r + 0.01)) return false;
      const placed = put(name, fl, x, y, z, s, { sink });
      const scaled = base.clone().scale(s, s, s);
      const collider = world.createCollider(hull(scaled).setTranslation(placed.at.x, placed.at.y, placed.at.z).setRotation(placed.q).setFriction(0.9));
      scaled.dispose();
      this.solids.push({ x, z, r, floor: fl, collider });
      return true;
    };

    const grits = named('grit_');
    const chips = ['chip_0', 'chip_1', 'chip_2'];
    const plates = ['chip_3', 'chip_4'];
    const silts = named('silt_');
    const drips = named('drip_');
    const ferns = named('fern_');
    const maidens = named('maidenhair_');
    const mosses = named('moss_');
    const pennies = named('pennywort_');
    const tufts = named('tuft_');
    const cobbles = ['cobble_0', 'cobble_1', 'cobble_2'];
    const area = cell * cell;
    /** Pieces to lay in a cell from a density per square metre: the whole part, and the rest by chance. */
    const howMany = (density: number) => {
      const d = density * area;
      return Math.floor(d) + (rand() < d - Math.floor(d) ? 1 : 0);
    };

    for (let fl = 0; fl < 2; fl++) {
      for (let k = 0; k < sz; k++) {
        for (let i = 0; i < sx; i++) {
          const w0 = byte(fl, i, k, 0);
          if (w0 < 8) continue;
          const cx = ox + i * cell;
          const cz = oz + k * cell;
          if (Math.abs(cx) > 4.93 || Math.abs(cz) > 4.93) continue;
          // Patchiness at a few scales: heaps, sweeps of grit, bare stretches.
          const patch = smoothstep(-0.45, 0.55, valueNoise(cx / 0.22 + 5 * fl, cz / 0.22, 41) * 0.7 + valueNoise(cx / 0.07, cz / 0.07, 42) * 0.3);
          // Heaps: grit and chips lie thick in some spots (fallen together, washed together) and hardly at all in others.
          const heap = smoothstep(0.45, 0.95, patch) ** 1.5;
          const sweep = smoothstep(-0.2, 0.6, valueNoise(cx / 0.6 - 3, cz / 0.6 + 9 * fl, 43));
          lightAt(cx, FLOORS[fl] + 0.04, cz, lit);
          const glow = lit.glow;
          const sunny = lit.sun;
          const sky = roofAt(fl, cx, cz) === Infinity;
          const shore = fl === 0 && (outside(cx, cz) > 0.25 || tunnelsHeight(cx, cz) < WATER_Y + 0.025);
          const jobs: [string, number][] = [];
          const wall = w0 / 1000;
          const talus = smoothstep(0.09, 0.01, wall);
          // The jameo's floor: the rubble and soil of the collapse, overgrown where the light falls.
          const jameo = fl === 0 && sky ? smoothstep(1, 0.6, Math.hypot(cx - JAMEO.x, cz - JAMEO.z) / (JAMEO.r + 0.3)) : 0;
          if (shore) {
            // The sea mouth and the cove: sea-worn cobbles of every size, gravel between.
            jobs.push(['cobble', 700 * (0.3 + 0.7 * patch)], ['grit', 900 * (0.3 + 0.7 * patch)], ['bigcobble', 40 * patch]);
          } else {
            jobs.push(
              ['grit', 90 + 3200 * (0.25 + 0.75 * Math.max(talus, jameo)) * heap + 400 * jameo],
              ['chip', 12 + 260 * (0.2 + 0.8 * Math.max(talus, jameo)) * heap + 60 * jameo],
              ['plate', 22 * (0.3 + 0.7 * talus) * sweep * (0.4 + 0.6 * heap)],
              ['stone', 34 * smoothstep(0.06, 0.015, wall) * patch + 30 * jameo * heap],
              ['silt', 70 * smoothstep(0.04, 0.11, wall) * smoothstep(0.15, 0.6, sweep) * (1 - 0.7 * heap) * (sky ? 0 : 1 - smoothstep(0.3, 0.6, glow))],
              ['drip', sky ? 0 : 45 * smoothstep(0.1, 0.6, patch) * (1 - smoothstep(0.3, 0.7, glow))],
              ['moss', (70 + 120 * jameo) * smoothstep(0.22, 0.7, glow) * (0.3 + 0.7 * talus) * (0.3 + 0.7 * patch) * (1 - 0.5 * smoothstep(0.5, 0.9, sunny))],
              ['fern', (40 + 20 * jameo) * smoothstep(0.3, 0.75, glow) * (sky ? 0.5 + 0.5 * patch : smoothstep(0.14, 0.03, wall)) * (1 - 0.6 * smoothstep(0.4, 0.8, sunny))],
              ['maidenhair', 60 * smoothstep(0.28, 0.7, glow) * smoothstep(0.04, 0.012, wall)],
              ['pennywort', (40 + 90 * jameo) * smoothstep(0.35, 0.85, glow) * patch],
              ['tuft', sky ? 70 * smoothstep(0.4, 0.8, sunny) * patch : 0],
            );
          }
          for (const [job, density] of jobs) {
            for (let c = howMany(density); c > 0; c--) {
              const x = cx + range(-0.5, 0.5) * cell;
              const z = cz + range(-0.5, 0.5) * cell;
              const wallHere = wallAt(fl, x, z);
              if (wallHere < 0.004) continue;
              const y = floorY(fl, x, z);
              if (y === null) continue;
              const wet = y < WATER_Y - 0.002;
              if (job === 'grit') {
                if (wet && !shore) continue;
                // Mostly fine, now and then a coarser grain.
                put(pick(grits), fl, x, y, z, 0.0025 + 0.008 * rand() ** 2.2, { sink: 0.35, tilt: 0.5, near: true });
              } else if (job === 'chip') {
                if (wet || wallHere < 0.012) continue;
                put(pick(chips), fl, x, y, z, 0.005 + 0.011 * rand() ** 1.8, { sink: 0.4, tilt: 0.4 });
              } else if (job === 'plate') {
                if (wet || wallHere < 0.02) continue;
                put(pick(plates), fl, x, y, z, range(0.014, 0.03), { sink: 0.35, tilt: 0.12 });
              } else if (job === 'stone') {
                const r = range(0.014, 0.03);
                if (wet || wallHere < r * 0.7 || lanes(fl, x, z, r + 0.04)) continue;
                solid(pick(chips), fl, x, y, z, r, range(0.3, 0.45));
              } else if (job === 'silt') {
                if (wet) continue;
                const s = range(0.08, 0.22);
                if (wallHere < s * 0.4) continue;
                put(pick(silts), fl, x, y, z, s, { flat: 0.003 / (0.05 * s) });
              } else if (job === 'drip') {
                const roof = roofAt(fl, x, z);
                if (roof < 0.12 || roof > 0.8) continue;
                up.origin = { x, y: y + 0.05, z };
                const hit = rock.castRayAndGetNormal(up, 0.9, true);
                if (hit === null || hit.normal.y > -0.55) continue;
                put(pick(drips), fl, x, y + 0.05 + hit.timeOfImpact, z, range(0.8, 1.6), { hang: true });
              } else if (job === 'moss') {
                if (wet) continue;
                // A few cushions run together, one bigger, the rest small, low and dark in the damp.
                const big = 0.012 + 0.03 * rand() ** 2;
                for (let m = 1 + Math.floor(rand() * 3); m > 0; m--) {
                  const a = range(0, 2 * Math.PI);
                  const d = m === 1 ? 0 : range(0.6, 1.2) * big;
                  const mx = x + Math.cos(a) * d;
                  const mz = z + Math.sin(a) * d;
                  const my = floorY(fl, mx, mz);
                  if (my === null || wallAt(fl, mx, mz) < 0.004) continue;
                  put(pick(mosses), fl, mx, my, mz, m === 1 ? big : big * range(0.35, 0.7), { sink: 0.35, green: true, dim: 0.8 });
                }
              } else if (job === 'fern') {
                if (wet || lanes(fl, x, z, 0.0)) continue;
                put(pick(ferns), fl, x, y, z, range(0.6, 1.15), { green: true });
              } else if (job === 'maidenhair') {
                if (wet) continue;
                put(pick(maidens), fl, x, y, z, range(0.7, 1.2), { green: true });
              } else if (job === 'pennywort') {
                if (wet) continue;
                put(pick(pennies), fl, x, y, z, range(0.7, 1.2), { green: true });
              } else if (job === 'tuft') {
                if (wet || lanes(fl, x, z, 0.0)) continue;
                put(pick(tufts), fl, x, y, z, range(0.7, 1.2), { green: true });
              } else if (job === 'cobble') {
                if (y < WATER_Y - 0.03) continue;
                const algae = y < WATER_Y + 0.008 && rand() < 0.6;
                put(algae ? 'cobble_3' : pick(cobbles), fl, x, y, z, 0.004 + 0.01 * rand() ** 1.6, { sink: 0.3, tilt: 0.3 });
              } else if (job === 'bigcobble') {
                const r = range(0.014, 0.032);
                if (y < WATER_Y - 0.02 || wallHere < r * 0.7 || lanes(fl, x, z, r)) continue;
                solid(y < WATER_Y + 0.008 ? 'cobble_3' : pick(cobbles), fl, x, y, z, r, range(0.25, 0.4));
              }
            }
          }
        }
      }
    }

    for (const [key, list] of pieces) {
      const merged = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, key.startsWith('g') ? greenMaterial : stoneMaterial);
      mesh.name = `tunnels-litter-${key}`;
      scene.add(mesh);
      this.tiles.push({ mesh, reach: key.startsWith('n') ? NEAR : REACH });
    }
  }

  /** Show only what's near the camera: past REACH a chip of rock is a speck in the dark. */
  update(camera: THREE.Vector3) {
    for (const { mesh, reach } of this.tiles) {
      const c = mesh.geometry.boundingSphere!.center;
      mesh.visible = Math.hypot(c.x - camera.x, c.z - camera.z) < reach + TILE * 0.71;
    }
  }

  /** Triangles in the litter now drawn and in all of it, for the tests. */
  triangles() {
    let drawn = 0;
    let all = 0;
    for (const { mesh } of this.tiles) {
      const t = (mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count) / 3;
      all += t;
      if (mesh.visible) drawn += t;
    }
    return { drawn, all };
  }
}

/** Stone, silt and drips: unlit, the light baked into their colours, inked a little lighter than the rock. */
const stoneMaterial = new THREE.MeshBasicMaterial({ vertexColors: true });
lineWeight(stoneMaterial, 0.4);
/** Green things: double-sided, inked lightly so fronds and leaves don't turn to scribble. */
const greenMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
lineWeight(greenMaterial, 0.15);
