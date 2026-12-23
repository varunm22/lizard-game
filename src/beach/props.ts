import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { toonGradient } from '../render/toon';
import { rng, valueNoise } from '../world/noise';
import { WATER_Y } from '../world/shore';
import { ANIMAL_GROUP, terrainHeight } from '../world/terrain';
import { covers, hull, type Obstacle } from '../world/obstacles';
import { algaeSite, type Placement as AlgaePlacement } from '../world/algae';
import type { Placement as PlantPlacement } from '../world/plants';
import type { Kit } from '../lagoon/props';
import {
  BEACH_EDGE, beachLava, BULL_BEAT, COWS, CORMORANT_ROCKS, DISPLAY_ROCKS, FEMALE_SPOTS, fieldZ, PENGUIN_ROCKS, pointX, PUPS, shoreZ, START, SULK_SPOTS,
  DISPLAY_TOPS, REEFS, TIDE_POOLS, westX,
} from './layout';

/**
 * The beach's props: the three display rocks on the lek (low, broad lava outcrops, their tops flat
 * enough to stand and display on), lava boulders along the west shore, the point and the field,
 * bleached driftwood along the top of the beach, saltbushes at the back of the field, and shell
 * grit over the sand. Rocks, driftwood and the bushes' woody bases are solid obstacles; the rest is
 * only drawn.
 */
const SEED = 53;
const BASALT = 0x5e5955;
const EDGE = BEACH_EDGE;
const Y = new THREE.Vector3(0, 1, 0);
const BUSH_BASE = { radius: 0.03, height: 0.06 };

export interface BeachProps {
  obstacles: Obstacle[];
  /** The display rocks' obstacles, by rock. */
  displayRocks: Obstacle[];
  /** The saltbushes' drawn crowns, which shade what's under them. */
  crowns: THREE.Object3D[];
}

/** Spots kept clear of props: where the animals lie, stand and walk. */
const KEEP = [
  ...COWS.map((c) => ({ x: c.x, z: c.z, r: 0.3 })),
  ...PUPS.map((c) => ({ x: c.x, z: c.z, r: 0.2 })),
  ...PENGUIN_ROCKS.map((c) => ({ x: c.x, z: c.z, r: 0.12 })),
  ...CORMORANT_ROCKS.map((c) => ({ x: c.x, z: c.z, r: 0.14 })),
  ...SULK_SPOTS.map((c) => ({ x: c.x, z: c.z, r: 0.25 })),
  ...FEMALE_SPOTS.map((c) => ({ x: c.x, z: c.z, r: 0.25 })),
  ...DISPLAY_ROCKS.map((c) => ({ x: c.x, z: c.z, r: c.r + 0.45 })),
  { x: START.x, z: START.z, r: START.r + 0.2 },
];

/** The convex hull of points (x, z), anticlockwise seen from above (+y). */
function convexHull(pts: { x: number; z: number }[]): { x: number; z: number }[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.z - b.z);
  const cross = (o: { x: number; z: number }, a: { x: number; z: number }, b: { x: number; z: number }) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const half = (list: typeof p) => {
    const h: typeof p = [];
    for (const q of list) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...half(p), ...half([...p].reverse())];
}

/**
 * Rock geometry `g` sawn off flat, as a jointed basalt block breaks: everything above a height is cut
 * away and the hole capped with one flat face, the cut set where that face is as big as a disc of
 * `frac` of the rock's width. Colours come with the rock's `tint` baked in (draw it untinted); the
 * face is paler, salt and old guano crusting it in soft patches.
 * `userData.top` is the face's outline (local x, z).
 */
function mesaOf(g: THREE.BufferGeometry, frac: number, tint: THREE.ColorRepresentation): THREE.BufferGeometry {
  const src = g.index ? g.toNonIndexed() : g;
  const P = src.getAttribute('position') as THREE.BufferAttribute;
  const C = src.getAttribute('color') as THREE.BufferAttribute | undefined;
  const box = g.boundingBox ?? (g.computeBoundingBox(), g.boundingBox!);
  const wide = Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z);
  const h = box.max.y - box.min.y;
  type V = { p: THREE.Vector3; c: THREE.Vector4 };
  const vert = (k: number): V => ({
    p: new THREE.Vector3().fromBufferAttribute(P, k),
    c: C ? new THREE.Vector4(C.getX(k), C.getY(k), C.getZ(k), 1) : new THREE.Vector4(1, 1, 1, 1),
  });
  const between = (a: V, b: V, y: number): V => {
    const t = (y - a.p.y) / (b.p.y - a.p.y);
    return { p: a.p.clone().lerp(b.p, t).setY(y), c: a.c.clone().lerp(b.c, t) };
  };
  /** The triangles below height y (each clipped), and the points along the cut. */
  const saw = (y: number) => {
    const tris: V[][] = [];
    const rim: { x: number; z: number }[] = [];
    for (let t = 0; t < P.count; t += 3) {
      const tri = [vert(t), vert(t + 1), vert(t + 2)];
      const poly: V[] = [];
      for (let k = 0; k < 3; k++) {
        const a = tri[k];
        const b = tri[(k + 1) % 3];
        const aIn = a.p.y <= y;
        const bIn = b.p.y <= y;
        if (aIn) poly.push(a);
        if (aIn !== bIn) {
          const m = between(a, b, y);
          poly.push(m);
          rim.push({ x: m.p.x, z: m.p.z });
        }
      }
      for (let k = 1; k + 1 < poly.length; k++) tris.push([poly[0], poly[k], poly[k + 1]]);
    }
    return { tris, rim: rim.length >= 3 ? convexHull(rim) : [] };
  };
  const areaOf = (poly: { x: number; z: number }[]) => {
    let a = 0;
    for (let k = 0; k < poly.length; k++) a += poly[k].x * poly[(k + 1) % poly.length].z - poly[(k + 1) % poly.length].x * poly[k].z;
    return Math.abs(a) / 2;
  };
  const want = Math.PI * (wide * frac) ** 2;
  let cut = box.max.y - h * 0.01;
  while (cut > box.min.y + h * 0.3 && areaOf(saw(cut).rim) < want) cut -= h * 0.01;
  const { tris, rim } = saw(cut);

  const base = new THREE.Color(tint);
  const crust = new THREE.Color(0x9c968b);
  const c = new THREE.Color();
  const pos: number[] = [];
  const col: number[] = [];
  const put = (v: V, pale = 0) => {
    pos.push(v.p.x, v.p.y, v.p.z);
    c.setRGB(v.c.x, v.c.y, v.c.z).multiply(base);
    if (pale > 0) c.lerp(crust, pale);
    col.push(c.r, c.g, c.b, 1);
  };
  for (const tri of tris) for (const v of tri) put(v);
  // The cap: a fan over the cut's outline, facing up.
  const mid = rim.reduce((m, q) => ({ x: m.x + q.x / rim.length, z: m.z + q.z / rim.length }), { x: 0, z: 0 });
  const at = (x: number, z: number): V => ({ p: new THREE.Vector3(x, cut, z), c: new THREE.Vector4(1, 1, 1, 1) });
  // How crusted, corner by corner: blended across the face in soft patches.
  const fleckAt = (x: number, z: number) => 0.3 + 0.12 * Math.sin(x * 9.1 + z * 5.3) + 0.08 * Math.sin(x * 3.7 - z * 11.2);
  // Under the cap the rock's own colour: the nearest rim colour isn't kept, so take its mean.
  const mean = new THREE.Vector4();
  for (const tri of tris) for (const v of tri) if (Math.abs(v.p.y - cut) < 1e-6) mean.add(v.c);
  if (mean.w > 0) mean.divideScalar(mean.w);
  else mean.set(1, 1, 1, 1);
  for (let k = 0; k < rim.length; k++) {
    const a = rim[k];
    const b = rim[(k + 1) % rim.length];
    // Fan: mid, b, a reads clockwise in (x, z) = anticlockwise seen from above (+y up, z toward you).
    for (const q of [mid, b, a]) {
      const v = at(q.x, q.z);
      v.c.copy(mean);
      put(v, fleckAt(q.x / wide, q.z / wide));
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  out.userData.top = rim.map((q) => [q.x, q.z]);
  out.computeVertexNormals();
  out.computeBoundingBox();
  out.computeBoundingSphere();
  if (src !== g) src.dispose();
  return out;
}

export function buildBeachProps(kit: Kit, scene: THREE.Scene, world: RAPIER.World): BeachProps {
  const need = (name: string) => {
    const g = kit.geometry.get(name);
    if (!g) throw new Error(`no prop mesh ${name}`);
    return g;
  };
  const rand = rng(SEED);
  const range = (a: number, b: number) => a + (b - a) * rand();
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)];
  const material = (tint: THREE.ColorRepresentation = 0xffffff) => new THREE.MeshToonMaterial({ vertexColors: true, color: tint, gradientMap: toonGradient() });
  const obstacles: Obstacle[] = [];
  const displayRocks: Obstacle[] = [];
  const crowns: THREE.Object3D[] = [];
  const yawQ = (yaw: number) => new THREE.Quaternion().setFromAxisAngle(Y, yaw);
  const inside = (x: number, z: number, r: number) => Math.abs(x) < EDGE - r && Math.abs(z) < EDGE - r;
  const free = (x: number, z: number, r: number) =>
    KEEP.every((k) => Math.hypot(x - k.x, z - k.z) > r + k.r) && !obstacles.some((o) => covers(o, x, z, r));
  const rockVariants = [...kit.geometry.keys()].filter((n) => n.startsWith('rock_'));
  const add = (o: Obstacle) => {
    o.mesh.name = o.name;
    o.mesh.castShadow = o.mesh.receiveShadow = true;
    scene.add(o.mesh);
    obstacles.push(o);
    return o;
  };
  const lowGround = (x: number, z: number, r: number) => {
    let low = terrainHeight(x, z);
    for (let k = 0; k < 8; k++) low = Math.min(low, terrainHeight(x + Math.cos(k) * r, z + Math.sin(k) * r));
    return low;
  };

  /**
   * A lava rock of footprint radius r at (x, z), squashed to `flat` of its height, its top standing
   * `top` (m) above the ground if given. A convex hull of its own mesh, so its faceted top is flat footing.
   */
  const rock = (variant: string, x: number, z: number, r: number, yaw: number, flat = 1, top?: number, mesa = 0) => {
    const geometry = mesa > 0 ? mesaOf(need(variant), mesa, BASALT) : need(variant);
    const box = geometry.boundingBox!;
    const sc = r / Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z);
    // Given a top, deep enough to sink well into the ground under it.
    const sy = top === undefined ? sc * flat : Math.max(sc * flat, (top + 0.04) / (box.max.y - box.min.y));
    const rot = yawQ(yaw);
    const ground = terrainHeight(x, z);
    const low = lowGround(x, z, r * 0.7);
    const tall = (box.max.y - box.min.y) * sy;
    const y = top === undefined ? low - box.min.y * sy - 0.2 * tall : ground + top - box.max.y * sy;
    const mesh = new THREE.Mesh(geometry, material(mesa > 0 ? 0xffffff : BASALT));
    mesh.position.set(x, y, z);
    mesh.quaternion.copy(rot);
    mesh.scale.set(sc, sy, sc);
    const scaled = geometry.clone().scale(sc, sy, sc);
    const collider = world.createCollider(hull(scaled).setTranslation(x, y, z).setRotation(rot).setFriction(0.9));
    scaled.dispose();
    return add({ name: `rock-${obstacles.length}`, kind: 'rock', position: mesh.position, height: y + box.max.y * sy - ground, radius: r, mesh, collider });
  };

  // The display rocks: broad, low lava boulders, low enough to climb straight onto, each cut off
  // in a flat, salt-crusted top (a jointed basalt block's broken face) the size of what counts as up on it.
  for (const [i, d] of DISPLAY_ROCKS.entries()) {
    const o = rock(rockVariants[(i * 2 + 1) % rockVariants.length], d.x, d.z, d.r, d.yaw, 0.55, d.top, d.flat);
    o.name = o.mesh.name = `display-rock-${i}`;
    displayRocks.push(o);
    // Its flat face, in the world: up on it is up on top.
    const v = new THREE.Vector3();
    const corners = (o.mesh.geometry.userData.top as [number, number][]).map(([lx, lz]) => {
      v.set(lx, 0, lz).multiply(o.mesh.scale).applyQuaternion(o.mesh.quaternion);
      return { x: o.mesh.position.x + v.x, z: o.mesh.position.z + v.z };
    });
    DISPLAY_TOPS[i] = convexHull(corners);
    // Broken blocks heaped round its foot, so it reads as a rough outcrop rather than one stone.
    for (let k = 0; k < 5; k++) {
      // Round the old male's rock they lie on its uphill side, leaving the way down to the beach clear: he's driven off it that way.
      const a = i === 1 ? Math.PI * (0.4 + (1.2 * k) / 5) + range(-0.2, 0.2) : d.yaw + (k / 5) * 2 * Math.PI + range(-0.4, 0.4);
      const rr = d.r * range(0.28, 0.45);
      const dd = d.r * range(0.85, 1.1);
      rock(pick(rockVariants), d.x + Math.sin(a) * dd, d.z + Math.cos(a) * dd, rr, range(0, 2 * Math.PI), range(0.45, 0.8), d.top * range(0.35, 0.7));
    }
  }

  const size = (small: number, big: number) => small + (big - small) * rand() ** 2.2;
  const scatter = (count: number, tries: number, spot: () => [number, number] | null, r: () => number) => {
    for (let i = 0, placed = 0; i < tries && placed < count; i++) {
      const p = spot();
      if (!p) continue;
      const rr = r();
      if (!inside(p[0], p[1], rr) || !free(p[0], p[1], rr * 0.8)) continue;
      rock(pick(rockVariants), p[0], p[1], rr, range(0, 2 * Math.PI), range(0.6, 1));
      placed++;
    }
  };
  // Boulders tumbled along the west shore and the point, and a few out on the field.
  scatter(14, 400, () => {
    const z = range(-4.6, 4.5);
    return [westX(z) - range(-0.05, 1.2), z];
  }, () => size(0.04, 0.14));
  scatter(12, 400, () => {
    const z = range(-4.5, 1.0);
    return [pointX(z) + range(0.05, 2.6), z];
  }, () => size(0.04, 0.13));
  scatter(10, 500, () => {
    const x = range(-4, 5);
    const z = range(fieldZ(x) + 0.4, 4.6);
    return [x, z];
  }, () => size(0.04, 0.12));
  // Tide pools stay open.
  for (const p of TIDE_POOLS) KEEP.push({ x: p.x, z: p.z, r: p.r + 0.05 });
  // More of the rounded, weathered boulders Española's shores are piled with, heaped along the
  // waterline of the west shore and the point (their own random numbers, so nothing else moves).
  {
    const rb = rng(SEED + 11);
    const rr = (a: number, b: number) => a + (b - a) * rb();
    for (let i = 0, placed = 0; i < 600 && placed < 14; i++) {
      const west = rb() < 0.5;
      const z = west ? rr(-4.4, 0.2) : rr(-4.4, -0.6);
      const x = west ? westX(z) - rr(-0.02, 0.35) : pointX(z) + rr(-0.02, 0.35);
      const r = 0.035 + 0.09 * rb() ** 1.6;
      const yaw = rr(0, 2 * Math.PI);
      const flat = rr(0.55, 0.95);
      if (!inside(x, z, r) || !free(x, z, r * 0.8)) continue;
      rock(rockVariants[Math.floor(rb() * rockVariants.length)], x, z, r, yaw, flat);
      placed++;
    }
  }

  // Driftwood thrown up at the top of the beach, bleached silver.
  for (let i = 0, placed = 0; i < 2000 && placed < 4; i++) {
    const x = range(BULL_BEAT.x0 - 0.2, BULL_BEAT.x1 + 0.4);
    const z = range(shoreZ(x) + 1.4, fieldZ(x) - 0.05);
    const variant = pick(['driftwood_0', 'driftwood_1', 'driftwood_2']);
    const ex = kit.extras.get(variant) as { radius: number; tip: number; length: number } | undefined;
    if (!ex) break;
    const { radius: r, tip, length } = ex;
    const yaw = range(-0.6, 0.6);
    const axis = new THREE.Vector3(length / 2, 0, 0).applyAxisAngle(Y, yaw);
    const ends = [-1, -0.5, 0, 0.5, 1].map((t) => [x + axis.x * t, z + axis.z * t] as const);
    if (!ends.every(([ex2, ez]) => inside(ex2, ez, r) && free(ex2, ez, r + 0.05) && beachLava(ex2, ez) < 0.2)) continue;
    const y = Math.min(...ends.map(([ex2, ez]) => terrainHeight(ex2, ez))) - 0.2 * r;
    const rot = yawQ(yaw);
    const mesh = new THREE.Mesh(need(variant), material());
    mesh.position.set(x, y, z);
    mesh.quaternion.copy(rot);
    const shape = new THREE.CylinderGeometry(tip, r, length, 14).rotateZ(-Math.PI / 2);
    const pos = shape.attributes.position;
    for (let k = 0; k < pos.count; k++) pos.setY(k, pos.getY(k) + r + (tip - r) * (pos.getX(k) / length + 0.5));
    const collider = world.createCollider(hull(shape).setTranslation(x, y, z).setRotation(rot).setFriction(0.9));
    add({ name: `driftwood-${obstacles.length}`, kind: 'log', position: mesh.position, height: y + 2 * r - terrainHeight(x, z), radius: r, axis, mesh, collider });
    placed++;
  }

  // Saltbushes along the back of the field and up the west side, drawn with a solid woody base.
  for (let i = 0, placed = 0; i < 3000 && placed < 9; i++) {
    const x = range(-5, 5);
    const z = range(2.6, 5.2);
    const variant = pick(['saltbush_0', 'saltbush_1']);
    const ex = kit.extras.get(variant) as { radius: number } | undefined;
    if (!ex) break;
    const sc = range(0.85, 1.2);
    const r = ex.radius * sc;
    if (!inside(x, z, r) || !free(x, z, r + 0.1)) continue;
    const y = lowGround(x, z, r * 0.5) - 0.005;
    const mesh = new THREE.Mesh(need(variant), material());
    mesh.position.set(x, y, z);
    mesh.quaternion.copy(yawQ(range(0, 2 * Math.PI)));
    mesh.scale.setScalar(sc);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = `saltbush-${placed}`;
    scene.add(mesh);
    crowns.push(mesh);
    const half = BUSH_BASE.height / 2;
    const collider = world.createCollider(RAPIER.ColliderDesc.cylinder(half, BUSH_BASE.radius).setTranslation(x, y + half - 0.02, z).setFriction(0.9));
    const base = new THREE.Mesh(new THREE.BufferGeometry(), material());
    base.visible = false;
    obstacles.push({ name: `saltbush-${placed}-base`, kind: 'tree', position: new THREE.Vector3(x, y, z), height: BUSH_BASE.height, radius: BUSH_BASE.radius, mesh: base, collider });
    placed++;
  }

  // Loose clinker over the lava: small broken stones, drawn only. Each a jittered twenty-sided
  // lump (the boulders' meshes are too many triangles for thousands of these).
  const r2 = rng(SEED + 7);
  const stones = [0, 1, 2].map(() => {
    const g = new THREE.IcosahedronGeometry(1, 0).toNonIndexed();
    const pos = g.attributes.position;
    const moved = new Map<string, THREE.Vector3>();
    for (let k = 0; k < pos.count; k++) {
      const key = `${pos.getX(k).toFixed(3)},${pos.getY(k).toFixed(3)},${pos.getZ(k).toFixed(3)}`;
      if (!moved.has(key)) moved.set(key, new THREE.Vector3(pos.getX(k), pos.getY(k), pos.getZ(k)).multiplyScalar(0.7 + 0.5 * r2()));
      const p = moved.get(key)!;
      pos.setXYZ(k, p.x, p.y, p.z);
    }
    g.computeVertexNormals();
    return g;
  });
  const clinker: THREE.Matrix4[][] = [[], [], []];
  for (let i = 0; i < 40000 && clinker.reduce((n, l) => n + l.length, 0) < 3000; i++) {
    const x = -EDGE + r2() * 2 * EDGE;
    const z = -EDGE + r2() * 2 * EDGE;
    if (beachLava(x, z) < 0.9 || z > 4.75 || !free(x, z, 0.01)) continue;
    const y = terrainHeight(x, z);
    if (y < WATER_Y - 0.01) continue;
    const size = 0.003 + 0.012 * r2() ** 2;
    clinker[Math.floor(r2() * 3)].push(
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, y - 0.2 * size, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(r2() * 6.3, r2() * 6.3, r2() * 6.3)),
        new THREE.Vector3(size, size * (0.5 + 0.4 * r2()), size * (0.8 + 0.4 * r2())),
      ),
    );
  }
  const clinkerMaterial = new THREE.MeshToonMaterial({ color: 0x3c3836, gradientMap: toonGradient() });
  clinker.forEach((list, i) => {
    const mesh = new THREE.InstancedMesh(stones[i], clinkerMaterial, list.length);
    list.forEach((m, k) => mesh.setMatrixAt(k, m));
    mesh.computeBoundingSphere();
    mesh.receiveShadow = true;
    mesh.name = `clinker-${i}`;
    scene.add(mesh);
  });

  // Cobbles: rounded lava stones rolled smooth by the waves, in drifts where the sand meets the lava
  // (drawn only; the biggest are under 2 cm).
  const rc = rng(SEED + 13);
  const pebble = new THREE.IcosahedronGeometry(1, 1);
  {
    const pos = pebble.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const d = 0.85 + 0.15 * valueNoise(pos.getX(k) * 2 + 7, pos.getZ(k) * 2 + pos.getY(k) * 3, 95);
      pos.setXYZ(k, pos.getX(k) * d, pos.getY(k) * d, pos.getZ(k) * d);
    }
    pebble.computeVertexNormals();
  }
  const cobbles: THREE.Matrix4[] = [];
  const cobbleColours: THREE.Color[] = [];
  for (let i = 0; i < 40000 && cobbles.length < 700; i++) {
    const x = -EDGE + rc() * 2 * EDGE;
    const z = -EDGE + rc() * 2 * EDGE;
    const lava = beachLava(x, z);
    // Thickest on the sand just off the rock, thinning out onto the beach and across the rock.
    const near = Math.max(...[0.12, 0.3].flatMap((d) => [beachLava(x + d, z), beachLava(x - d, z), beachLava(x, z + d), beachLava(x, z - d)]).map((l, k) => l * (k < 4 ? 1 : 0.5)));
    const edge = lava > 0.5 ? 0.3 * (1 - lava) : near * (1 - lava);
    if (rc() > edge * (0.6 + 0.4 * valueNoise(x / 0.4, z / 0.4, 96)) || !free(x, z, 0.012)) continue;
    const y = terrainHeight(x, z);
    if (y < WATER_Y - 0.03) continue;
    const size = 0.004 + 0.014 * rc() ** 2.5;
    cobbles.push(
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, y + 0.2 * size, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler((rc() - 0.5) * 0.5, rc() * 6.3, (rc() - 0.5) * 0.5)),
        new THREE.Vector3(size * (0.9 + 0.4 * rc()), size * (0.45 + 0.25 * rc()), size * (0.8 + 0.3 * rc())),
      ),
    );
    cobbleColours.push(new THREE.Color(0x3a3938).lerp(new THREE.Color(0x6e6a65), rc() * 0.8));
  }
  {
    const mesh = new THREE.InstancedMesh(pebble, new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradient() }), cobbles.length);
    cobbles.forEach((m, k) => {
      mesh.setMatrixAt(k, m);
      mesh.setColorAt(k, cobbleColours[k]);
    });
    mesh.computeBoundingSphere();
    mesh.receiveShadow = true;
    mesh.name = 'cobbles';
    scene.add(mesh);
  }

  // Shell and coral grit over the sand, thickest along the strand line.
  const grit: THREE.Matrix4[][] = [[], [], [], []];
  const g = rng(SEED + 5);
  for (let i = 0; i < 60000 && grit.reduce((n, l) => n + l.length, 0) < 9000; i++) {
    const x = -EDGE + g() * 2 * EDGE;
    const z = -EDGE + g() * 2 * EDGE;
    const s = z - shoreZ(x);
    if (s < 0.02 || z > fieldZ(x) + 0.1 || beachLava(x, z) > 0.3) continue;
    if (g() > 0.3 + 0.7 * Math.exp(-(((s - 0.25) / 0.25) ** 2))) continue;
    const y = terrainHeight(x, z);
    if (y < WATER_Y + 0.003) continue;
    grit[Math.floor(g() * 4)].push(
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler((g() - 0.5) * 0.6, g() * 6.3, (g() - 0.5) * 0.6)),
        new THREE.Vector3(1, 1, 1).multiplyScalar(0.6 + g() * 0.9),
      ),
    );
  }
  grit.forEach((list, i) => {
    const geometry = kit.geometry.get(`shell_${i}`);
    if (!geometry || !list.length) return;
    const mesh = new THREE.InstancedMesh(geometry, material(), list.length);
    list.forEach((m, k) => mesh.setMatrixAt(k, m));
    mesh.computeBoundingSphere();
    mesh.receiveShadow = true;
    mesh.name = `shells-${i}`;
    scene.add(mesh);
  });
  return { obstacles, displayRocks, crowns };
}

/** Low plants: sea purslane (Sesuvium) in red mats on the field's edge and the top of the beach, and Tiquilia tufts out on the lava. */
export function beachPlants(open: (x: number, z: number) => boolean): PlantPlacement[] {
  const rand = rng(SEED + 9);
  const out: PlantPlacement[] = [];
  const range = (a: number, b: number) => a + (b - a) * rand();
  const ok = (x: number, z: number) =>
    Math.abs(x) < EDGE && Math.abs(z) < EDGE && terrainHeight(x, z) > WATER_Y + 0.02 && open(x, z) && KEEP.every((k) => Math.hypot(x - k.x, z - k.z) > k.r * 0.8) &&
    out.every((p) => Math.hypot(p.x - x, p.z - z) > 0.03);
  // Sesuvium in clumps along the top of the beach where it meets the lava.
  for (let c = 0; c < 22; c++) {
    const cx = range(-4.2, 4.6);
    const cz = fieldZ(cx) + range(-0.25, 0.5);
    for (let j = 0; j < 7; j++) {
      const a = range(0, 2 * Math.PI);
      const d = 0.12 * Math.sqrt(rand());
      const x = cx + Math.cos(a) * d;
      const z = cz + Math.sin(a) * d;
      if (ok(x, z)) out.push({ kind: 'sesuvium', x, z, yaw: range(0, 2 * Math.PI), scale: range(0.7, 1.15) });
    }
  }
  for (let i = 0, n = 0; i < 2000 && n < 40; i++) {
    const x = range(-5, 5);
    const z = range(0.8, 5);
    if (beachLava(x, z) < 0.8 || !ok(x, z)) continue;
    out.push({ kind: 'tiquilia', x, z, yaw: range(0, 2 * Math.PI), scale: range(0.7, 1.1) });
    n++;
  }
  return out;
}

/** The share of the waterline sites kept along the rock's edge to the sea and round the start reef: a sparse fringe, so a meal means diving (the tide pools keep all theirs). */
const EDGE_KEEP = 0.25;

/** A fixed pseudo-random number in [0, 1) for a spot. */
function spotHash(x: number, z: number): number {
  const h = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return h - Math.floor(h);
}

/**
 * Where the beach's algae grow: the island's sea lettuce and red turf, on the lava where it runs
 * into the water (the west shore, the point, round the tide pools and the reef the lizard comes in
 * on), in the splash zone just above the water, the way marine iguanas graze the exposed intertidal
 * rock at low tide. Round the tide pools they're thick; along the edge to the sea and round the
 * start reef only a sparse fringe (`EDGE_KEEP`), so a proper meal means diving.
 */
export function beachAlgaeSites(): { first: AlgaePlacement[]; spare: AlgaePlacement[] } {
  const rand = rng(SEED + 13);
  const first: AlgaePlacement[] = [];
  const spare: AlgaePlacement[] = [];
  const taken: THREE.Vector3[] = [];
  const e = 0.01;
  // `keep`: the share of sites kept, by a hash of the spot (no random numbers, so the rest stay put).
  const onLava = (x: number, z: number, keep = 1) => {
    const y = terrainHeight(x, z);
    const depth = WATER_Y - y;
    if (depth < -0.016 || depth > 0.06 || beachLava(x, z) < 0.3) return;
    const position = new THREE.Vector3(x, y - 0.001, z);
    if (taken.some((p) => p.distanceToSquared(position) < 0.04 * 0.04)) return;
    taken.push(position);
    if (spotHash(x, z) >= keep) return;
    const n = new THREE.Vector3(terrainHeight(x - e, z) - terrainHeight(x + e, z), 2 * e, terrainHeight(x, z - e) - terrainHeight(x, z + e)).normalize();
    (rand() < 0.55 ? first : spare).push(algaeSite((r) => (r < 0.55 ? 'red' : 'green'), position, n, rand));
  };
  for (let i = 0; i < 2000; i++) {
    const z = range(-4.8, 1.5);
    onLava(westX(z) + range(-0.3, 0.12), z, EDGE_KEEP);
  }
  for (let i = 0; i < 2000; i++) {
    const z = range(-4.8, 0);
    onLava(pointX(z) + range(-0.12, 0.3), z, EDGE_KEEP);
  }
  for (const pool of TIDE_POOLS)
    for (let i = 0; i < 150; i++) {
      const a = rand() * 2 * Math.PI;
      const d = pool.r * range(0.4, 1.15);
      onLava(pool.x + Math.cos(a) * d, pool.z + Math.sin(a) * d);
    }
  for (let i = 0; i < 400; i++) {
    const a = rand() * 2 * Math.PI;
    const d = START.r + range(-0.12, 0.14);
    onLava(START.x + Math.cos(a) * d, START.z + Math.sin(a) * d, EDGE_KEEP);
  }

  // Under the water, out of reach from the rock: the drowned reef knobs' tops and the shore ledges'
  // sides as they drop off. Most of the beach's algae, so a proper meal means diving for it. Their
  // own random numbers, so the sites above are where they always were.
  const deep = rng(SEED + 14);
  const under = (x: number, z: number) => {
    const y = terrainHeight(x, z);
    const depth = WATER_Y - y;
    if (depth < 0.065 || depth > 0.2 || beachLava(x, z) < 0.5) return;
    const position = new THREE.Vector3(x, y - 0.001, z);
    if (taken.some((p) => p.distanceToSquared(position) < 0.035 * 0.035)) return;
    taken.push(position);
    const n = new THREE.Vector3(terrainHeight(x - e, z) - terrainHeight(x + e, z), 2 * e, terrainHeight(x, z - e) - terrainHeight(x, z + e)).normalize();
    if (n.y < 0.5) return;
    // Sea lettuce mostly, deeper down; some red turf.
    (deep() < 0.6 ? first : spare).push(algaeSite((r) => (r < 0.3 ? 'red' : 'green'), position, n, deep));
  };
  const span = (a: number, b: number) => a + (b - a) * deep();
  for (const reef of REEFS.slice(1))
    for (let i = 0; i < 120; i++) {
      const a = deep() * 2 * Math.PI;
      const d = (reef.r + 0.05) * Math.sqrt(deep());
      under(reef.x + Math.cos(a) * d, reef.z + Math.sin(a) * d);
    }
  for (let i = 0; i < 600; i++) {
    const z = span(-5.5, shoreZ(westX(-3)) - 0.9);
    under(westX(z) + span(0, 0.6), z);
  }
  for (let i = 0; i < 600; i++) {
    const z = span(-5.5, -3.2);
    under(pointX(z) + span(-0.6, 0), z);
  }
  return { first, spare };

  function range(a: number, b: number) {
    return a + (b - a) * rand();
  }
}

/** Sea lion bodies are solid animals (`ANIMAL_GROUP`, like every creature's `SolidBody`): the lizard runs into them and can climb on. */
export const SEA_LION_GROUPS = (ANIMAL_GROUP << 16) | 0xffff;
