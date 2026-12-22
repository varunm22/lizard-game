import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadGltf } from '../render/gltf';
import { toonGradient } from '../render/toon';
import { lineWeight } from '../render/cel';
import { rng, smoothstep, valueNoise } from '../world/noise';
import { WATER_Y } from '../world/shore';
import { groundHeight, TERRAIN_SIZE, terrainHeight } from '../world/terrain';
import { covers, hull, type Obstacle } from '../world/obstacles';
import {
  acrossChannel, CREEK, FINISH, HERON_HAUNTS, ISLETS, JAM, LAGOON_EDGE, lagoonLava, LOG_POOL, SAFE_POINTS, START, westCoastX,
} from './layout';

/**
 * The lagoon's ground cover (models in assets-src/lagoon_floor.py), checked against photos of
 * Galapagos red mangrove lagoons: what makes the mud, the shallows and the lava read as a real
 * mangrove lagoon rather than smooth paint with trees stood on it.
 *
 * - Under the mangroves, the mud all but hidden by their fallen leaves: mostly dried silver-grey and
 *   grey-brown, fresh ones yellow and orange, a few green; thick at the trees' feet and along the
 *   fringe, thinning out over the open mud, drifted into a wrack line at the water's edge. Twigs
 *   among them, and seedlings coming up through them in the gaps.
 * - Out on the open mud and the sand bar, fiddler crab burrows in colonies, each with its collar and
 *   pellets; horn snails and broken shell, the sand bar's shell hash thickest.
 * - In the shallows: patches of dark olive algal mat and tufts on the bed, sunk leaves going black
 *   near the trees, lava cobbles rolled out from the coast and the knobs, filmed green.
 * - On the lava: rubble of every size in its hollows and a cobble beach along the waterline; the
 *   bigger stones out of the water are solid, the rest drawn only.
 * - The ground itself darkened under the leaf mat, where the mud stays damp.
 *
 * Everything draws from its own random numbers and is laid down after every other prop, so nothing
 * else moves. Nothing solid goes where the log floats (its pool, the creek and the channel), on the
 * herons' spots, the start, the finish, the safe point or an algae patch.
 */
const SEED = 151;
/** Pieces are merged per square tile this wide (m), and only drawn within DRAW_REACH of the camera. */
const TILE = 1.5;
const DRAW_REACH = 3.4;
/** The fine pieces (the thick of the leaf mat, pellets, grit) only this near, in finer tiles. */
const NEAR_REACH = 1.8;
const NEAR_TILE = 1;
const EDGE = LAGOON_EDGE;

export interface LagoonFloorOptions {
  /** Everything already standing (mangroves, rocks, driftwood): new stones keep clear of it. */
  placed: readonly Obstacle[];
  /** Red mangroves as placed (sapling or not): the leaf mat thickens round them. */
  trees: readonly { x: number; z: number; reach: number; sapling: boolean }[];
  /** Algae patches' spots, kept clear so nothing covers them. */
  algae: readonly THREE.Vector3[];
  /** The drawn ground mesh, darkened under the leaf mat. */
  ground?: THREE.Mesh;
}

export class LagoonFloor {
  /** The stones big enough to stand on, solid like the other rocks. */
  readonly obstacles: Obstacle[] = [];
  private tiles: { mesh: THREE.Mesh; reach: number; tile: number }[] = [];

  static async load(url: string, scene: THREE.Scene, world: RAPIER.World, options: LagoonFloorOptions) {
    const gltf = await loadGltf(url);
    const kit = new Map<string, THREE.BufferGeometry>();
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.computeBoundingBox();
      kit.set(mesh.name, mesh.geometry);
    });
    return new LagoonFloor(kit, scene, world, options);
  }

  private constructor(kit: Map<string, THREE.BufferGeometry>, scene: THREE.Scene, world: RAPIER.World, { placed, trees, algae, ground }: LagoonFloorOptions) {
    const need = (name: string) => {
      const g = kit.get(name);
      if (!g) throw new Error(`lagoon-floor.glb has no ${name}`);
      return g;
    };
    const named = (prefix: string) => [...kit.keys()].filter((n) => n.startsWith(prefix)).sort();
    const rand = rng(SEED);
    const range = (a: number, b: number) => a + (b - a) * rand();
    const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)];
    const half = TERRAIN_SIZE / 2 - 0.15;
    const Y = new THREE.Vector3(0, 1, 0);
    /** The ground as built (its triangles, not the curve they sample). */
    const built = (x: number, z: number) => groundHeight(x, z) ?? terrainHeight(x, z);
    if (ground) readSand(ground);

    // Where the trees are, bucketed for quick lookups.
    const CELL = 1;
    const buckets = new Map<string, { x: number; z: number; reach: number; w: number }[]>();
    const addTree = (x: number, z: number, reach: number, w: number) => {
      for (let gx = Math.floor((x - 1) / CELL); gx <= Math.floor((x + 1) / CELL); gx++)
        for (let gz = Math.floor((z - 1) / CELL); gz <= Math.floor((z + 1) / CELL); gz++) {
          const key = `${gx},${gz}`;
          buckets.set(key, [...(buckets.get(key) ?? []), { x, z, reach, w }]);
        }
    };
    for (const t of trees) addTree(t.x, t.z, Math.max(t.reach, 0.2), t.sapling ? 0.35 : 1);
    for (const o of placed) if (o.name.startsWith('black-mangrove')) addTree(o.position.x, o.position.z, 0.35, 0.8);
    /**
     * How deep under the mangroves (x, z) is (0 to 1): thick at their feet and under their roots,
     * thinning out a crown's width beyond, patchy; and under the forest along the north and south edges.
     */
    const canopy = (x: number, z: number) => {
      let c = smoothstep(4.9, 5.5, Math.abs(z));
      for (const t of buckets.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
        const d = Math.hypot(x - t.x, z - t.z);
        c = Math.max(c, t.w * smoothstep(t.reach + 0.45, t.reach * 0.4, d));
      }
      return c * (0.75 + 0.35 * smoothstep(-0.4, 0.5, valueNoise(x / 0.5 + 11, z / 0.5 - 4, 151)));
    };
    /** Under water here (m), or negative above it, by the ground as built. */
    const depth = (x: number, z: number) => WATER_Y - built(x, z);
    const lava = (x: number, z: number) => lagoonLava(x, z);
    /** Where the log has to float free: its pool, the creek and the channel (and the field's lip, where a stone would give a swimmer a step up). */
    const logWay = (x: number, z: number, r: number) =>
      Math.hypot(x - LOG_POOL.x, z - LOG_POOL.z) < LOG_POOL.r + 0.1 + r ||
      (x > LOG_POOL.x && Math.abs(z - CREEK.z) < CREEK.half + 0.15 + r) ||
      (acrossChannel(x, z) > -1.45 && acrossChannel(x, z) < 1.6);
    const spots = HERON_HAUNTS.flat();
    /** Room for something solid of radius r at (x, z). */
    const room = (x: number, z: number, r: number) =>
      Math.abs(x) < EDGE - r &&
      Math.abs(z) < EDGE - r &&
      !logWay(x, z, r) &&
      Math.hypot(x - START.x, z - START.z) > r + 0.4 &&
      Math.hypot(x - FINISH.x, z - FINISH.z) > r + 0.2 &&
      Math.hypot(x - JAM.x, z - JAM.z) > r + 0.6 &&
      SAFE_POINTS.every((p) => Math.hypot(x - p.x, z - p.z) > r + p.r + 0.1) &&
      spots.every((s) => Math.hypot(x - s.x, z - s.z) > r + 0.25) &&
      algae.every((a) => Math.hypot(x - a.x, z - a.z) > r + 0.03) &&
      ![...placed, ...this.obstacles].some((o) => covers(o, x, z, r + 0.02));
    const solidNow = () => [...placed, ...this.obstacles];
    let solids: Obstacle[] = [];
    /** Not inside a trunk, rock, log or stone, nor on an algae patch. */
    const bare = (x: number, z: number, r = 0) => !solids.some((o) => covers(o, x, z, r)) && algae.every((a) => Math.hypot(x - a.x, z - a.z) > 0.025);

    const hidden = new THREE.MeshBasicMaterial();
    hidden.visible = false;
    // A stone: sunk by a share of its height below the highest ground round it, solid if it's big
    // enough to climb and stands out of the water, otherwise only drawn (merged with the rest).
    const pieces = new Map<string, THREE.BufferGeometry[]>();
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const tint = new THREE.Color();
    const keep = (g: THREE.BufferGeometry, x: number, z: number, near: boolean) => {
      const tile = near ? NEAR_TILE : TILE;
      const key = `${near ? 'n' : 'f'}${Math.floor(x / tile)},${Math.floor(z / tile)}`;
      const list = pieces.get(key) ?? [];
      list.push(g);
      pieces.set(key, list);
    };
    const shade = (g: THREE.BufferGeometry, k: number, dim = 1) => {
      // Lighter or darker, a little warmer or greyer: never off toward pink or blue.
      const warm = range(-k, k) * 0.25;
      tint.setRGB(1 + warm, 1, 1 - warm);
      const d = (1 + range(-k, k) * 0.6) * dim;
      const col = g.getAttribute('color') as THREE.BufferAttribute;
      for (let i = 0; i < col.count; i++) col.setXYZ(i, col.getX(i) * tint.r * d, col.getY(i) * tint.g * d, col.getZ(i) * tint.b * d);
    };
    const stone = (name: string, x: number, z: number, r: number, sinkShare: number) => {
      if (Math.abs(x) > half || Math.abs(z) > half || !bare(x, z, r * 0.5)) return false;
      const solid = r >= 0.03 && depth(x, z) < 0.01;
      if (solid && !room(x, z, r)) return false;
      const geometry = need(name);
      const box = geometry.boundingBox!;
      const s = r / Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z);
      const rot = new THREE.Quaternion().setFromAxisAngle(Y, range(0, 2 * Math.PI));
      let high = built(x, z);
      for (let k = 0; k < 6; k++) high = Math.max(high, built(x + Math.cos(k) * r * 0.5, z + Math.sin(k) * r * 0.5));
      const y = high - box.min.y * s - sinkShare * (box.max.y - box.min.y) * s;
      if (!solid) {
        m.compose(new THREE.Vector3(x, y, z), rot, new THREE.Vector3(s, s, s));
        const g = geometry.clone().applyMatrix4(m);
        shade(g, 0.12, depth(x, z) > 0 ? 0.85 : 1);
        keep(g, x, z, r < 0.014);
        return true;
      }
      // Drawn with the rest (one mesh per tile, not one per stone); the obstacle carries an empty mesh.
      m.compose(new THREE.Vector3(x, y, z), rot, new THREE.Vector3(s, s, s));
      const drawn = geometry.clone().applyMatrix4(m);
      shade(drawn, 0.12);
      keep(drawn, x, z, false);
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), hidden);
      mesh.position.set(x, y, z);
      const scaled = geometry.clone().scale(s, s, s);
      const collider = world.createCollider(hull(scaled).setTranslation(x, y, z).setRotation(rot).setFriction(0.9));
      scaled.dispose();
      const from = y + box.max.y * s + 0.05;
      const hit = collider.castRay(new RAPIER.Ray({ x, y: from, z }, { x: 0, y: -1, z: 0 }), 1, true);
      const top = hit === null || hit < 0 ? y + box.max.y * s : from - hit;
      const o: Obstacle = { name: `cobble-${this.obstacles.length}`, kind: 'rock', position: mesh.position, height: top - terrainHeight(x, z), radius: r, mesh, collider };
      mesh.name = o.name;
      this.obstacles.push(o);
      solids.push(o);
      return true;
    };
    solids = solidNow();

    // Drawn pieces, laid on the slope of the ground as built.
    const put = (name: string, x: number, z: number, scale: number, opts: { tilt?: number; sink?: number; shade?: number; lift?: number; near?: boolean; dim?: number; upright?: boolean; below?: number } = {}) => {
      if (Math.abs(x) > half || Math.abs(z) > half) return;
      const src = need(name);
      const e = 0.02;
      const dx = (built(x + e, z) - built(x - e, z)) / (2 * e);
      const dz = (built(x, z + e) - built(x, z - e)) / (2 * e);
      const up = opts.upright ? Y : new THREE.Vector3(-dx, 1, -dz).normalize();
      q.setFromUnitVectors(Y, up).multiply(new THREE.Quaternion().setFromAxisAngle(Y, range(0, 2 * Math.PI)));
      if (opts.tilt) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), range(-opts.tilt, opts.tilt)));
      const box = src.boundingBox!;
      // Squashed to keep its top under `below` (the water line), if it would stand out of it.
      const ground = built(x, z);
      const tall = (box.max.y - box.min.y) * scale * (1 - (opts.sink ?? 0));
      const squash = opts.below === undefined ? 1 : Math.max(0.2, Math.min(1, (opts.below - ground) / tall));
      const y = ground + (opts.lift ?? 0) - (opts.sink ?? 0) * (box.max.y - box.min.y) * scale * squash;
      m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(scale, scale * squash, scale));
      const g = src.clone().applyMatrix4(m);
      shade(g, opts.shade ?? 0.18, opts.dim ?? 1);
      keep(g, x, z, opts.near ?? false);
    };

    const leaves = named('mleaf_');
    const dried = leaves.slice(0, 3);
    const fresh = leaves.slice(3);
    const chips = named('mchip_');
    const twigs = named('mtwig_');
    const cobbles = ['cobble_0', 'cobble_1'];
    const filmed = ['cobble_2', 'cobble_3'];
    const clinker = named('clinker_');
    const shells = ['valve_0', 'valve_1', 'shellbit_0', 'shellbit_0'];
    const mats = named('mat_');
    const seedlings = named('seedling_');
    /** A leaf for the mat: mostly dried grey and brown, the fresh-fallen yellow and orange now and then, rarely green. */
    const leafName = () => {
      const t = rand();
      return t < 0.72 ? pick(dried) : t < 0.95 ? pick(fresh.slice(0, 2)) : fresh[2];
    };
    /** Dims what lies under water: wet and filmed, going dark. */
    const underDim = (d: number) => (d > 0 ? 0.62 - 0.25 * smoothstep(0.02, 0.12, d) : 1);
    const somewhere = () => [range(-half, half), range(-half, half)] as const;

    // Lava: a cobble beach along the colony's coast at the waterline, and round the knobs; rubble in
    // the hollows inland and over the field; grit between. A few big ones solid.
    const lavaStones = (x: number, z: number) => {
      const lv = lava(x, z);
      const d = depth(x, z);
      return { lv, d, shore: smoothstep(0.05, 0.0, Math.abs(d + 0.005)) };
    };
    // Rubble lies in fields: patches where the crust has broken up, between stretches of bare ropy
    // pahoehoe; along the waterline a cobble beach, and a scatter rolled out onto the bed.
    const rubbleAt = (x: number, z: number) => smoothstep(0.0, 0.45, valueNoise(x / 0.45 + 5, z / 0.45 - 9, 152));
    for (let i = 0; i < 90000; i++) {
      const [x, z] = somewhere();
      const { lv, d, shore } = lavaStones(x, z);
      // Rolled out onto the bed a little way from the lava, thinning out over the sand.
      const coast = Math.max(lv, smoothstep(0.4, 0.0, x - westCoastX(z)) * (d < 0.12 ? 1 : 0));
      let knob = 0;
      for (const k of ISLETS) knob = Math.max(knob, smoothstep(k.r + 0.2, k.r, Math.hypot(x - k.x, z - k.z)));
      const near = Math.max(coast, knob);
      if (near < 0.05) continue;
      const field = rubbleAt(x, z);
      const chance = near * (0.02 + 0.3 * shore + 0.3 * field * field) * (d > 0.0 ? 0.5 : 1);
      if (rand() > chance || logWay(x, z, 0.02)) continue;
      const big = rand() ** 2.2;
      const r = 0.008 + 0.045 * big * (d > 0 ? 0.6 : 1);
      if (d > 0.004) stone(rand() < 0.65 ? pick(filmed) : pick(cobbles), x, z, r, 0.4);
      else if (lv > 0.5 && d < -0.03 && rand() < 0.5) stone(pick(clinker), x, z, r * 1.1, 0.4);
      else stone(pick(cobbles), x, z, r, 0.35);
    }
    // Grit: fine basalt pebbles in the lava's hollows and along its edges, close up only.
    for (let i = 0; i < 90000; i++) {
      const [x, z] = somewhere();
      const lv = lava(x, z);
      if (lv < 0.3 || rand() > 0.6 * Math.max(rubbleAt(x, z), smoothstep(-0.1, 0.6, valueNoise(x / 0.18 - 3, z / 0.18 + 8, 153)))) continue;
      if (!bare(x, z, 0.004)) continue;
      put(rand() < 0.5 ? 'grit_0' : 'grit_1', x, z, range(0.006, 0.016), { sink: 0.12, shade: 0.15, near: true, dim: underDim(depth(x, z)) });
    }

    // The leaf mat under the mangroves: whole leaves in drifts of several, chips filling in close up.
    for (let i = 0; i < 50000; i++) {
      const [x, z] = somewhere();
      const d = depth(x, z);
      if (d > 0.06 || lava(x, z) > 0.1 || logWay(x, z, 0) && d > 0) continue;
      const c = canopy(x, z) * (d > 0 ? 0.35 : 1);
      if (c < 0.05 || rand() > c * c) continue;
      if (!bare(x, z, 0.008)) continue;
      const n = 1 + Math.floor(rand() ** 2 * 4 * c);
      for (let j = 0; j < n; j++) {
        const a = range(0, 2 * Math.PI);
        const r = j === 0 ? 0 : range(0.015, 0.07);
        const lx = x + Math.cos(a) * r;
        const lz = z + Math.sin(a) * r;
        if (!bare(lx, lz, 0.005)) continue;
        const ld = depth(lx, lz);
        put(leafName(), lx, lz, range(0.75, 1.15), { tilt: 0.06, shade: 0.25, lift: 0.0008 * j, dim: underDim(ld) });
      }
    }
    for (let i = 0; i < 160000; i++) {
      const [x, z] = somewhere();
      const d = depth(x, z);
      if (d > 0.002 || lava(x, z) > 0.1) continue;
      const c = canopy(x, z);
      if (c < 0.15 || rand() > c) continue;
      if (!bare(x, z, 0.006)) continue;
      if (rand() < 0.94) put(pick(chips), x, z, range(0.75, 1.25), { tilt: 0.05, shade: 0.3, lift: rand() * 0.0025, near: true });
      else put('mtwig_2', x, z, range(0.6, 1.2), { shade: 0.15, near: true });
    }
    // The wrack line: where the hummocks and banks meet the water, leaves and twigs drifted up in a
    // ragged band, with shell bits.
    for (let i = 0; i < 60000; i++) {
      const [x, z] = somewhere();
      const d = depth(x, z);
      if (d < -0.006 || d > 0.003 || lava(x, z) > 0.1 || logWay(x, z, 0)) continue;
      const band = smoothstep(0.1, 0.6, valueNoise(x / 0.4 + 2, z / 0.4 + 7, 154)) * Math.max(0.25, canopy(x, z));
      if (rand() > band * 0.7 || !bare(x, z, 0.006)) continue;
      const k = rand();
      if (k < 0.6) put(leafName(), x, z, range(0.7, 1.1), { tilt: 0.25, shade: 0.25, lift: rand() * 0.002, dim: d > 0 ? 0.8 : 1 });
      else if (k < 0.85) put(pick(twigs), x, z, range(0.5, 1.1), { shade: 0.15 });
      else put(pick(shells), x, z, range(0.8, 1.3), { shade: 0.1, near: true });
    }
    // Twigs under the trees.
    for (let i = 0; i < 16000; i++) {
      const [x, z] = somewhere();
      if (depth(x, z) > 0.01 || lava(x, z) > 0.1) continue;
      const c = canopy(x, z);
      if (rand() > c * 0.6 || !bare(x, z, 0.01)) continue;
      put(pick(twigs.slice(0, 2)), x, z, range(0.6, 1.3), { shade: 0.15 });
    }
    // Seedlings: in the gaps at the edge of the stands, where light gets in, on mud just out of or
    // just in the water.
    for (let i = 0, n = 0; i < 20000 && n < 140; i++) {
      const [x, z] = somewhere();
      const d = depth(x, z);
      if (d > 0.02 || d < -0.015 || lava(x, z) > 0.05 || logWay(x, z, 0.03)) continue;
      const c = canopy(x, z);
      if (c < 0.2 || c > 0.85 || rand() > 0.5 || !bare(x, z, 0.03)) continue;
      if (spots.some((s) => Math.hypot(x - s.x, z - s.z) < 0.15) || SAFE_POINTS.some((p) => Math.hypot(x - p.x, z - p.z) < p.r + 0.2)) continue;
      put(pick(seedlings), x, z, range(0.7, 1.25), { upright: true, shade: 0.15, sink: 0.04 });
      n++;
    }
    // Fiddler crab burrows: in colonies on the open mud and the sand bar just out of the water.
    const colonyAt = (x: number, z: number) => smoothstep(0.05, 0.45, valueNoise(x / 0.6 - 7, z / 0.6 + 3, 155));
    for (let i = 0; i < 40000; i++) {
      const [x, z] = somewhere();
      const d = depth(x, z);
      if (d > -0.002 || d < -0.03 || lava(x, z) > 0.02 || logWay(x, z, 0)) continue;
      const c = canopy(x, z);
      if (rand() > colonyAt(x, z) * (1 - 0.7 * c) * 0.35 || !bare(x, z, 0.02)) continue;
      // The bar's pale sand or the mud, as the ground is painted.
      const sandy = sandAt(x, z);
      put(sandy ? 'burrow_1' : 'burrow_0', x, z, range(0.8, 1.2), { shade: 0.08, near: true });
    }
    // Shells: horn snails on the mud and in the shallows, shell hash on the bar.
    for (let i = 0; i < 30000; i++) {
      const [x, z] = somewhere();
      const d = depth(x, z);
      if (d > 0.08 || lava(x, z) > 0.1) continue;
      const sandy = sandAt(x, z);
      const chance = (sandy ? 0.35 : 0.05) + 0.1 * smoothstep(0.0, -0.01, d);
      if (rand() > chance || !bare(x, z, 0.006)) continue;
      const dim = underDim(d);
      if (!sandy && rand() < 0.7) put('snail_0', x, z, range(0.6, 1.1), { shade: 0.15, near: true, dim, lift: 0.0005 });
      else put(pick(shells), x, z, range(0.7, 1.4), { tilt: 0.4, shade: 0.12, near: true, dim });
    }
    // The bar's coarse shell sand: pale grains of shell and coral, close up only.
    for (let i = 0; i < 60000; i++) {
      const [x, z] = somewhere();
      const d = depth(x, z);
      if (d > 0.03 || !sandAt(x, z) || !bare(x, z, 0.004)) continue;
      put(rand() < 0.6 ? 'grain_0' : 'grain_1', x, z, range(0.003, 0.007), { sink: 0.1, shade: 0.12, near: true, dim: underDim(d) });
    }
    // The shallows' bed: olive algal mats in patches, thickest on the flats in the sun and away from
    // where the herons tread; sunk leaves near the trees.
    for (let i = 0; i < 6000; i++) {
      const [x, z] = somewhere();
      const d = depth(x, z);
      if (d < 0.006 || d > 0.2 || lava(x, z) > 0.2 || acrossChannel(x, z) > -1.05) continue;
      const patch = smoothstep(0.3, 0.65, valueNoise(x / 0.45 + 13, z / 0.45 - 21, 156));
      if (rand() > patch || !bare(x, z, 0.02)) continue;
      // A clump: a few mats heaped together, ragged, the biggest in the middle, tufts round it.
      const n = 2 + Math.floor(rand() * 5);
      const big = 0.03 + 0.05 * rand() ** 1.5;
      for (let j = 0; j < n; j++) {
        const a = range(0, 2 * Math.PI);
        const r = j === 0 ? 0 : range(0.3, 1.0) * big;
        const sx = x + Math.cos(a) * r;
        const sz = z + Math.sin(a) * r;
        if (depth(sx, sz) < 0.006 || !bare(sx, sz, 0.01)) continue;
        put(pick(mats), sx, sz, big * (j === 0 ? 1 : range(0.35, 0.7)), { sink: 0.25, shade: 0.2, dim: 1 - 0.3 * smoothstep(0.05, 0.18, d), below: WATER_Y - 0.004 });
      }
      for (let j = 0; j < 3; j++) {
        const a = range(0, 2 * Math.PI);
        const r = big * range(1.1, 1.8);
        put(pick(mats), x + Math.cos(a) * r, z + Math.sin(a) * r, range(0.008, 0.018), { sink: 0.2, shade: 0.2, near: true, below: WATER_Y - 0.004 });
      }
    }
    for (let i = 0; i < 20000; i++) {
      const [x, z] = somewhere();
      const d = depth(x, z);
      if (d < 0.003 || d > 0.15 || lava(x, z) > 0.1) continue;
      const c = canopy(x, z);
      if (rand() > c * 0.6 || !bare(x, z, 0.006)) continue;
      put(pick(rand() < 0.8 ? dried : fresh), x, z, range(0.7, 1.1), { tilt: 0.1, shade: 0.25, dim: underDim(d) * 0.8 });
    }

    for (const [key, list] of pieces) {
      const merged = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, floorMaterial);
      mesh.name = `lagoon-floor-${key}`;
      mesh.receiveShadow = true;
      scene.add(mesh);
      const near = key.startsWith('n');
      this.tiles.push({ mesh, reach: near ? NEAR_REACH : DRAW_REACH, tile: near ? NEAR_TILE : TILE });
    }

    if (ground) dampUnderLeaves(ground, canopy, lava);
  }

  /** Show only the pieces near the camera: further out a leaf or a pellet is a speck. */
  update(camera: THREE.Vector3) {
    for (const { mesh, reach, tile } of this.tiles) {
      const c = mesh.geometry.boundingSphere!.center;
      mesh.visible = Math.hypot(c.x - camera.x, c.z - camera.z) < reach + tile * 0.71;
    }
  }
}

/** Whether (x, z) is on the pale sand (the bar), judged as the ground's colour is (`lagoonColour`). */
function sandAt(x: number, z: number): boolean {
  return sandColour.has(`${Math.round(x / 0.06)},${Math.round(z / 0.06)}`);
}
const sandColour = new Set<string>();
/** Mark where the ground's paint is pale sand, from the built ground's own vertex colours. */
function readSand(ground: THREE.Mesh) {
  const pos = ground.geometry.getAttribute('position') as THREE.BufferAttribute;
  const col = ground.geometry.getAttribute('color') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const r = col.getX(i);
    const b = col.getZ(i);
    if (r > 0.45 && r - b > 0.1) sandColour.add(`${Math.round(pos.getX(i) / 0.06)},${Math.round(pos.getZ(i) / 0.06)}`);
  }
}

/** Leaves and pieces: double-sided so a curled leaf's underside shows, inked lightly so they don't turn to scribble. */
const floorMaterial = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), side: THREE.DoubleSide });
lineWeight(floorMaterial, 0.25);

const DAMP = new THREE.Color(0x2f261c);

/** Darken the mud under the leaf mat, where the canopy keeps it damp, fading out raggedly at the mat's edge. */
function dampUnderLeaves(ground: THREE.Mesh, canopy: (x: number, z: number) => number, lava: (x: number, z: number) => number) {
  const pos = ground.geometry.getAttribute('position') as THREE.BufferAttribute;
  const col = ground.geometry.getAttribute('color') as THREE.BufferAttribute;
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = pos.getY(i);
    if (y < WATER_Y - 0.004 || lava(x, z) > 0.3) continue;
    const k = smoothstep(0.15, 0.7, canopy(x, z)) * 0.5;
    if (k <= 0) continue;
    c.fromBufferAttribute(col, i).lerp(DAMP, k);
    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
}
