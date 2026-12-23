import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadGltf } from '../render/gltf';
import { toonGradient } from '../render/toon';
import { lineWeight } from '../render/cel';
import { rng, smoothstep, valueNoise } from './noise';
import { forestCover, lavaCover, sandCover, SPAWN } from './layout';
import { WATER_Y } from './shore';
import { forestLight } from './plants';
import { groundHeight, TERRAIN_SIZE, terrainHeight } from './terrain';
import { covers, hull, type Obstacle } from './obstacles';

/**
 * The island's forest floor (models in assets-src/litter.py): what makes the ground under the trees
 * read as a real Scalesia and palo santo wood rather than a lawn with trees stood on it.
 *
 * - Lava stones of every size, from fist-sized mossy ones half sunk in the soil, which the lizard
 *   climbs over, down to gravel; often in little groups, as they weather out of the ground.
 * - Fallen branches, grey with lichen, lying where they dropped, solid like the logs.
 * - Drawn only: dead leaves (big Scalesia leaves, small palo santo leaflets), twigs, curls of bark,
 *   moss cushions at the feet of trees, stones and logs, and now and then a few mushrooms. Thickest
 *   under the trees, thinning out at the forest's edge, patchy, every piece its own size, turn and
 *   shade. Merged per ground tile into one mesh, and only drawn near the camera, where it can be seen.
 * - The ground itself, recoloured round each trunk, rock and log: moss at their feet, and the damp
 *   dark soil the canopy drips onto.
 *
 * Everything here draws from its own random numbers and is laid down after every other prop and
 * plant, so nothing else moves; plants that would stand inside a new stone or branch are taken out.
 */
const SEED = 97;
/** Litter is merged per square tile this wide (m), and only drawn within DRAW_REACH of the camera. */
const TILE = 1;
const DRAW_REACH = 3.2;
/** The fine litter (the thick of the leaves, leaf bits, grit) is only drawn this near (m). */
const NEAR_REACH = 1.8;
/** The green ground (sward, creepers, weeds, seedlings) is drawn this near (m). */
const GREEN_REACH = 1.7;
/** ...merged in finer tiles, so the drawing stops close to that reach. */
const GREEN_TILE = 0.5;
/** The coast's pieces (lava crust, ropes, clinker; shells, coral, wrack) likewise, this near (m). */
const COAST_REACH = 1.8;

export interface ForestFloorOptions {
  /** Everything already standing: the new stones and branches keep clear of it. */
  placed: readonly Obstacle[];
  /** Ground the island's puzzle needs kept clear (the crack, the trail, the dead tree's fall line, the fig tree). */
  keepClear: (x: number, z: number, r: number) => boolean;
  /** The drawn ground mesh, to colour moss and damp soil into round trunks, rocks and logs. */
  ground?: THREE.Mesh;
}

export class ForestFloor {
  /** The stones and branches, solid like the other props. */
  readonly obstacles: Obstacle[] = [];
  private tiles: { mesh: THREE.Mesh; reach: number }[] = [];

  static async load(url: string, scene: THREE.Scene, world: RAPIER.World, options: ForestFloorOptions) {
    const gltf = await loadGltf(url);
    const kit = new Map<string, { geometry: THREE.BufferGeometry; extras: Record<string, number> }>();
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.computeBoundingBox();
      kit.set(mesh.name, { geometry: mesh.geometry, extras: (mesh.userData ?? {}) as Record<string, number> });
    });
    return new ForestFloor(kit, scene, world, options);
  }

  private constructor(
    kit: Map<string, { geometry: THREE.BufferGeometry; extras: Record<string, number> }>,
    scene: THREE.Scene,
    world: RAPIER.World,
    { placed, keepClear, ground }: ForestFloorOptions,
  ) {
    const need = (name: string) => {
      const k = kit.get(name);
      if (!k) throw new Error(`litter.glb has no ${name}`);
      return k;
    };
    const named = (prefix: string) => [...kit.keys()].filter((n) => n.startsWith(prefix)).sort();
    const rand = rng(SEED);
    const range = (a: number, b: number) => a + (b - a) * rand();
    const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)];
    const edge = TERRAIN_SIZE / 2 - 0.2;
    const material = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() });
    const all = () => [...placed, ...this.obstacles];
    /** Room for a footprint of radius r at (x, z): inside the walls, clear of everything and of the puzzle's ground. */
    const room = (x: number, z: number, r: number, gap = 0.02) =>
      Math.abs(x) < edge - r &&
      Math.abs(z) < edge - r &&
      Math.hypot(x - SPAWN.x, z - SPAWN.z) > r + 0.3 &&
      !keepClear(x, z, r + 0.03) &&
      !all().some((o) => covers(o, x, z, r + gap));
    /** Where the forest floor is: under the trees, off the bare lava. */
    const woods = (x: number, z: number) => forestCover(x, z) * (1 - smoothstep(0.2, 0.6, lavaCover(x, z)));
    /** A random spot on the forest floor, more likely the deeper in the wood. */
    const somewhere = (min: number) => {
      for (let i = 0; i < 200; i++) {
        const x = range(-edge, edge);
        const z = range(-edge, edge);
        const w = woods(x, z);
        if (w > min && rand() < w) return [x, z] as const;
      }
      return null;
    };
    const trees = placed.filter((o) => o.kind === 'tree');
    /** How shaded and littered (x, z) is: near trunks most, and in the wood's patchy dense stands. */
    const canopy = (x: number, z: number) => {
      let near = 0;
      for (const t of trees) {
        const d = Math.hypot(t.position.x - x, t.position.z - z) - t.radius;
        if (d < 0.6) near = Math.max(near, 1 - d / 0.6);
      }
      return Math.min(1, woods(x, z) * (0.45 + 0.35 * near + 0.35 * smoothstep(-0.2, 0.5, valueNoise(x / 0.9 + 3, z / 0.9 - 8, 71))));
    };

    const Y = new THREE.Vector3(0, 1, 0);
    /** The ground as built (its triangles, not the curve they sample). */
    const built = (x: number, z: number) => groundHeight(x, z) ?? terrainHeight(x, z);
    const add = (o: Obstacle) => {
      o.mesh.name = o.name;
      o.mesh.castShadow = o.mesh.receiveShadow = true;
      scene.add(o.mesh);
      this.obstacles.push(o);
    };

    // Stones: mostly small, now and then one the size of the lizard's body, in little groups of
    // one to four as they weather out of the soil, each sunk deep so it sits in the ground.
    const stones = named('stone_');
    const stone = (x: number, z: number, r: number) => {
      if (!room(x, z, r)) return false;
      const { geometry } = need(pick(stones));
      const box = geometry.boundingBox!;
      const s = r / Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z);
      const rot = new THREE.Quaternion().setFromAxisAngle(Y, range(0, 2 * Math.PI));
      // Sunk by a share of its height below the highest of the lumpy ground round it (as built), so
      // a small stone on a hummock isn't swallowed by it.
      const sink = range(0.3, 0.55);
      let high = built(x, z);
      for (let k = 0; k < 6; k++) high = Math.max(high, built(x + Math.cos(k) * r * 0.5, z + Math.sin(k) * r * 0.5));
      const y = high - box.min.y * s - sink * (box.max.y - box.min.y) * s;
      const mesh = new THREE.Mesh(geometry, material.clone());
      mesh.position.set(x, y, z);
      mesh.quaternion.copy(rot);
      mesh.scale.setScalar(s);
      const scaled = geometry.clone().scale(s, s, s);
      const collider = world.createCollider(hull(scaled).setTranslation(x, y, z).setRotation(rot).setFriction(0.9));
      scaled.dispose();
      // Its height is where its hull's top actually is over its centre: a fractured stone's highest
      // point is often off to one side.
      const from = y + box.max.y * s + 0.05;
      const hit = collider.castRay(new RAPIER.Ray({ x, y: from, z }, { x: 0, y: -1, z: 0 }), 1, true);
      const top = hit === null || hit < 0 ? y + box.max.y * s : from - hit;
      add({ name: `stone-${this.obstacles.length}`, kind: 'rock', position: mesh.position, height: top - terrainHeight(x, z), radius: r, mesh, collider });
      return true;
    };
    for (let i = 0, groups = 0; i < 400 && groups < 26; i++) {
      const at = somewhere(0.5);
      if (!at) continue;
      groups++;
      const n = 1 + Math.floor(rand() ** 1.5 * 4);
      for (let j = 0; j < n; j++) {
        const a = range(0, 2 * Math.PI);
        const d = j === 0 ? 0 : range(0.04, 0.14);
        stone(at[0] + Math.cos(a) * d, at[1] + Math.sin(a) * d, j === 0 ? 0.02 + 0.045 * rand() ** 2 : 0.012 + 0.02 * rand() ** 2);
      }
    }

    // Fallen branches, lying along the ground, solid along their length like the logs.
    const branches = named('branch_');
    for (let i = 0, placedCount = 0; i < 600 && placedCount < 14; i++) {
      const at = somewhere(0.55);
      if (!at) continue;
      const variant = pick(branches);
      const { geometry, extras } = need(variant);
      const s = range(0.8, 1.2);
      const r = extras.radius * s;
      const half = (extras.length * s) / 2;
      const yaw = range(0, Math.PI);
      const axis = new THREE.Vector3(half, 0, 0).applyAxisAngle(Y, yaw);
      const [x, z] = at;
      const along = [-1, -0.5, 0, 0.5, 1].map((t) => [x + axis.x * t, z + axis.z * t] as const);
      if (!along.every(([ex, ez]) => room(ex, ez, r, 0.04) && woods(ex, ez) > 0.35)) continue;
      // Lying on the ground as built: pitched to the slope between its ends, resting on the highest
      // hump between them, and sunk by a fifth of its radius.
      const ya = built(x - axis.x, z - axis.z);
      const yb = built(x + axis.x, z + axis.z);
      const sag = Math.max(0, ...[-0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75].map((t) => built(x + axis.x * t, z + axis.z * t) - (ya + yb) / 2 - ((yb - ya) / 2) * t));
      const pitch = Math.atan2(yb - ya, 2 * half);
      const rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, pitch, 'YXZ'));
      const mesh = new THREE.Mesh(geometry, material.clone());
      mesh.position.set(x, (ya + yb) / 2 + sag - 0.2 * r, z);
      mesh.quaternion.copy(rot);
      mesh.scale.setScalar(s);
      const collider = world.createCollider(
        RAPIER.ColliderDesc.capsule(half - r, r)
          .setTranslation(mesh.position.x, mesh.position.y + r, mesh.position.z)
          .setRotation(new THREE.Quaternion().multiplyQuaternions(rot, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2)))
          .setFriction(0.9),
      );
      const from = mesh.position.y + 3 * r;
      const hit = collider.castRay(new RAPIER.Ray({ x, y: from, z }, { x: 0, y: -1, z: 0 }), 1, true);
      const top = hit === null || hit < 0 ? mesh.position.y + 1.8 * r : from - hit;
      add({ name: `branch-${this.obstacles.length}`, kind: 'log', position: mesh.position, height: top - terrainHeight(x, z), radius: r, axis, mesh, collider });
      placedCount++;
    }

    // The litter, drawn only, merged per tile: leaves everywhere under the trees, twigs, bark, gravel,
    // moss at the feet of things, a few mushrooms by the logs.
    const pieces = new Map<string, THREE.BufferGeometry[]>();
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const tint = new THREE.Color();
    const solidNow = all();
    const put = (name: string, x: number, z: number, scale: number, opts: { tilt?: boolean; sink?: number; shade?: number; lift?: number; near?: boolean; green?: boolean; coast?: boolean } = {}) => {
      if (Math.abs(x) > edge || Math.abs(z) > edge || (!opts.green && !opts.coast && keepClear(x, z, 0.01))) return;
      const src = need(name).geometry;
      const yaw = range(0, 2 * Math.PI);
      // Laid on the slope of the ground as built (its triangles, not the curve they sample, which
      // the lumps would bury it under).
      const e = 0.02;
      const dx = (built(x + e, z) - built(x - e, z)) / (2 * e);
      const dz = (built(x, z + e) - built(x, z - e)) / (2 * e);
      const up = new THREE.Vector3(-dx, 1, -dz).normalize();
      q.setFromUnitVectors(Y, up).multiply(new THREE.Quaternion().setFromAxisAngle(Y, yaw));
      if (opts.tilt) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), range(-0.1, 0.1)));
      const box = src.boundingBox!;
      const y = built(x, z) + (opts.lift ?? 0) - (opts.sink ?? 0) * (box.max.y - box.min.y) * scale;
      m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(scale, scale, scale));
      const g = src.clone().applyMatrix4(m);
      // Each piece its own shade, a little lighter or darker, warmer or greyer.
      const k = opts.shade ?? 0.18;
      tint.setRGB(1 + range(-k, k), 1 + range(-k, k) * 0.8, 1 + range(-k, k) * 0.6);
      const col = g.getAttribute('color') as THREE.BufferAttribute;
      const dim = 1 - range(0, k);
      for (let i = 0; i < col.count; i++) col.setXYZ(i, col.getX(i) * tint.r * dim, col.getY(i) * tint.g * dim, col.getZ(i) * tint.b * dim);
      const tile = opts.green || opts.coast ? GREEN_TILE : TILE;
      const key = `${opts.coast ? 'c' : opts.green ? 'g' : opts.near ? 'n' : 'f'}${Math.floor(x / tile)},${Math.floor(z / tile)}`;
      const list = pieces.get(key) ?? [];
      list.push(g);
      pieces.set(key, list);
    };
    /** Not inside a stone, branch, log or trunk. */
    const bare = (x: number, z: number, r = 0) => !solidNow.some((o) => covers(o, x, z, r));
    // Surface roots: three to five out from the foot of each forest tree, humping over the soil
    // and diving back in, solid like the fig tree's (a capsule along each stretch).
    const roots = named('root_');
    const rootAxis = new THREE.Vector3();
    for (const t of trees) {
      if (woods(t.position.x, t.position.z) < 0.45) continue;
      const n = 3 + Math.floor(rand() * 3);
      const turn = range(0, 2 * Math.PI);
      for (let j = 0; j < n; j++) {
        const { geometry, extras } = need(pick(roots));
        const yaw = turn + (j / n) * 2 * Math.PI + range(-0.4, 0.4);
        const s = (t.radius / 0.075) * range(0.8, 1.15);
        const dx = Math.cos(yaw);
        const dz = -Math.sin(yaw);
        const reach = geometry.boundingBox!.max.x * s;
        const along = [0.3, 0.6, 1].map((f) => [t.position.x + dx * (t.radius * 0.8 + reach * f), t.position.z + dz * (t.radius * 0.8 + reach * f)] as const);
        if (along.some(([ax, az]) => keepClear(ax, az, 0.02) || Math.abs(ax) > edge || Math.abs(az) > edge || all().some((o) => o !== t && covers(o, ax, az, 0.02)))) continue;
        const x = t.position.x + dx * t.radius * 0.8;
        const z = t.position.z + dz * t.radius * 0.8;
        const y = built(x, z);
        const rot = new THREE.Quaternion().setFromAxisAngle(Y, yaw);
        m.compose(new THREE.Vector3(x, y, z), rot, new THREE.Vector3(s, s, s));
        const g = geometry.clone().applyMatrix4(m);
        const key = `f${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;
        pieces.set(key, [...(pieces.get(key) ?? []), g]);
        const caps = (extras as unknown as { roots?: number[] }).roots ?? [];
        for (let k = 0; k + 7 <= caps.length; k += 7) {
          const a = new THREE.Vector3(caps[k], caps[k + 2], -caps[k + 1]).multiplyScalar(s).applyQuaternion(rot).add(new THREE.Vector3(x, y, z));
          const b = new THREE.Vector3(caps[k + 3], caps[k + 5], -caps[k + 4]).multiplyScalar(s).applyQuaternion(rot).add(new THREE.Vector3(x, y, z));
          const r = caps[k + 6] * s;
          rootAxis.subVectors(b, a);
          const len = rootAxis.length();
          const mid = a.clone().add(b).multiplyScalar(0.5);
          const q2 = new THREE.Quaternion().setFromUnitVectors(Y, rootAxis.normalize());
          world.createCollider(
            RAPIER.ColliderDesc.capsule(len / 2, r).setTranslation(mid.x, mid.y, mid.z).setRotation({ x: q2.x, y: q2.y, z: q2.z, w: q2.w }).setFriction(0.9),
          );
        }
      }
    }
    const leaves = named('leaf_');
    const leaflets = named('leaflet_');
    const twigs = named('twig_');
    const pebbles = named('pebble_');
    // Leaves: scattered by tries over the whole island, kept by how littered the spot is, mostly in
    // little drifts of several overlapping leaves stacked on each other, thinning out to nothing at
    // the forest's edge.
    for (let i = 0; i < 12000; i++) {
      const x = range(-edge, edge);
      const z = range(-edge, edge);
      const c = canopy(x, z);
      const keep = rand();
      if (c < 0.05 || keep > c * c * 0.9 || !bare(x, z, 0.01)) continue;
      const n = 1 + Math.floor(rand() ** 2 * 8 * c);
      for (let j = 0; j < n; j++) {
        const a = range(0, 2 * Math.PI);
        const d = j === 0 ? 0 : range(0.01, 0.06);
        const lx = x + Math.cos(a) * d;
        const lz = z + Math.sin(a) * d;
        if (!bare(lx, lz, 0.005)) continue;
        const lift = 0.0007 * j;
        if (rand() < 0.6) put(pick(leaves), lx, lz, range(0.5, 1.2), { tilt: true, shade: 0.3, lift });
        else put(pick(leaflets), lx, lz, range(0.7, 1.4), { tilt: true, shade: 0.3, lift });
      }
    }
    // Twigs and bark, fewer, longer pieces; some lie across each other.
    for (let i = 0; i < 5000; i++) {
      const x = range(-edge, edge);
      const z = range(-edge, edge);
      const c = canopy(x, z);
      if (rand() > c * 0.45 || !bare(x, z, 0.02)) continue;
      if (rand() < 0.82) put(pick(twigs), x, z, range(0.6, 1.4), { shade: 0.15 });
      else put('bark_0', x, z, range(0.6, 1.3), { tilt: true, shade: 0.12 });
    }
    // Gravel: scoria chips weathering out, in patches, more toward the drier palo santo edge.
    for (let i = 0; i < 6000; i++) {
      const x = range(-edge, edge);
      const z = range(-edge, edge);
      const w = woods(x, z);
      const patch = smoothstep(0.1, 0.6, valueNoise(x / 0.35 - 2, z / 0.35 + 6, 73));
      if (w < 0.25 || rand() > patch * (1.2 - w) * 0.7 || !bare(x, z, 0.012)) continue;
      put(pick(pebbles), x, z, range(0.004, 0.012) * (rand() < 0.1 ? 2 : 1), { sink: 0.45, shade: 0.12 });
    }
    // Moss cushions round the feet of trees, stones and logs, and mushrooms here and there beside them.
    for (const o of solidNow) {
      if (woods(o.position.x, o.position.z) < 0.4) continue;
      const n = o.kind === 'tree' ? 6 : o.kind === 'log' ? Math.round(3 + 6 * (o.axis?.length() ?? 0)) : rand() < 0.6 ? 2 : 0;
      for (let j = 0; j < n; j++) {
        const a = range(0, 2 * Math.PI);
        const t = o.axis ? range(-1, 1) : 0;
        const r = o.radius + range(0.0, 0.025);
        const x = o.position.x + (o.axis?.x ?? 0) * t + Math.cos(a) * r;
        const z = o.position.z + (o.axis?.z ?? 0) * t + Math.sin(a) * r;
        if (rand() < 0.75) put('moss_0', x, z, range(0.02, 0.045), { sink: 0.35, shade: 0.2 });
        else if (o.kind !== 'rock' && rand() < 0.5) put('fungus_0', x, z, range(0.7, 1.3), { shade: 0.1 });
      }
    }
    // The thick of it, only drawn close up: a carpet of leaves and leaf bits over the soil
    // everywhere under the trees, small twig ends and grit between, all lying in the lumps of the ground.
    /** Where wandering-jew carpets the ground: patches in the damp shade at the wood's edge and under its trees. */
    const carpetAt = (x: number, z: number) =>
      smoothstep(0.3, 0.6, valueNoise(x / 0.6 + 17, z / 0.6 + 29, 92)) * smoothstep(0.1, 0.5, woods(x, z) + 0.25 * (1 - forestLight(x, z)));
    const chips = named('chip_');
    for (let i = 0; i < 160000; i++) {
      const x = range(-edge, edge);
      const z = range(-edge, edge);
      const c = canopy(x, z);
      if (c < 0.1 || rand() > c || !bare(x, z, 0.006)) continue;
      // Under a thick carpet of creepers the leaf bits would never be seen.
      if (carpetAt(x, z) > 0.7) continue;
      const kind = rand();
      if (kind < 0.93) put(pick(chips), x, z, range(0.6, 1.5), { tilt: true, shade: 0.35, lift: rand() * 0.0025, near: true });
      else if (kind < 0.97) put('twig_3', x, z, range(0.4, 0.9), { shade: 0.2, near: true });
      else put(pick(pebbles), x, z, range(0.003, 0.007), { sink: 0.4, shade: 0.15, near: true });
    }

    // The green ground. Nowhere in the highlands is there lawn: in the open and at the wood's edge a
    // rough sward of clumped grasses at every height, dead straw matted in among them, bare soil
    // between where the ground's paint says so, flat weeds; in the wood's shade and its sunny gaps,
    // carpets of creeping wandering-jew and Scalesia seedlings coming up through the leaves.
    const swards = ['sward_0', 'sward_1', 'sward_2'];
    const creepers = named('creeper_');
    const rosettes = named('rosette_');
    const seedlings = named('seedling_');
    // Bare soil as the ground is painted (redder than green), looked up from its nearest vertex.
    const soilCells = new Map<string, number>();
    if (ground) {
      const pos = ground.geometry.getAttribute('position') as THREE.BufferAttribute;
      const col = ground.geometry.getAttribute('color') as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const key = `${Math.floor(pos.getX(i) / 0.04)},${Math.floor(pos.getZ(i) / 0.04)}`;
        soilCells.set(key, Math.max(soilCells.get(key) ?? 0, smoothstep(-0.02, 0.07, col.getX(i) - col.getY(i))));
      }
    }
    const paintedSoil = (x: number, z: number) => soilCells.get(`${Math.floor(x / 0.04)},${Math.floor(z / 0.04)}`) ?? smoothstep(0.3, 0.6, valueNoise(x / 0.5 + 31, z / 0.5 - 17));
    /** Ground green things can grow on: dry land, off the sand and the bare lava. */
    const land = (x: number, z: number) => (1 - smoothstep(0.1, 0.5, sandCover(x, z))) * (1 - smoothstep(0.1, 0.5, lavaCover(x, z))) * smoothstep(WATER_Y + 0.01, WATER_Y + 0.04, built(x, z));
    for (let i = 0; i < 100000; i++) {
      const x = range(-edge, edge);
      const z = range(-edge, edge);
      const g = land(x, z);
      const pick1 = rand();
      if (g < 0.05 || pick1 > g) continue;
      const forest = woods(x, z);
      const light = forestLight(x, z);
      // The open: sward, thick where the patch noise says it grows well, gone on the ground's bare
      // patches (where its paint is soil), thinning into the wood except in its gaps.
      const soil = paintedSoil(x, z);
      const vigour = smoothstep(-0.5, 0.6, valueNoise(x / 0.45 - 13, z / 0.45 + 4, 91));
      const open = (1 - smoothstep(0.25, 0.8, forest)) + smoothstep(0.55, 0.9, light) * 0.5 * forest;
      const carpet = carpetAt(x, z);
      // The puzzle's ground (the trail, the fig tree's room) is trodden: short turf and the flat weeds
      // that like trampled ground (plantains), nothing that would hide the way.
      const worn = keepClear(x, z, 0.02);
      const roll = rand();
      const creep = worn ? 0 : carpet * 0.5;
      const grass = Math.min(1 - creep, (worn ? 0.6 : 0.8) * Math.min(1, open) * (1 - 0.85 * soil) * (0.65 + 0.35 * vigour));
      if (roll < creep) {
        if (!bare(x, z, 0.02)) continue;
        put(pick(creepers), x, z, range(0.9, 1.4), { shade: 0.2, green: true });
      } else if (roll < creep + grass) {
        if (!bare(x, z, 0.02)) continue;
        const r2 = rand();
        if (r2 < (worn ? 0.22 : 0.05)) put(pick(rosettes), x, z, range(0.7, 1.3), { shade: 0.15, green: true });
        else if (r2 < 0.12 + 0.4 * soil) put('sward_3', x, z, range(0.7, 1.3), { shade: 0.15, green: true });
        else put(worn ? 'sward_1' : pick(swards), x, z, (worn ? 0.7 : 0.7 + 0.35 * vigour) * range(0.8, 1.15), { shade: 0.22, green: true });
      } else if (!worn && roll > 0.995 - 0.03 * forest * light) {
        if (!bare(x, z, 0.02)) continue;
        put(pick(seedlings), x, z, range(0.7, 1.4), { shade: 0.12, green: true });
      }
    }

    // The coast. Shore lava isn't a smooth dark sheet: its pahoehoe skin is wrinkled into ropes and
    // cracked into plates lifting at their edges, with fields of loose clinker between, from cobbles
    // down to grit. On the sand: bleached coral rubble and shells, thickest toward the water, and a
    // line of dried seaweed along the last high tide. All low and drawn only: the lava's shape stays
    // the physics' footing.
    const clinkers = named('clinker_');
    const crusts = named('crust_');
    const ropeSets = named('ropes_');
    const corals = named('coral_');
    const shells = named('shell_');
    const wracks = named('wrack_');
    for (let i = 0; i < 60000; i++) {
      const x = range(-edge, edge);
      const z = range(-edge, edge);
      const lava = lavaCover(x, z);
      const sand = sandCover(x, z) * (1 - lava);
      if (lava < 0.6 && sand < 0.4) continue;
      const y = built(x, z);
      if (y < WATER_Y - 0.12 || !bare(x, z, 0.015)) continue;
      const roll = rand();
      if (lava >= 0.6) {
        const rubble = smoothstep(0.0, 0.5, valueNoise(x / 0.4 + 21, z / 0.4 - 6, 95));
        const ropy = smoothstep(-0.1, 0.4, valueNoise(x / 0.3 - 8, z / 0.3 + 15, 97)) * (1 - rubble);
        if (roll < 0.09 * ropy) put(pick(ropeSets), x, z, range(0.9, 1.5), { shade: 0.1, coast: true });
        else if (roll < 0.09 * ropy + 0.06 * (1 - rubble)) put(pick(crusts), x, z, range(0.6, 1.3), { shade: 0.12, coast: true });
        else if (roll < 0.15 + 0.7 * rubble) {
          // Clinker in little heaps: gravel round a cobble or two.
          const n = 2 + Math.floor(rand() * 5);
          for (let j = 0; j < n; j++) {
            const cx = x + range(-0.04, 0.04);
            const cz = z + range(-0.04, 0.04);
            if (!bare(cx, cz, 0.01)) continue;
            const size = j === 0 && rand() < 0.4 ? range(0.03, 0.06) : range(0.008, 0.022);
            put(pick(clinkers), cx, cz, size, { sink: 0.4, shade: 0.12, coast: true });
          }
        }
      } else {
        const shore = smoothstep(WATER_Y + 0.05, WATER_Y + 0.005, y);
        const tideLine = smoothstep(0.014, 0.004, Math.abs(y - (WATER_Y + 0.014))) * smoothstep(0.1, 0.5, valueNoise(x / 0.3 - 4, z / 0.3 + 11, 96));
        if (roll < 0.12 * tideLine) put(pick(wracks), x, z, range(0.7, 1.3), { shade: 0.2, coast: true });
        else if (roll < 0.12 * tideLine + 0.05 + 0.12 * shore) {
          if (rand() < 0.5) put(pick(corals), x, z, range(0.8, 1.6), { tilt: true, sink: 0.2, shade: 0.08, coast: true });
          else put(pick(shells), x, z, range(0.9, 1.6), { tilt: true, shade: 0.12, coast: true });
        }
      }
    }
    for (const [key, list] of pieces) {
      const merged = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, key.startsWith('g') ? greenMaterial : litterMaterial);
      mesh.name = `litter-${key}`;
      mesh.receiveShadow = true;
      scene.add(mesh);
      this.tiles.push({ mesh, reach: key.startsWith('n') ? NEAR_REACH : key.startsWith('g') ? GREEN_REACH : key.startsWith('c') ? COAST_REACH : DRAW_REACH });
    }

    if (ground) {
      mossRings(ground, solidNow, woods);
      trodden(ground, keepClear, land);
    }
  }

  /** Show only the litter near the camera: past DRAW_REACH a leaf is a speck in the fog. */
  update(camera: THREE.Vector3) {
    for (const { mesh, reach } of this.tiles) {
      const c = mesh.geometry.boundingSphere!.center;
      mesh.visible = Math.hypot(c.x - camera.x, c.z - camera.z) < reach + (reach === GREEN_REACH || reach === COAST_REACH ? GREEN_TILE : TILE) * 0.71;
    }
  }
}

/** Litter: double-sided so a curled leaf's underside shows, inked lightly so the pieces don't turn to scribble. */
const litterMaterial = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), side: THREE.DoubleSide });
lineWeight(litterMaterial, 0.35);
/** The green ground: inked more lightly still, or a sward of fine blades turns to black scribble. */
const greenMaterial = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), side: THREE.DoubleSide });
lineWeight(greenMaterial, 0.12);

/** Colours of the ground round things standing in the wood. */
const MOSS = new THREE.Color(0x4f6e2c);
const DAMP = new THREE.Color(0x3b2f23);

const TRODDEN = new THREE.Color(0x7c6447);

/**
 * The tortoise's trail and the puzzle's ground worn to bare soil, the way the giants' paths through
 * the highland pasture are: ragged at the edges, grass still holding on in the middle here and there.
 */
function trodden(ground: THREE.Mesh, keepClear: (x: number, z: number, r: number) => boolean, land: (x: number, z: number) => number) {
  const pos = ground.geometry.getAttribute('position') as THREE.BufferAttribute;
  const col = ground.geometry.getAttribute('color') as THREE.BufferAttribute;
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    if (!keepClear(x, z, 0.02)) continue;
    const g = land(x, z);
    if (g < 0.05) continue;
    const ragged = valueNoise(x / 0.06 + 3, z / 0.06 - 7, 93);
    const inner = keepClear(x, z, -0.02 + 0.03 * ragged) ? 1 : 0.35;
    const tufts = smoothstep(0.35, 0.75, valueNoise(x / 0.1 - 9, z / 0.1 + 5, 94));
    const k = g * inner * (1 - 0.6 * tufts) * 0.75;
    if (k <= 0) continue;
    c.fromBufferAttribute(col, i).lerp(TRODDEN, k);
    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
}

/**
 * Colour the ground round trunks, rocks and logs: a ring of moss at their feet, fading out over a few
 * centimetres, and darker damp soil a little further out where water runs off and drips down.
 */
function mossRings(ground: THREE.Mesh, things: readonly Obstacle[], woods: (x: number, z: number) => number) {
  const pos = ground.geometry.getAttribute('position') as THREE.BufferAttribute;
  const col = ground.geometry.getAttribute('color') as THREE.BufferAttribute;
  const c = new THREE.Color();
  const reach = 0.16;
  const cells = new Map<string, Obstacle[]>();
  for (const o of things) {
    const r = o.radius + (o.axis ? o.axis.length() : 0) + reach;
    for (let gx = Math.floor((o.position.x - r) / 0.5); gx <= Math.floor((o.position.x + r) / 0.5); gx++)
      for (let gz = Math.floor((o.position.z - r) / 0.5); gz <= Math.floor((o.position.z + r) / 0.5); gz++) {
        const key = `${gx},${gz}`;
        cells.set(key, [...(cells.get(key) ?? []), o]);
      }
  }
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const near = cells.get(`${Math.floor(x / 0.5)},${Math.floor(z / 0.5)}`);
    if (!near) continue;
    const w = woods(x, z);
    if (w < 0.05) continue;
    let moss = 0;
    let damp = 0;
    for (const o of near) {
      let dx = x - o.position.x;
      let dz = z - o.position.z;
      if (o.axis) {
        const len2 = o.axis.x * o.axis.x + o.axis.z * o.axis.z;
        const t = Math.max(-1, Math.min(1, (dx * o.axis.x + dz * o.axis.z) / len2));
        dx -= o.axis.x * t;
        dz -= o.axis.z * t;
      }
      const d = Math.hypot(dx, dz) - o.radius;
      const ragged = 0.025 * valueNoise(x / 0.05, z / 0.05, 77);
      moss = Math.max(moss, smoothstep(0.05 + ragged, 0.0, d) * (o.kind === 'tree' ? 0.85 : 0.6));
      damp = Math.max(damp, smoothstep(reach, 0.04, d) * 0.45);
    }
    if (moss + damp <= 0) continue;
    c.fromBufferAttribute(col, i);
    c.lerp(DAMP, damp * w).lerp(MOSS, moss * w);
    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
}
