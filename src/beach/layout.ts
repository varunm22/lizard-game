import * as THREE from 'three';
import { ridgedNoise, smoothstep, valueNoise } from '../world/noise';
import { lavaCells } from '../world/basalt';
import { lavaRelief, WATER_Y } from '../world/shore';

/**
 * The sea lion beach (`?level=beach`), the last stage: the outer islet seen from the lava tunnels'
 * cove, laid out like the beaches of Española (Gardner Bay, Punta Suárez): a 12 m square with a
 * white coral-sand beach between black lava, sea lions hauled out along it, and behind it a low
 * lava field where the adult males hold their display rocks in the breeding season. The lizard,
 * grown now and in its red-and-turquoise breeding colours, comes in from the sea to the north.
 *
 * North to south: open sea, a lava reef awash where the lizard starts; the beach, its waterline
 * patrolled by a sea lion bull, the cows and pups lying above it; the lek on the lava field behind,
 * with three display rocks; the females basking at its back. West, a rocky lava shore; east, a lava
 * point running out into the sea, with tide pools, where the penguins and flightless cormorants stand.
 */

/** Inside this (m, either way from the middle in x and z) animals and props keep off the walls. */
export const BEACH_EDGE = 5.8;
const W = WATER_Y;

/** Where the lizard starts: on a lava reef just awash off the beach, looking south at the islet. */
export const START = { x: -2.6, z: -4.55, yaw: 0.1, r: 0.33 };

/** z of the waterline (m) at x along the beach: a gentle curve with a few slow bends. */
export function shoreZ(x: number): number {
  return -2.45 + 0.22 * Math.sin(0.55 * x + 1.1) + 0.08 * Math.sin(1.7 * x - 0.4);
}

/** x of the lava point's west edge (m) at z: it runs north into the sea, ending at z = POINT_TIP. */
export function pointX(z: number): number {
  return 2.55 + 0.18 * Math.sin(1.3 * z + 0.4) + 0.08 * Math.sin(3.1 * z);
}
export const POINT_TIP = -4.7;
/** x of the rocky west shore's edge (m) at z: lava west of it. */
export function westX(z: number): number {
  return -4.25 + 0.2 * Math.sin(0.9 * z - 0.5) + 0.08 * Math.sin(2.3 * z + 1);
}
/** z where the lava field begins behind the beach (m) at x. */
export function fieldZ(x: number): number {
  return 0.25 + 0.2 * Math.sin(0.8 * x + 2.0) + 0.07 * Math.sin(2.6 * x);
}

/**
 * The display rocks: low lava outcrops on the field, each held by a rival male at the start. `r`
 * is the top's radius (m) and `top` its height above the field; the controller climbs 7.5 cm, so
 * they're low enough to climb straight onto. 0 is a young male's, 1 a big old male's, 2 a seasoned one's.
 * They run west to east in the order to take them on (the user's ask 2026-12-19): the young male's
 * nearest where the lizard comes ashore, the seasoned one's next, and the old male's at the east end,
 * on the field's very edge, right above a clear lane down to the bull's sand (between the cows).
 */
/**
 * The lek's display rocks. Each is cut off in a flat top out to `flat` of its radius: up on it,
 * inside that, counts as on top. The young male's is roomiest; the old male's barely fits him.
 */
export const DISPLAY_ROCKS = [
  { x: -2.55, z: 1.15, r: 0.19, top: 0.05, yaw: -2.6, flat: 0.7 },
  { x: 1.2, z: 0.6, r: 0.22, top: 0.055, yaw: 3.0, flat: 0.55 },
  { x: -0.75, z: 1.65, r: 0.18, top: 0.05, yaw: 2.9, flat: 0.6 },
] as const;
/** Where a beaten rival goes to sulk, one per rock: out on the edge of the field. */
export const SULK_SPOTS = [
  { x: -3.6, z: 2.6 },
  { x: 2.9, z: 2.9 },
  { x: -1.4, z: 3.4 },
] as const;
/** Each display rock's flat top as built (`buildBeachProps`): its outline (x, z), corner by corner. */
export const DISPLAY_TOPS: ({ x: number; z: number }[] | null)[] = DISPLAY_ROCKS.map(() => null);

/** Where the females bask together behind the old male's rock. */
export const FEMALE_SPOTS = [
  { x: 0.95, z: 2.15, yaw: 1.4 },
  { x: 1.45, z: 2.35, yaw: 1.2 },
  { x: 1.9, z: 2.05, yaw: 1.7 },
] as const;

/** The bull's beat: he swims to and fro along the beach this far off the waterline (m), where it's deep enough to dive and play (about 17 cm), between these x. */
export const BULL_BEAT = { x0: -3.8, x1: 2.0, off: 1.2 };
/** His stretch of shore: the beach within this far above the waterline, between the beat's ends. */
export const BULL_STRETCH = 1.5;

/** The cows' and pups' places on the beach above the bull's beat: where each lies and which way. */
export const COWS = [
  { x: -3.1, z: -1.2, yaw: 2.2, lift: 0 },
  { x: -2.0, z: -0.65, yaw: -2.6, lift: 1 },
  { x: -0.45, z: -1.05, yaw: 1.3, lift: 0 },
  { x: 0.45, z: -0.55, yaw: -1.9, lift: 0.4 },
  { x: 1.7, z: -1.3, yaw: 2.8, lift: 0 },
] as const;
export const PUPS = [
  { x: -2.35, z: -1.05, yaw: 0.6, mother: 1 },
  { x: -0.05, z: -0.6, yaw: -2.2, mother: 2 },
  { x: 2.1, z: -1.0, yaw: 1.9, mother: 4 },
] as const;

/** Where the penguins stand on the point, and the loops the swimmers follow off it, in open water clear of the point's lava (tests/beach.spec.ts checks). */
export const PENGUIN_ROCKS = [
  { x: 3.25, z: -3.9, yaw: -2.6 },
  { x: 3.55, z: -3.45, yaw: -1.9 },
] as const;
export const SWIM_LOOPS = [
  { x: 1.45, z: -4.2, rx: 1.05, rz: 0.55 },
  { x: 0.0, z: -3.75, rx: 2.1, rz: 0.45 },
] as const;
/** The cormorants' rocks on the point: one dries its wings, the other comes and goes from the sea. */
export const CORMORANT_ROCKS = [
  { x: 3.0, z: -3.05, yaw: -2.3 },
  { x: 2.85, z: -4.25, yaw: -3.0 },
] as const;

/** Tide pools in the lava of the point and the west shore: (x, z, r, depth). */
export const TIDE_POOLS = [
  { x: 3.6, z: -2.6, r: 0.22, d: 0.05 },
  { x: 3.15, z: -2.0, r: 0.16, d: 0.04 },
  { x: -4.7, z: -1.4, r: 0.2, d: 0.05 },
] as const;

/**
 * Reef lava in the sea: the start reef, just awash, and drowned knobs further out, their tops 7 to
 * 13 cm under the water, where most of the algae grow (`beachAlgaeSites`): the lizard dives to eat.
 * The knobs keep clear of the bull's beat and the penguins' loops.
 */
export const REEFS = [
  { x: START.x, z: START.z, r: 0.4, top: W + 0.018 },
  { x: -0.9, z: -5.1, r: 0.35, top: W - 0.09 },
  { x: 0.9, z: -3.6, r: 0.25, top: W - 0.11 },
  { x: -1.8, z: -5.3, r: 0.3, top: W - 0.1 },
  { x: -3.6, z: -5.05, r: 0.32, top: W - 0.08 },
  { x: -3.55, z: -4.35, r: 0.18, top: W - 0.12 },
  { x: 0.35, z: -5.3, r: 0.3, top: W - 0.12 },
  { x: -0.25, z: -4.65, r: 0.2, top: W - 0.13 },
  { x: 1.6, z: -5.3, r: 0.26, top: W - 0.09 },
] as const;

/** How far a reef's talus flanks run out past its top before reaching the sea floor (m). */
const REEF_SKIRT = 0.5;

/** Distance from a reef's middle, its outline wandering so the talus spreads unevenly (m). */
function reefDistance(x: number, z: number, r: { x: number; z: number }): number {
  return Math.hypot(x - r.x, z - r.z) + 0.22 * (valueNoise(x / 0.3 + 3, z / 0.3 - 8, 73) - 0.5);
}

/** How far below the surface the open sea floor lies (m). */
const SEA_FLOOR = 0.34;

/** Bare black lava at (x, z), 0 to 1: the west shore, the point, the field and the reefs. */
export function beachLava(x: number, z: number): number {
  const ragged = valueNoise(x / 0.2 + 5, z / 0.2 - 2, 71) * 0.07;
  const west = smoothstep(0.03, -0.05, x - westX(z) + ragged);
  const point = smoothstep(-0.03, 0.05, x - pointX(z) + ragged) * smoothstep(POINT_TIP - 0.05, POINT_TIP + 0.15, z + ragged * 0.5);
  const field = smoothstep(-0.05, 0.08, z - fieldZ(x) + ragged);
  let lava = Math.max(west, point, field);
  for (const r of REEFS) lava = Math.max(lava, smoothstep(0.03, -0.04, reefDistance(x, z, r) - r.r - REEF_SKIRT));
  return lava;
}

/**
 * Old wallows up the beach: where sea lions have lain and shuffled, the sand is dished into shallow
 * body-long hollows with a low rim of the sand pushed out (`WALLOWS`: centre, half-length, yaw).
 * None under the cows and pups lying now: they lie as they always have.
 */
export const WALLOWS = (() => {
  const out: { x: number; z: number; len: number; yaw: number }[] = [];
  let seed = 4021;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < 400 && out.length < 16; i++) {
    const x = BULL_BEAT.x0 + 0.1 + rand() * (BULL_BEAT.x1 - BULL_BEAT.x0 + 0.3);
    const z = shoreZ(x) + 0.7 + rand() * (fieldZ(x) - shoreZ(x) - 1.0);
    const len = 0.1 + 0.08 * rand();
    if ([...COWS, ...PUPS].some((c) => Math.hypot(c.x - x, c.z - z) < 0.42 + len)) continue;
    if (out.some((w) => Math.hypot(w.x - x, w.z - z) < w.len + len + 0.05)) continue;
    out.push({ x, z, len, yaw: rand() * Math.PI });
  }
  return out;
})();

/** How much the wallows dish the sand at (x, z) (m, negative down; the rims up). */
function wallows(x: number, z: number): number {
  let h = 0;
  for (const w of WALLOWS) {
    const dx = x - w.x;
    const dz = z - w.z;
    if (Math.abs(dx) > w.len * 1.5 || Math.abs(dz) > w.len * 1.5) continue;
    const c = Math.cos(w.yaw);
    const sn = Math.sin(w.yaw);
    const a = (dx * c + dz * sn) / w.len;
    const b = (-dx * sn + dz * c) / (w.len * 0.55);
    const d = Math.hypot(a, b);
    h += -0.008 * smoothstep(1, 0.2, d) + 0.0025 * smoothstep(0.85, 1.05, d) * smoothstep(1.45, 1.1, d);
  }
  return h;
}

/** Sand under and above the water: the beach, and the sea floor off it. */
function sandHeight(x: number, z: number): number {
  const s = z - shoreZ(x);
  const ripples = valueNoise(x / 0.35, z / 0.35, 72) * 0.004;
  if (s > 0) {
    // The beach rises from the waterline in a gentle berm, then levels off toward the field.
    const rise = 0.075 * Math.pow(Math.min(s, 2.6) / 2.6, 0.75) + 0.012 * smoothstep(0.4, 1.2, s) * valueNoise(x / 0.9, z / 0.9, 73);
    // Hauled-out sea lions' furrows are pressed a little into the sand.
    return W + 0.004 + rise + ripples + wallows(x, z) * smoothstep(0.4, 0.7, s) - 0.002 * furrows(x, z);
  }
  const out = -s;
  // Under water the swell combs the sand into ripples running along the shore.
  const ripple = 0.0018 * Math.sin((out + 0.05 * valueNoise(x / 0.5, z / 0.5, 86)) * ((2 * Math.PI) / 0.09)) * smoothstep(0.15, 0.6, out) * smoothstep(3, 2, out);
  return ripple + W - 0.035 * smoothstep(0, 0.35, out) - (SEA_FLOOR - 0.035) * smoothstep(0.5, 2.0, out) + ripples + 0.02 * valueNoise(x / 0.8 + 3, z / 0.8, 74) * smoothstep(1, 2, out);
}

/** Española's lava is old, jointed basalt: it has cracked into blocks and slabs a hand or two across (about the lizard's length here), each tilted a little its own way, with joints between them, and weathered rough (`lavaCells`). */
const joints = lavaCells;

/** How much of the jointed-block detail to keep at (x, z): all of it in play, fading off past the walls where the ground is coarse. */
const detail = (x: number, z: number) => smoothstep(6.6, 5.8, Math.max(Math.abs(x), Math.abs(z)));

/**
 * The blocks' relief (m) over the lava: each block a slab standing up to 2.2 cm proud, sloping down
 * at its sides into the joints round it (so the ground stays one continuous surface), with smaller
 * fractures across the big blocks and the rough skin of the rock over all.
 */
export function lavaBlocks(x: number, z: number): number {
  const k = detail(x, z);
  if (k <= 0) return 0;
  const big = { ...joints(x, z, 0.24, 81, 1.3) };
  const slab = (0.006 + 0.016 * big.rise) * smoothstep(0, 0.07, big.edge);
  const small = joints(x + 0.37, z - 0.21, 0.1, 85, 1.3);
  const crack = 0.004 * smoothstep(0.1, 0, small.edge) * smoothstep(0.05, 0.12, big.edge);
  return k * (slab - crack + 0.003 * small.rise * smoothstep(0, 0.2, small.edge));
}

/** The lava's own surface: low and ragged on the shores and the point, rising across the field. */
function lavaHeight(x: number, z: number): number {
  const relief = lavaRelief(x, z, 0.008) + lavaBlocks(x, z);
  const tumuli = 0.025 * smoothstep(0.35, 0.8, valueNoise(x / 0.8 + 3, z / 0.8 + 1, 75));
  // The field: from the top of the beach it climbs gently south, a few low tumuli on it.
  const inField = z - fieldZ(x);
  const field = W + 0.085 + 0.02 * smoothstep(0, 0.3, inField) + 0.07 * smoothstep(0.3, 4.2, inField) + tumuli * smoothstep(0.3, 1, inField);
  // The shores: a low ledge a few centimetres proud of the water, dropping off steeply into it.
  const shore = W + 0.03 + relief + 0.03 * smoothstep(0.3, 0.8, valueNoise(x / 0.5 - 2, z / 0.5 + 6, 76));
  return Math.max(field + relief, shore);
}

/** How far from the water's edge of lava at (x, z) is (m, rough): where the ledge drops away. */
function intoLava(x: number, z: number): number {
  const west = westX(z) - x;
  const point = Math.min(x - pointX(z), z - POINT_TIP);
  return Math.max(west, point);
}

/** Ground height (m) of the sea lion beach at (x, z). */
export function beachHeight(x: number, z: number): number {
  let h = sandHeight(x, z);
  const lava = beachLava(x, z);
  if (lava > 0) {
    let top = lavaHeight(x, z);
    // Off the shore ledges the lava drops steeply into the sea, onto a rough rocky bottom.
    const into = intoLava(x, z);
    if (z < fieldZ(x) && into < 0.6) {
      const ledge = smoothstep(-0.02, 0.12, into);
      const bed = W - 0.08 - (SEA_FLOOR - 0.1) * smoothstep(0, -1.2, into) + lavaRelief(x, z, 0.05);
      top = bed + (top - bed) * ledge;
    }
    for (const r of REEFS) {
      const d = Math.hypot(x - r.x, z - r.z);
      // A reef is a heap of lava, not a column: its flanks fall away in a rough, blocky talus to the sea floor.
      if (d < r.r + REEF_SKIRT + 0.15) {
        const t = smoothstep(r.r - 0.08, r.r + REEF_SKIRT - 0.06, Math.max(d, reefDistance(x, z, r)));
        const drop = (r.top - (W - SEA_FLOOR)) * Math.pow(t, 0.75);
        top = Math.max(top, r.top - drop + lavaRelief(x, z, 0.006 + 0.03 * t) + 0.6 * lavaBlocks(x, z) * (1 - 0.4 * t) - 0.06 * smoothstep(r.r - 0.08, r.r + 0.1, d) * (1 - t));
      }
    }
    h = h + (Math.max(h, top) - h) * lava;
  }
  for (const p of TIDE_POOLS) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < p.r) h = Math.min(h, h + (W - p.d - h) * smoothstep(p.r, p.r * 0.5, d));
  }
  // The south edge: a bank rising out of the fog behind the females.
  const bank = Math.max(0, z - 4.7);
  h += 0.25 * bank * bank + 0.2 * bank;
  return h;
}

/** Water depth at (x, z) over the ground (m), or negative where the ground is above the water. */
export function depthAt(x: number, z: number): number {
  return W - beachHeight(x, z);
}

/** Whether (x, z) is on the bull's stretch: the beach between his beat's ends, from the shallows to `BULL_STRETCH` up the sand. */
export function onBullStretch(x: number, z: number): boolean {
  const s = z - shoreZ(x);
  return x > BULL_BEAT.x0 - 0.3 && x < BULL_BEAT.x1 + 0.3 && s > -0.9 && s < BULL_STRETCH && beachLava(x, z) < 0.5;
}

const SAND = new THREE.Color(0xf1e9d6);
const SAND_SHADE = new THREE.Color(0xe2d6bb);
const WET_SAND = new THREE.Color(0xcabda0);
const BED_SAND = new THREE.Color(0xd9ceb1);
/** Fine dark grains and bits of weed the swash leaves in thin lines along the beach. */
const SWASH = new THREE.Color(0xb9ab8c);
/** Sand churned and printed where the sea lions haul out and drag themselves up the beach. */
const TRACK = new THREE.Color(0xd6c8a8);
/** Grey-black basalt, each block a little different; weathered grey on its tops and edges, darkest in the joints. */
const LAVA = new THREE.Color(0x3b3b3d);
const LAVA_BROWN = new THREE.Color(0x40352f);
const LAVA_CREST = new THREE.Color(0x7a7671);
const LAVA_JOINT = new THREE.Color(0x1b1a1a);
const LAVA_WET = new THREE.Color(0x1f1d1d);
/** Salt crust in the splash zone, grey-white lichen out on the field. */
const SALT = new THREE.Color(0x8f8d88);
const LICHEN = new THREE.Color(0x9a9a8c);
const GUANO = new THREE.Color(0xdcd9d0);
/** The low scrubby rise behind the field, seen through the haze. */
const SCRUB = new THREE.Color(0x8a8068);
const SCRUB_GREEN = new THREE.Color(0x7c8159);
const tmp = new THREE.Color();

/** How deep a hauled-out sea lion's body furrow is at (x, z), 0 to 1. */
function furrows(x: number, z: number): number {
  let t = 0;
  for (const c of COWS) {
    if (z > c.z - 0.25 || z < shoreZ(c.x) + 0.05) continue;
    const mid = c.x + 0.12 * Math.sin(z * 2.3 + c.x * 5) * smoothstep(c.z, c.z - 0.4, z);
    t = Math.max(t, smoothstep(0.06, 0.02, Math.abs(x - mid)));
  }
  return t;
}

/** Darkened sand where a sea lion has hauled out: its body's furrow, flipper prints either side, up from the sea to where it lies. */
function tracks(x: number, z: number): number {
  let t = 0;
  for (const c of COWS) {
    if (z > c.z || z < shoreZ(c.x) - 0.1) continue;
    // Up the beach roughly straight, wandering a little.
    const mid = c.x + 0.12 * Math.sin(z * 2.3 + c.x * 5) * smoothstep(c.z, c.z - 0.4, z);
    const off = Math.abs(x - mid);
    if (off > 0.12) continue;
    const furrow = smoothstep(0.05, 0.02, off) * 0.5;
    // Flipper prints, left and right in turn, every 9 cm.
    const ph = (z / 0.09) % 1;
    const side = Math.floor(z / 0.09) % 2 === 0 ? 1 : -1;
    const at = Math.hypot(x - (mid + side * 0.08), ((ph < 0 ? ph + 1 : ph) - 0.5) * 0.09);
    const print = smoothstep(0.03, 0.015, at);
    t = Math.max(t, Math.max(furrow, print) * smoothstep(c.z + 0.05, c.z - 0.25, z));
  }
  return t;
}

/** Colour of the beach's ground at (x, z), height y, into `c`. */
export function beachColour(x: number, z: number, y: number, c: THREE.Color) {
  // White coral sand, faintly patchy, darker where the waves wet it and on the sea floor.
  c.copy(SAND).lerp(SAND_SHADE, smoothstep(0.1, 0.6, valueNoise(x / 0.6 + 1, z / 0.6 - 4, 77)) * 0.7);
  const s = z - shoreZ(x);
  // Swash lines: the high reaches of the last few waves, each a thin wavering line of fine dark grains.
  if (s > 0 && s < 0.7) {
    const at = s + 0.035 * valueNoise(x / 0.25, 3, 87);
    const line = Math.abs(((at / 0.16) % 1) - 0.5) * 0.16;
    c.lerp(SWASH, smoothstep(0.009, 0.002, line) * 0.55 * smoothstep(0.7, 0.2, s) * (0.6 + 0.4 * valueNoise(x / 0.12, z / 0.12, 88)));
  }
  const tr = tracks(x, z);
  if (tr > 0) c.lerp(TRACK, tr * 0.8);
  // The wallows' churned sand: a little darker in the hollow.
  if (s > 0.5) {
    const wl = wallows(x, z);
    if (wl < 0) c.lerp(TRACK, smoothstep(0, -0.006, wl) * 0.5);
  }
  const wet = smoothstep(W + 0.012, W + 0.002, y);
  c.lerp(WET_SAND, wet);
  if (y < W) {
    c.lerp(BED_SAND, smoothstep(W, W - 0.05, y));
    // The ripples' crests pale, their troughs collecting darker grains.
    const out = -s;
    const ripple = Math.sin((out + 0.05 * valueNoise(x / 0.5, z / 0.5, 86)) * ((2 * Math.PI) / 0.09));
    c.lerp(ripple > 0 ? SAND : SWASH, Math.abs(ripple) * 0.25 * smoothstep(0.15, 0.6, out) * smoothstep(3, 2, out));
  }
  const lava = beachLava(x, z);
  if (lava > 0) {
    // Lava grit washed onto the sand near the rock.
    c.lerp(LAVA_CREST, smoothstep(0.55, 0.85, valueNoise(x / 0.03, z / 0.03, 89)) * smoothstep(0, 0.5, lava) * 0.6);
    const k = detail(x, z);
    const big = { ...joints(x, z, 0.24, 81, 1.3) };
    // Each block its own shade of grey-black, some rusty brown, its high side weathered grey.
    tmp.copy(LAVA).lerp(LAVA_BROWN, smoothstep(0.1, 0.8, valueNoise(x / 0.9 + 4, z / 0.9, 90)) * 0.8 + 0.2 * big.id);
    tmp.lerp(LAVA_CREST, k * (0.3 + 0.25 * big.id) * big.rise * smoothstep(0.04, 0.2, big.edge));
    // Rough skin: the old ropy crests and pitting.
    const crest = smoothstep(0.7, 0.95, ridgedNoise(x / 0.22 + 3, z / 0.22 - 8, 11));
    const pit = smoothstep(0.35, 0.8, valueNoise(x / 0.04 + 9, z / 0.04 - 2, 33));
    tmp.lerp(LAVA_CREST, crest * 0.5).lerp(LAVA_JOINT, 0.35 * pit);
    // The joints and fractures, dark; near the beach the joints are full of sand.
    const small = joints(x + 0.37, z - 0.21, 0.1, 85, 1.3);
    const joint = k * Math.max(smoothstep(0.06, 0, big.edge), 0.7 * smoothstep(0.08, 0, small.edge) * smoothstep(0.05, 0.12, big.edge));
    const sandy = smoothstep(0.95, 0.4, lava) + 0.6 * smoothstep(1.2, 0.3, Math.abs(z - fieldZ(x))) * smoothstep(0, 0.4, valueNoise(x / 0.5, z / 0.5, 91));
    tmp.lerp(joint > 0 && sandy > 0.3 && y > W ? SAND_SHADE : LAVA_JOINT, joint * 0.85);
    // Splash zone: a dull salt crust a hand above the waterline; out on the field, grey-white lichen.
    const splash = smoothstep(W + 0.004, W + 0.015, y) * smoothstep(W + 0.06, W + 0.03, y) * smoothstep(-0.1, 0.4, valueNoise(x / 0.15, z / 0.15, 92));
    tmp.lerp(SALT, splash * 0.4);
    const inField = z - fieldZ(x);
    const lichen = smoothstep(0.3, 1.2, inField) * smoothstep(0.45, 0.75, valueNoise(x / 0.07 + 1, z / 0.07 + 5, 93)) * big.rise;
    tmp.lerp(LICHEN, lichen * 0.55);
    const wetLava = smoothstep(0.012, -0.004, y - W);
    tmp.lerp(LAVA_WET, wetLava);
    // Splashed white where the birds stand on the point: streaks down the blocks' sides.
    const guano = smoothstep(0.5, 0.8, valueNoise(x / 0.05 + 8, z / 0.05 - 1, 79)) * smoothstep(2.4, 3.1, x) * smoothstep(-1.6, -2.6, z);
    tmp.lerp(GUANO, guano * 0.55 * (1 - wetLava));
    // A crisp edge where the rock comes out of the sand, not a smudge.
    c.lerp(tmp, smoothstep(0.3, 0.6, lava));
  }
  // The rise at the south edge: dusty scrub, not bare rock.
  const bank = smoothstep(4.75, 5.3, z);
  if (bank > 0) c.lerp(tmp.copy(SCRUB).lerp(SCRUB_GREEN, smoothstep(-0.2, 0.5, valueNoise(x / 0.6, z / 0.6, 94))), bank);
}
