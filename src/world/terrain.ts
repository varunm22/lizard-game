import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { toonGradient } from '../render/toon';
import { ridgedNoise, smoothstep, valueNoise } from './noise';
import { forestCover, lavaCover, sandCover, shoreDistance } from './layout';
import { carveShore, lavaRelief, WATER_Y } from './shore';
import { LEVEL } from '../level';
import { duneColour, duneHeight } from '../dunes/layout';
import { lagoonColour, lagoonHeight, lagoonLava } from '../lagoon/layout';
import { tunnelsColour, tunnelsHeight } from '../tunnels/layout';
import { beachColour, beachHeight } from '../beach/layout';
import { lavaCells, pahoe, pahoehoe } from './basalt';
import { causticGround } from './seaLight';
import { rippleAttribute, rippleSand } from '../dunes/sandShader';
import { lavaGround } from '../render/lavaDetail';
import { litterGround } from '../render/litterDetail';
import { CRACK, crackCut, crackHalf, crackX } from '../island/crack';
import { basinDip, basinFloor, basinGap } from '../island/basin';

/**
 * Side of the walkable square (m). The physics heightfield covers exactly this. The nesting dunes,
 * the mangrove lagoon and the lava tunnels are longer crossings than the island, on bigger squares.
 */
export const TERRAIN_SIZE = LEVEL === 'dunes' ? 14 : LEVEL === 'lagoon' || LEVEL === 'beach' ? 12 : LEVEL === 'tunnels' ? 10 : 8;
/** Cells per side of the physics heightfield: 8 m / 256 = ~3 cm, a sixth of a lizard (the same on the bigger squares). */
const CELLS = LEVEL === 'dunes' ? 448 : LEVEL === 'lagoon' || LEVEL === 'beach' ? 384 : LEVEL === 'tunnels' ? 320 : 256;
/**
 * The drawn ground extends past the walkable square so the island's rim fades into the fog. Outside
 * the square it is drawn coarser (OUTER_CELL m), since only the fog-faded distance is out there.
 */
const VISUAL_SIZE = LEVEL === 'dunes' ? 26 : LEVEL === 'lagoon' || LEVEL === 'beach' ? 22 : LEVEL === 'tunnels' ? 34 : 18;
const OUTER_CELL = 0.125;
/** Collision group bit carried by the invisible edge walls, so the camera can see past them. */
export const EDGE_WALL_GROUP = 0x0002;
/** Collision group bit carried by plant stems: they block the body but aren't ground to stand on. */
export const PLANT_STEM_GROUP = 0x0004;
/** Query filter for looking for the surface under or ahead of the lizard: everything but plant stems. */
export const IGNORE_STEMS = (0xffff << 16) | (0xffff & ~PLANT_STEM_GROUP);
/** The other marine iguanas' bodies (src/creatures/iguana.ts): solid, but small animals' rays look past them. */
export const IGUANA_GROUP = 0x0008;
/** The player's body. */
export const PLAYER_GROUP = 0x0010;
/** Lava cactus trunks: solid, but no iguana climbs onto one, and the lizard can't stay on top (src/player/spines.ts). */
export const CACTUS_GROUP = 0x0020;
/**
 * Every other animal's fitted body (src/creatures/solidBody.ts): solid to the lizard, and looked past
 * wherever the iguanas are.
 */
export const ANIMAL_GROUP = 0x0040;
/**
 * The beach's rival males (src/beach/rivals.ts): the lizard and they pass through each other's
 * physics bodies, their drawn bodies meeting and pushing in code (`src/beach/scuffle.ts`) instead.
 */
export const RIVAL_GROUP = 0x0080;
/** Queries that see everything but the other iguanas and animals. */
export const IGNORE_IGUANAS = (0xffff << 16) | (0xffff & ~IGUANA_GROUP & ~RIVAL_GROUP & ~ANIMAL_GROUP);
/** Queries that see everything but the iguanas' bodies, the player's included, and the animals'. */
export const IGNORE_BODIES = (0xffff << 16) | (0xffff & ~IGUANA_GROUP & ~RIVAL_GROUP & ~PLAYER_GROUP & ~ANIMAL_GROUP);
/** Queries that see neither plant stems nor the other iguanas and animals. */
export const IGNORE_STEMS_AND_IGUANAS = IGNORE_STEMS & ~IGUANA_GROUP & ~RIVAL_GROUP & ~ANIMAL_GROUP;
/** Bodies that see past the animals: the other iguanas and hatchlings, on their own errands. */
export const IGNORE_ANIMALS = (0xffff << 16) | (0xffff & ~ANIMAL_GROUP);

/**
 * Ground height (m) at a world position: the island's, or the nesting dunes' (`dunes/layout.ts`), the
 * mangrove lagoon's (`lagoon/layout.ts`), the lava tunnels' lower floor (`tunnels/layout.ts`) or the
 * sea lion beach's (`beach/layout.ts`) on those levels. Everything that stands on or follows the ground reads it from here.
 */
export const terrainHeight: (x: number, z: number) => number =
  LEVEL === 'dunes' ? duneHeight : LEVEL === 'lagoon' ? lagoonHeight : LEVEL === 'tunnels' ? tunnelsHeight : LEVEL === 'beach' ? beachHeight : islandHeight;

/**
 * The island's ground height (m). Layered noise, damped to almost flat in the middle of the
 * clearing so there's an easy play area, rising gently into the forest, rough where it's lava, a
 * bank at the island's inland rim, and the coast carved in.
 */
function islandHeight(x: number, z: number): number {
  return islandGround(x, z) - crackCut(x, z);
}

/**
 * The island's ground before the grieta (`island/crack.ts`) is cut into it. The plants are laid out
 * over this, so the crack leaves every plant's place and random draws as they were.
 */
function islandGround(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const swell = valueNoise(x / 1.3 + 11, z / 1.3 - 4) * 0.05;
  const bumps = valueNoise(x / 0.35 - 7, z / 0.35 + 3) * 0.012;
  const grit = valueNoise(x / 0.09 + 2, z / 0.09 + 9) * 0.003;
  const calm = 0.25 + 0.75 * smoothstep(0.35, 1.1, r);
  const forest = forestCover(x, z);
  const roots = forest * (0.05 + valueNoise(x / 0.5 + 1, z / 0.5 + 6, 3) * 0.02);
  const lava = lavaCover(x, z) * lavaRelief(x, z, 0.02);
  // The inland rim rises out of the fog; the coast doesn't, the sea runs on past the edge.
  const inland = smoothstep(-0.6, -1.5, shoreDistance(x, z));
  const t = Math.max(0, -x - 3.3, (Math.abs(z) - 3.4) * inland);
  // (Except a gap in the west bank, past the lava crack, where it opens on the mangrove lagoon, `island/basin.ts`.)
  const bank = (t < 1 ? 0.3 * t * t : 0.3 + 0.6 * (t - 1)) * (1 - 0.85 * basinGap(z));
  const land = Math.max(WATER_Y + 0.01, (swell + bumps) * calm + grit + roots + lava + bank);
  const ground = carveShore(x, z, land);
  // Out past the west wall, the bank drops into the mangrove lagoon (`island/basin.ts`).
  const dip = basinDip(x, z);
  return dip > 0 ? ground + (basinFloor(x, z) - ground) * dip : ground;
}

/** Ground height for laying out the island's plants: the ground as it was before the crack. */
export const plantingHeight: (x: number, z: number) => number = LEVEL === 'island' ? islandGround : terrainHeight;

/** Approximate surface normal from the height function, for colouring. */
function slopeAt(x: number, z: number): number {
  const e = 0.02;
  const dx = (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e);
  const dz = (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
  return Math.hypot(dx, dz);
}

/** Dry-season grass and red-brown volcanic soil in the clearing. */
const GRASS = new THREE.Color(0xa7ae62);
const DRY = new THREE.Color(0x8f9a50);
const SOIL = new THREE.Color(0x8d6b4b);
/** Leaf litter and moss under the trees. */
const LITTER = new THREE.Color(0x5e4b35);
const FOREST_MOSS = new THREE.Color(0x5a7834);
const DRY_LEAVES = new THREE.Color(0x7d6446);
const DAMP_SOIL = new THREE.Color(0x3f3226);
/** Pale coral sand, darker where the waves wet it. */
const SAND = new THREE.Color(0xe6d8b2);
const WET_SAND = new THREE.Color(0xbba881);
/** The lagoon's mud past the west wall. */
const MUD = new THREE.Color(0x4a3e2c);
/** Black lava, lighter on its weathered crests and darkest wet. */
const LAVA = new THREE.Color(0x353130);
const LAVA_CREST = new THREE.Color(0x544c46);
const LAVA_WET = new THREE.Color(0x222020);
const LAVA_GREY = new THREE.Color(0x4a4846);
const LAVA_RUST = new THREE.Color(0x4a3a31);
const LAVA_SEAM = new THREE.Color(0x151415);

/** Colour of the island's ground at (x, z), height y, into `c`. */
function islandColour(x: number, z: number, y: number, c: THREE.Color) {
  // Clearing: grass with drier patches, bare soil where the noise says so or the ground gets steep.
  const patch = valueNoise(x / 0.5 + 31, z / 0.5 - 17);
  c.copy(GRASS).lerp(DRY, smoothstep(-0.2, 0.5, valueNoise(x / 0.8 - 5, z / 0.8 + 21)));
  c.lerp(SOIL, Math.max(smoothstep(0.25, 0.6, patch), smoothstep(0.35, 0.8, slopeAt(x, z))));
  const forest = forestCover(x, z);
  if (forest > 0) {
    // Leaf litter over dark soil, mottled at two scales: drifts of paler dry leaves, damp dark
    // hollows, and only small cushions of moss (the moss rings round trunks, rocks and logs are
    // coloured in by `forestFloor.ts`). Ragged into the grass at the forest's edge.
    const drift = valueNoise(x / 0.6 + 7, z / 0.6 - 3, 31);
    const fine = valueNoise(x / 0.13 - 4, z / 0.13 + 8, 32);
    tmp.copy(LITTER).lerp(DRY_LEAVES, smoothstep(0.0, 0.6, drift + 0.3 * fine)).lerp(DAMP_SOIL, smoothstep(0.1, 0.6, -drift + 0.4 * fine));
    tmp.lerp(FOREST_MOSS, 0.75 * smoothstep(0.45, 0.75, valueNoise(x / 0.2 + 13, z / 0.2 - 5, 35)));
    c.lerp(tmp, smoothstep(0.05, 0.6, forest + 0.25 * fine));
  }
  // Wave-wetted in a band at the waterline; further down, the water itself does the tinting.
  const wet = smoothstep(WATER_Y + 0.008, WATER_Y + 0.001, y) * smoothstep(WATER_Y - 0.04, WATER_Y - 0.01, y);
  const sand = sandCover(x, z);
  if (sand > 0) c.lerp(tmp.copy(SAND).lerp(WET_SAND, wet), sand);
  const lava = lavaCover(x, z);
  if (lava > 0) {
    // Pahoehoe in its lobes (colour only: the ground's shape is the tests' footing): each lobe its
    // own shade, fresh black, weathered grey or rusty, ropy crests catching the light, dark seams
    // between lobes, vesicles pitting the skin.
    pahoehoe(x, z, 0);
    const { seam, rope } = pahoe;
    const lobe = lavaCells(x, z, 0.42, 61, 0.4);
    tmp.copy(LAVA).lerp(LAVA_GREY, smoothstep(-0.2, 0.8, lobe.id) * 0.6).lerp(LAVA_RUST, smoothstep(0.4, 0.9, valueNoise(x / 0.7 - 3, z / 0.7 + 2, 57)) * 0.5);
    const crest = smoothstep(0.7, 0.95, ridgedNoise(x / 0.22 + 3, z / 0.22 - 8, 11));
    tmp.lerp(LAVA_CREST, Math.max(0.6 * crest, 0.5 * rope + 0.2 * smoothstep(0.5, 0.1, lobe.d)));
    const pit = smoothstep(0.35, 0.8, valueNoise(x / 0.04 + 9, z / 0.04 - 2, 33));
    tmp.lerp(LAVA_SEAM, Math.max(0.85 * seam, 0.4 * pit)).lerp(LAVA_WET, wet);
    c.lerp(tmp, lava);
  }
  const dip = basinDip(x, z);
  if (dip > 0) c.lerp(MUD, smoothstep(0.1, 0.6, dip));
  // The crack: bare dark basalt along its lips, down its sheer walls and on its floor, darkest at the bottom.
  const lip = Math.abs(x - crackX(z)) - crackHalf(z);
  if (lip < 0.12) {
    const cut = crackCut(x, z);
    const rough = smoothstep(0.35, 0.8, valueNoise(x / 0.05 + 9, z / 0.05 - 2, 33));
    tmp.copy(LAVA_CREST).lerp(LAVA, 0.5 * rough).lerp(LAVA_WET, smoothstep(0, CRACK.depth * 0.7, cut));
    c.lerp(tmp, smoothstep(0.12 + 0.04 * valueNoise(x / 0.1, z / 0.1, 34), 0.02, lip));
  }
}
const tmp = new THREE.Color();
const groundColour =
  LEVEL === 'dunes' ? duneColour : LEVEL === 'lagoon' ? lagoonColour : LEVEL === 'tunnels' ? tunnelsColour : LEVEL === 'beach' ? beachColour : islandColour;

/** A grid of ground vertices `cells` across a square of side `size` centred on the origin; `skip(x, z)` drops a cell. */
function groundGrid(size: number, cells: number, skip?: (x: number, z: number) => boolean) {
  const n = cells + 1;
  const positions = new Float32Array(n * n * 3);
  const colors = new Float32Array(n * n * 3);
  const c = new THREE.Color();
  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      const x = (ix / cells - 0.5) * size;
      const z = (iz / cells - 0.5) * size;
      const y = terrainHeight(x, z);
      const i = iz * n + ix;
      positions.set([x, y, z], i * 3);
      groundColour(x, z, y, c);
      c.toArray(colors, i * 3);
    }
  }
  const index: number[] = [];
  for (let iz = 0; iz < cells; iz++) {
    for (let ix = 0; ix < cells; ix++) {
      const step = size / cells;
      if (skip?.((ix + 0.5) * step - size / 2, (iz + 0.5) * step - size / 2)) continue;
      const a = iz * n + ix;
      // Same diagonal as PlaneGeometry, which the physics heightfield matches.
      index.push(a, a + n, a + 1, a + n, a + n + 1, a + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  if (LEVEL === 'dunes') rippleAttribute(geo);
  if (LAVA_AT) {
    // How much of each vertex is bare pahoehoe, for its ropes and seams drawn per pixel (`lavaGround`).
    const lava = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) lava[i] = LAVA_AT(positions[i * 3], positions[i * 3 + 2]);
    geo.setAttribute('aLava', new THREE.BufferAttribute(lava, 1));
  }
  if (LEVEL === 'island') {
    // How much of each vertex is forest floor, for the leaf litter drawn per pixel (`litterGround`).
    const litter = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) litter[i] = islandLitter(positions[i * 3], positions[i * 3 + 2]);
    geo.setAttribute('aLitter', new THREE.BufferAttribute(litter, 1));
  }
  return geo;
}

/** The physics heightfield's samples, column-major as Rapier takes them; null until the terrain is built. */
let grid: Float32Array | null = null;
/** Handle of the heightfield's collider; null until the terrain is built. */
export let groundCollider: number | null = null;

/**
 * Height of the ground as built (the triangles of the mesh and heightfield, not the curve they're
 * sampled from) at (x, z), or null off the walkable square. The heightfield has no inside, so a ray
 * that starts under it misses and a shape sunk into it doesn't overlap it; this tells those apart.
 */
export function groundHeight(x: number, z: number): number | null {
  const u = (x / TERRAIN_SIZE + 0.5) * CELLS;
  const v = (z / TERRAIN_SIZE + 0.5) * CELLS;
  if (!grid || !(u >= 0 && v >= 0 && u < CELLS && v < CELLS)) return null;
  const ix = Math.floor(u);
  const iz = Math.floor(v);
  const fu = u - ix;
  const fv = v - iz;
  const at = (i: number, j: number) => grid![i * (CELLS + 1) + j];
  const right = at(ix + 1, iz);
  const down = at(ix, iz + 1);
  if (fu + fv <= 1) {
    const a = at(ix, iz);
    return a + (right - a) * fu + (down - a) * fv;
  }
  const b = at(ix + 1, iz + 1);
  return b + (down - b) * (1 - fu) + (right - b) * (1 - fv);
}

/** How much of the island's ground at (x, z) is littered forest floor: under the trees, but not on lava, sand, the crack or the lagoon's mud. */
function islandLitter(x: number, z: number): number {
  const lip = Math.abs(x - crackX(z)) - crackHalf(z);
  return forestCover(x, z) * (1 - lavaCover(x, z)) * (1 - sandCover(x, z)) * smoothstep(0.03, 0.12, lip) * (1 - smoothstep(0.05, 0.3, basinDip(x, z)));
}

/** Where the ground is bare pahoehoe (0 to 1), on the stages whose lava gets its detail per pixel. */
const LAVA_AT = LEVEL === 'island' ? lavaCover : LEVEL === 'lagoon' ? lagoonLava : null;

/** Build the toon-shaded ground mesh and its Rapier heightfield collider, plus walls at the edge. */
export function buildTerrain(scene: THREE.Scene, world: RAPIER.World) {
  // Underground the light is baked into the ground's colours (`tunnels/layout.ts`). Outside the tunnels'
  // square only the sea side is ever seen, from the cove: the lava field to the north isn't drawn.
  const material =
    LEVEL === 'tunnels'
      ? new THREE.MeshBasicMaterial({ vertexColors: true })
      : new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() });
  if (LEVEL === 'dunes') rippleSand(material as THREE.MeshToonMaterial);
  if (LAVA_AT) lavaGround(material, WATER_Y);
  if (LEVEL === 'island') litterGround(material);
  // The beach's sea throws caustics on the sand under it.
  if (LEVEL === 'beach') causticGround(material as THREE.MeshToonMaterial);
  const inner = new THREE.Mesh(groundGrid(TERRAIN_SIZE, CELLS), material);
  const half = TERRAIN_SIZE / 2;
  const outer =
    VISUAL_SIZE > TERRAIN_SIZE &&
    new THREE.Mesh(
      groundGrid(VISUAL_SIZE, Math.round(VISUAL_SIZE / OUTER_CELL), (x, z) => (Math.abs(x) < half && Math.abs(z) < half) || (LEVEL === 'tunnels' && z < 2.5)),
      // The tunnels' fog is the dark of the tubes: the world outside, seen from in there, stays in daylight.
      LEVEL === 'tunnels' ? Object.assign(material.clone(), { fog: false }) : material,
    );
  const mesh = new THREE.Group();
  for (const m of outer ? [inner, outer] : [inner]) {
    m.receiveShadow = true;
    mesh.add(m);
  }
  mesh.name = 'terrain';
  scene.add(mesh);
  // Rapier's heightfield is a column-major (nrows+1) x (ncols+1) matrix: rows run along z, columns
  // along x, so the sample at grid (ix, iz) lives at index ix * (CELLS + 1) + iz.
  const heights = new Float32Array((CELLS + 1) * (CELLS + 1));
  for (let ix = 0; ix <= CELLS; ix++) {
    for (let iz = 0; iz <= CELLS; iz++) {
      const x = (ix / CELLS - 0.5) * TERRAIN_SIZE;
      const z = (iz / CELLS - 0.5) * TERRAIN_SIZE;
      heights[ix * (CELLS + 1) + iz] = terrainHeight(x, z);
    }
  }
  grid = heights;
  groundCollider = world.createCollider(
    RAPIER.ColliderDesc.heightfield(CELLS, CELLS, heights, { x: TERRAIN_SIZE, y: 1, z: TERRAIN_SIZE }).setFriction(1),
  ).handle;

  // Invisible walls just inside the heightfield's edge so nothing walks off the world.
  const wall = half - 0.1;
  for (const [x, z, hx, hz] of [
    [wall, 0, 0.05, wall],
    [-wall, 0, 0.05, wall],
    [0, wall, wall, 0.05],
    [0, -wall, wall, 0.05],
  ]) {
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, 2, hz)
        .setTranslation(x + Math.sign(x) * 0.05, 1, z + Math.sign(z) * 0.05)
        .setCollisionGroups((EDGE_WALL_GROUP << 16) | 0xffff),
    );
  }

  return mesh;
}
