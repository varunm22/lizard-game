import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadGltf } from '../render/gltf';
import { toonGradient } from '../render/toon';
import { rng, smoothstep, valueNoise } from '../world/noise';
import { WATER_Y } from '../world/shore';
import { groundHeight, TERRAIN_SIZE, terrainHeight } from '../world/terrain';
import { Rubble } from './rubble';
import { covers, hull, type Obstacle } from '../world/obstacles';
import {
  BEACH_EDGE, beachLava, BULL_BEAT, CORMORANT_ROCKS, COWS, DISPLAY_ROCKS, FEMALE_SPOTS, fieldZ, PENGUIN_ROCKS, pointX, POINT_TIP, PUPS, shoreZ, START,
  SULK_SPOTS, TIDE_POOLS, westX,
} from './layout';

/**
 * The beach's ground cover (models in assets-src/shore.py), from photos of Española (Gardner Bay,
 * Punta Suárez): what makes the sand and lava read as a real shore rather than smooth ground with a
 * few rocks stood on it.
 *
 * - Banks of sea-worn basalt boulders where the sand meets the lava on the west shore and the point:
 *   every size, the big ones first and the smaller heaped against and up on them, running down into
 *   the shallows. The bigger ones are solid (the lizard climbs them); pebble-sized ones only drawn.
 * - Broken lava rubble over the field, the west lava and the point, rusty and grey, in patches; dry
 *   grey twigs under and around the saltbushes; the odd boulder out on the field. All drawn only,
 *   none taller than the clinker, so nothing on the lek or the animals' ways is in the way.
 * - Dried drift seaweed in a ragged line along the top of the swash, and dark pebbles over the sand.
 * - More saltbush (Cryptocarpus) and bare grey shrubs at the back and up the west lava (their crowns
 *   shade, like the props' saltbushes).
 *
 * Its own random numbers, laid down after the props and plants, so nothing else moves. Solid pieces
 * stay off the lek, the beach where the bull and the cows are, the birds' point and the start reef.
 */
const SEED = 67;
/** The ground's grid (cells per side), as the beach's terrain. */
const CELLS = 384;
/** Drawn-only pieces are merged per square tile this wide (m), and drawn within DRAW_REACH of the camera. */
const TILE = 1.5;
const DRAW_REACH = 4.5;
/** The fine stuff (pebbles, small rubble, twigs) only this near (m). */
const NEAR_REACH = 2.6;
/** Boulders this wide (m, footprint radius) or more are solid; and from BIG up, each its own mesh that fades out of the camera's way. */
const SOLID = 0.02;
const BIG = 0.05;
const Y = new THREE.Vector3(0, 1, 0);

type Piece = { geometry: THREE.BufferGeometry; extras: Record<string, number> };

export interface ShoreFloorOptions {
  /** Everything already standing (props, plants' bases): new solid pieces keep clear of it. */
  placed: readonly Obstacle[];
  /** Spots to keep clear besides (algae on the rock, say): whether (x, z) with radius r is taken. */
  taken: (x: number, z: number, r: number) => boolean;
}

/** Spots kept clear of anything solid: where the animals live, walk and fight, and the start reef. */
const KEEP = [
  ...COWS.map((c) => ({ x: c.x, z: c.z, r: 0.4 })),
  ...PUPS.map((c) => ({ x: c.x, z: c.z, r: 0.3 })),
  ...PENGUIN_ROCKS.map((c) => ({ x: c.x, z: c.z, r: 0.65 })),
  ...CORMORANT_ROCKS.map((c) => ({ x: c.x, z: c.z, r: 0.45 })),
  ...SULK_SPOTS.map((c) => ({ x: c.x, z: c.z, r: 0.45 })),
  ...FEMALE_SPOTS.map((c) => ({ x: c.x, z: c.z, r: 0.45 })),
  ...DISPLAY_ROCKS.map((c) => ({ x: c.x, z: c.z, r: c.r + 0.7 })),
  ...TIDE_POOLS.map((c) => ({ x: c.x, z: c.z, r: c.r + 0.08 })),
  { x: START.x, z: START.z, r: START.r + 0.35 },
];

export class ShoreFloor {
  /** The solid boulders. */
  readonly obstacles: Obstacle[] = [];
  /** The new shrubs' drawn crowns, which shade what's under them. */
  readonly crowns: THREE.Object3D[] = [];
  private tiles: { mesh: THREE.Mesh; reach: number }[] = [];
  private rubble!: Rubble;
  /** The shrubs `dress` draws the props' saltbushes as. */
  private bushKit: THREE.BufferGeometry[] = [];
  private material = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() });

  static async load(url: string, scene: THREE.Scene, world: RAPIER.World, options: ShoreFloorOptions) {
    const gltf = await loadGltf(url);
    const kit = new Map<string, Piece>();
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.computeBoundingBox();
      kit.set(mesh.name, { geometry: mesh.geometry, extras: (mesh.userData ?? {}) as Record<string, number> });
    });
    return new ShoreFloor(kit, scene, world, options);
  }

  private constructor(kit: Map<string, Piece>, scene: THREE.Scene, world: RAPIER.World, { placed, taken }: ShoreFloorOptions) {
    const need = (name: string) => {
      const k = kit.get(name);
      if (!k) throw new Error(`shore.glb has no ${name}`);
      return k;
    };
    const named = (prefix: string) => [...kit.keys()].filter((n) => n.startsWith(prefix)).sort();
    const rand = rng(SEED);
    const range = (a: number, b: number) => a + (b - a) * rand();
    const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)];
    const edge = BEACH_EDGE - 0.1;
    const material = this.material;
    this.bushKit = ['saltbush_0', 'saltbush_1', 'saltbush_1', 'saltbush_0'].map((n) => need(n).geometry);
    /** The ground as built (its triangles, not the curve they sample). */
    const built = (x: number, z: number) => groundHeight(x, z) ?? terrainHeight(x, z);
    const inside = (x: number, z: number, r: number) => Math.abs(x) < edge - r && Math.abs(z) < edge - r;
    /** Not on the bull's sand: the open beach between the banks, up to the field. */
    const onBeach = (x: number, z: number, r: number) => x > BULL_BEAT.x0 - 0.12 - r && x < BULL_BEAT.x1 + 0.25 + r && z < fieldZ(x) + 0.1 + r;
    const kept = (x: number, z: number, r: number) => KEEP.some((k) => Math.hypot(x - k.x, z - k.z) < r + k.r);
    const blocked = (x: number, z: number, r: number) => placed.some((o) => covers(o, x, z, r)) || taken(x, z, r);

    // Drawn-only pieces, merged per tile.
    const pieces = new Map<string, { list: THREE.BufferGeometry[]; reach: number; shadow: boolean }>();
    const m = new THREE.Matrix4();
    const tint = new THREE.Color();
    const draw = (g: THREE.BufferGeometry, x: number, z: number, reach: number, shadow: boolean, shade: number) => {
      const col = g.getAttribute('color') as THREE.BufferAttribute;
      tint.setRGB(1 + range(-shade, shade), 1 + range(-shade, shade) * 0.8, 1 + range(-shade, shade) * 0.6);
      const dim = 1 - range(0, shade);
      for (let i = 0; i < col.count; i++) col.setXYZ(i, col.getX(i) * tint.r * dim, col.getY(i) * tint.g * dim, col.getZ(i) * tint.b * dim);
      const key = `${reach},${shadow},${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;
      const entry = pieces.get(key) ?? { list: [], reach, shadow };
      entry.list.push(g);
      pieces.set(key, entry);
    };
    /** A piece laid on the ground's slope at (x, z), turned at random, sunk by `sink` of its height. */
    const lay = (name: string, x: number, z: number, scale: THREE.Vector3, sink: number, reach: number, shade = 0.15, shadow = false) => {
      const src = need(name).geometry;
      const e = 0.015;
      const up = new THREE.Vector3(-(built(x + e, z) - built(x - e, z)) / (2 * e), 1, -(built(x, z + e) - built(x, z - e)) / (2 * e)).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(Y, up).multiply(new THREE.Quaternion().setFromAxisAngle(Y, range(0, 2 * Math.PI)));
      const box = src.boundingBox!;
      const y = built(x, z) - box.min.y * scale.y - sink * (box.max.y - box.min.y) * scale.y;
      m.compose(new THREE.Vector3(x, y, z), q, scale);
      draw(src.clone().applyMatrix4(m), x, z, reach, shadow, shade);
    };

    // Boulder banks. Along each shore, how far into the lava from its edge (m): the boulders are
    // thickest just either side of the line where sand meets rock, thinning up onto the lava and
    // out onto the sand, and run down into the shallows.
    const bank = (x: number, z: number) => {
      const w = westX(z) - x;
      const p = z > POINT_TIP - 0.2 && z < 1.2 ? x - pointX(z) : -9;
      const d = Math.max(w, p);
      const lumpy = smoothstep(-0.25, 0.45, valueNoise(x / 0.45 + 11, z / 0.45 - 4, 81));
      return (d < 0.1 ? Math.exp(-(((d - 0.1) / 0.22) ** 2)) : Math.exp(-(((d - 0.1) / 0.7) ** 2))) * (0.3 + 0.7 * lumpy);
    };
    const boulders = named('boulder_');
    const solids: { x: number; z: number; r: number; top: number }[] = [];
    const candidates: { x: number; z: number; r: number }[] = [];
    for (let i = 0; i < 30000 && candidates.length < 2600; i++) {
      const x = range(-edge, edge);
      const z = range(-edge, edge);
      if (rand() > bank(x, z)) continue;
      const r = 0.01 + 0.12 * rand() ** 2.2;
      candidates.push({ x, z, r });
    }
    // The odd stone out on the field and the scrub, tumbled from somewhere.
    for (let i = 0; i < 4000 && candidates.length < 2660; i++) {
      const x = range(-edge, edge);
      const z = range(-edge, edge);
      if (beachLava(x, z) < 0.9 || rand() > 0.2) continue;
      // Drawn only: nothing solid on the lek.
      candidates.push({ x, z, r: 0.008 + 0.011 * rand() ** 2 });
    }
    candidates.sort((a, b) => b.r - a.r);
    for (const { x, z, r } of candidates) {
      if (!inside(x, z, r)) continue;
      const ground = built(x, z);
      if (ground < WATER_Y - 0.14) continue;
      const solid = r >= SOLID;
      // Solid ones stay off the beach, the lek and the animals' spots; small ones only off the
      // animals and the props.
      if (solid && (onBeach(x, z, r) || kept(x, z, r))) continue;
      if (!solid && (kept(x, z, r - 0.1) || blocked(x, z, r * 0.5))) continue;
      if (solid && blocked(x, z, r * 0.9)) continue;
      // Heaped: a smaller one may lean on bigger ones but not sit inside them.
      let rest = -Infinity;
      let clash = false;
      for (const s of solids) {
        const d = Math.hypot(x - s.x, z - s.z);
        if (d < (s.r + r) * 0.62) clash = true;
        else if (d < s.r + r * 0.5) rest = Math.max(rest, s.top - (d / s.r) ** 2 * (s.top - built(s.x, s.z)) * 0.9);
      }
      if (clash) continue;
      const variant = pick(boulders);
      const { geometry } = need(variant);
      const box = geometry.boundingBox!;
      const sc = r / Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z);
      const sy = sc * range(0.7, 1.05);
      // Sunk into the sand by a third or so; one leaning on another sits up on its flank.
      let low = ground;
      for (let k = 0; k < 6; k++) low = Math.min(low, built(x + Math.cos(k) * r * 0.6, z + Math.sin(k) * r * 0.6));
      const tall = (box.max.y - box.min.y) * sy;
      const seat = Math.max(low - range(0.2, 0.4) * tall, rest - 0.45 * tall);
      const y = seat - box.min.y * sy;
      const rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(range(-0.15, 0.15), range(0, 2 * Math.PI), range(-0.15, 0.15), 'YXZ'));
      const s3 = new THREE.Vector3(sc, sy, sc);
      const top = y + box.max.y * sy;
      if (!solid) {
        m.compose(new THREE.Vector3(x, y, z), rot, s3);
        draw(geometry.clone().applyMatrix4(m), x, z, NEAR_REACH, false, 0.12);
        continue;
      }
      const scaled = geometry.clone().scale(sc, sy, sc);
      const collider = world.createCollider(hull(scaled).setTranslation(x, y, z).setRotation(rot).setFriction(0.9));
      scaled.dispose();
      solids.push({ x, z, r, top });
      let mesh: THREE.Mesh;
      if (r >= BIG) {
        mesh = new THREE.Mesh(geometry, material.clone());
        mesh.position.set(x, y, z);
        mesh.quaternion.copy(rot);
        mesh.scale.copy(s3);
        mesh.castShadow = mesh.receiveShadow = true;
        scene.add(mesh);
      } else {
        m.compose(new THREE.Vector3(x, y, z), rot, s3);
        draw(geometry.clone().applyMatrix4(m), x, z, DRAW_REACH, true, 0.1);
        // Drawn with its tile: this stands in for it where an obstacle needs a mesh.
        mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
        mesh.position.set(x, y, z);
        mesh.visible = false;
      }
      const name = `boulder-${this.obstacles.length}`;
      mesh.name = name;
      this.obstacles.push({ name, kind: 'rock', position: mesh.position, height: top - terrainHeight(x, z), radius: r, mesh, collider });
    }
    const solidNow = [...placed, ...this.obstacles];
    const bare = (x: number, z: number, r = 0) => !solidNow.some((o) => covers(o, x, z, r));

    // Rubble thick over the lava (Punta Suárez's lek is a rubble field): broken stones from grit to
    // fist size at the animals' scale, flat enough to walk over, patchy, none inside anything solid.
    const blockedGrid = new Uint8Array((CELLS + 1) * (CELLS + 1));
    const toCell = (v: number) => Math.round((v / TERRAIN_SIZE + 0.5) * CELLS);
    const toWorld = (i: number) => (i / CELLS - 0.5) * TERRAIN_SIZE;
    for (const o of solidNow) {
      const reach = o.radius + (o.axis ? o.axis.length() : 0) + 0.01;
      for (let j = Math.max(0, toCell(o.position.z - reach)); j <= Math.min(CELLS, toCell(o.position.z + reach)); j++)
        for (let i = Math.max(0, toCell(o.position.x - reach)); i <= Math.min(CELLS, toCell(o.position.x + reach)); i++)
          if (covers(o, toWorld(i), toWorld(j), 0.006)) blockedGrid[j * (CELLS + 1) + i] = 1;
    }
    const rubbleCover = (x: number, z: number) => {
      const i = toCell(x);
      const j = toCell(z);
      if (i < 0 || j < 0 || i > CELLS || j > CELLS || blockedGrid[j * (CELLS + 1) + i]) return 0;
      if (!inside(x, z, 0)) return 0;
      // Not up the dusty scrub at the south edge.
      const lava = smoothstep(0.45, 0.95, beachLava(x, z)) * smoothstep(5.0, 4.55, z);
      if (lava <= 0) return 0;
      const dry = smoothstep(WATER_Y - 0.002, WATER_Y + 0.012, built(x, z));
      const patch = 0.3 + 0.7 * smoothstep(-0.35, 0.45, valueNoise(x / 0.6 + 2, z / 0.6 + 9, 83));
      const fine = 0.75 + 0.25 * smoothstep(0.2, 0.7, valueNoise(x / 0.12, z / 0.12, 84));
      return lava * dry * patch * fine;
    };
    this.rubble = new Rubble(scene, {
      grit: named('grit_').map((n2) => need(n2).geometry),
      chunks: named('chunk_').map((n2) => need(n2).geometry),
      size: TERRAIN_SIZE,
      cells: CELLS,
      height: built,
      cover: rubbleCover,
      near: 1.6,
      far: DRAW_REACH,
      seed: SEED + 1,
    });

    // Dark pebbles over the sand: scattered thin everywhere, more toward the lava.
    const cobbles = named('cobble_');
    for (let i = 0; i < 30000; i++) {
      const x = range(-edge, edge);
      const z = range(-edge, edge);
      const lava = beachLava(x, z);
      if (lava > 0.4) continue;
      const ground = built(x, z);
      if (ground < WATER_Y - 0.03) continue;
      if (rand() > 0.03 + 0.5 * bank(x, z) || !bare(x, z, 0.006)) continue;
      const r = 0.0025 + 0.006 * rand() ** 2;
      const box = need(cobbles[0]).geometry.boundingBox!;
      const sc = r / Math.max(box.max.x, -box.min.x);
      lay(pick(cobbles), x, z, new THREE.Vector3(sc, sc, sc), 0.35, NEAR_REACH, 0.2);
    }

    // Drift seaweed along the top of the swash, in a ragged line: clumps and long gaps, a few pieces
    // strewn further up the sand.
    const wrack = named('wrack_');
    for (let i = 0; i < 6000; i++) {
      const x = range(-edge, edge);
      const line = 0.32 + 0.1 * valueNoise(x / 0.8, 3, 85);
      const z = shoreZ(x) + line + (rand() < 0.85 ? range(-0.05, 0.05) : range(0, 0.9));
      if (beachLava(x, z) > 0.3 || built(x, z) < WATER_Y + 0.004) continue;
      const clumps = smoothstep(0.0, 0.5, valueNoise(x / 0.35 - 7, 1, 86));
      if (rand() > clumps * 0.12 || !bare(x, z, 0.04)) continue;
      lay(pick(wrack), x, z, new THREE.Vector3(1, 1, 1).multiplyScalar(range(0.6, 1.2)), 0, DRAW_REACH, 0.15);
    }

    // Shrubs: saltbush at the back of the field and up the west lava and the point, bare grey ones
    // among them; dry twigs strewn round them and over the rubble.
    const bushes: { x: number; z: number; r: number }[] = [];
    for (let i = 0; i < 3000 && bushes.length < 16; i++) {
      const x = range(-edge, edge);
      const z = range(-edge, edge);
      const behind = z - fieldZ(x);
      const where = behind > 2.0 ? 1 : westX(z) - x > 0.5 || (x - pointX(z) > 0.7 && z > -1.8) ? 0.5 : 0;
      if (rand() > where) continue;
      const variant = rand() < 0.55 ? pick(named('saltbush_')) : pick(named('deadbush_'));
      const { geometry, extras } = need(variant);
      const sc = range(0.8, 1.25);
      const r = (extras.radius ?? 0.25) * sc;
      if (!inside(x, z, r) || kept(x, z, r * 0.6) || !bare(x, z, r * 0.5) || bushes.some((b) => Math.hypot(b.x - x, b.z - z) < (b.r + r) * 0.8)) continue;
      let low = built(x, z);
      for (let k = 0; k < 6; k++) low = Math.min(low, built(x + Math.cos(k) * r * 0.4, z + Math.sin(k) * r * 0.4));
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, low - 0.004, z);
      mesh.quaternion.setFromAxisAngle(Y, range(0, 2 * Math.PI));
      mesh.scale.setScalar(sc);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.name = `${variant}-${bushes.length}`;
      scene.add(mesh);
      this.crowns.push(mesh);
      bushes.push({ x, z, r });
    }
    const twigs = named('twig_');
    for (let i = 0; i < 9000; i++) {
      const x = range(-edge, edge);
      const z = range(-edge, edge);
      if (beachLava(x, z) < 0.7) continue;
      const nearBush = bushes.reduce((n, b) => Math.max(n, smoothstep(b.r * 1.6, b.r * 0.4, Math.hypot(b.x - x, b.z - z))), 0);
      const back = smoothstep(1.2, 3.0, z - fieldZ(x));
      if (rand() > 0.05 + 0.6 * nearBush + 0.12 * back || !bare(x, z, 0.02)) continue;
      lay(pick(twigs), x, z, new THREE.Vector3(1, 1, 1).multiplyScalar(range(0.7, 1.4)), 0, NEAR_REACH, 0.12);
    }

    for (const { list, reach, shadow } of pieces.values()) {
      const merged = mergeGeometries(list);
      list.forEach((g) => g.dispose());
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, material);
      mesh.receiveShadow = true;
      mesh.castShadow = shadow;
      mesh.name = 'shore-floor';
      scene.add(mesh);
      this.tiles.push({ mesh, reach });
    }
  }

  /**
   * Draw the props' saltbushes as this kit's: Cryptocarpus as it grows on Española (a low sprawl of
   * grey zigzag stems and yellow-green leaves), each over the
   * same ground as before, so its solid base stays where it was.
   */
  dress(crowns: readonly THREE.Object3D[]) {
    let k = 0;
    for (const c of crowns) {
      const mesh = c as THREE.Mesh;
      if (!mesh.isMesh || !mesh.name.startsWith('saltbush-')) continue;
      const variant = this.bushKit[k++ % this.bushKit.length];
      // Nearly as wide as the old crown, but no bigger than a real bush at the animals' scale.
      const old = mesh.geometry.boundingBox ?? (mesh.geometry.computeBoundingBox(), mesh.geometry.boundingBox!);
      const now = variant.boundingBox!;
      const wide = (b: THREE.Box3) => Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z);
      mesh.scale.multiplyScalar(Math.min(1.25, wide(old) / wide(now)));
      mesh.geometry = variant;
      mesh.material = this.material;
    }
  }

  /** Draw only the tiles near the camera. */
  update(camera: THREE.Vector3) {
    this.rubble.update(camera);
    for (const t of this.tiles) {
      const c = t.mesh.geometry.boundingSphere!.center;
      t.mesh.visible = Math.hypot(c.x - camera.x, c.z - camera.z) < t.reach + TILE * 0.7;
    }
  }
}
