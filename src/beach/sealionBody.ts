import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadGltf } from '../render/gltf';
import { toonify } from '../render/toon';
import { aimFlat, FreeRig, reach, turn } from '../render/freePose';

export type SeaLionKind = 'Cow' | 'Bull' | 'Pup';

/** The three sea lions from assets-src/sea_lions.py, each with its length and the top of its back at rest (m). */
export type SeaLionKit = Record<SeaLionKind, { scene: THREE.Object3D; length: number; height: number }>;

export async function loadSeaLionKit(url: string): Promise<SeaLionKit> {
  const gltf = await loadGltf(url);
  toonify(gltf.scene);
  const kit = {} as SeaLionKit;
  for (const kind of ['Cow', 'Bull', 'Pup'] as const) {
    const rig = gltf.scene.getObjectByName('SeaLion' + kind);
    if (!rig) throw new Error(`sea-lions.glb has no ${kind}`);
    const x = rig.userData as { length: number; height: number };
    kit[kind] = { scene: rig, length: x.length, height: x.height };
  }
  return kit;
}

/** One piece of a sea lion's solid body: a capsule lying across it (along its X), carried by `bone`. */
export interface BodyPart {
  bone: string;
  /** Its middle at rest (model space), radius and half the length of its straight part (m). */
  centre: THREE.Vector3;
  radius: number;
  half: number;
}

/** Slices along the body (body lengths from the middle, +Z forward) and the bone each is carried by. */
const SLICES: [number, string][] = [
  [0.44, 'head'],
  [0.34, 'neck'],
  [0.23, 'chest'],
  [0.12, 'chest'],
  [0.01, 'spine'],
  [-0.1, 'spine'],
  [-0.21, 'hips'],
  [-0.31, 'hips'],
];
const TRUNK = new Set(['hips', 'spine', 'chest', 'neck', 'head', 'jaw']);
/** A part sits this much inside the skin over the back and sides, so the lizard touches the coat, not air. */
const INSET = 0.9;

/**
 * Fit the body's solid parts to its mesh: for each slice, the trunk's vertices there (not the
 * flippers'), as a capsule across the body as wide and deep as they are.
 */
function fitParts(root: THREE.Object3D, length: number): BodyPart[] {
  let mesh: THREE.SkinnedMesh | null = null;
  root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh && !mesh) mesh = o as THREE.SkinnedMesh;
  });
  if (!mesh) throw new Error('sea lion has no skinned mesh');
  const m = mesh as THREE.SkinnedMesh;
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(m.matrixWorld);
  const pos = m.geometry.getAttribute('position');
  const si = m.geometry.getAttribute('skinIndex');
  const sw = m.geometry.getAttribute('skinWeight');
  const trunk = m.skeleton.bones.map((b) => TRUNK.has(b.name.replace(/_\d+$/, '')));
  const box = SLICES.map(() => ({ x: 0, lo: Infinity, hi: -Infinity, n: 0 }));
  const p = new THREE.Vector3();
  const band = 0.05 * length;
  for (let i = 0; i < pos.count; i++) {
    let w = 0;
    for (let k = 0; k < 4; k++) if (trunk[si.getComponent(i, k)]) w += sw.getComponent(i, k);
    if (w < 0.5) continue;
    p.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
    SLICES.forEach(([z], j) => {
      if (Math.abs(p.z - z * length) > band) return;
      const b = box[j];
      b.x = Math.max(b.x, Math.abs(p.x));
      b.lo = Math.min(b.lo, p.y);
      b.hi = Math.max(b.hi, p.y);
      b.n++;
    });
  }
  return SLICES.flatMap(([z], j) => {
    const b = box[j];
    if (!b.n) return [];
    const radius = ((b.hi - b.lo) / 2) * INSET;
    // Its underside on the belly's, so it lies on the sand as the body does.
    return [{ bone: SLICES[j][1], centre: new THREE.Vector3(0, b.lo + radius, z * length), radius, half: Math.max(0, b.x * INSET - radius) }];
  });
}

const SIDES = [
  ['_L', 1],
  ['_R', -1],
] as const;
const UP = new THREE.Vector3(0, 1, 0);
/** A Rapier capsule stands along Y; this lays it along X, across the body. */
const ACROSS = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
const q = new THREE.Quaternion();
const v = new THREE.Vector3();
const w = new THREE.Vector3();
const mid = new THREE.Vector3();
const end = new THREE.Vector3();
const dir = new THREE.Vector3();
const flat = new THREE.Vector3();
const pole = new THREE.Vector3();
const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();
const stroke0 = new THREE.Vector3();
const stroke1 = new THREE.Vector3();
const swimDir = new THREE.Vector3();
const swimUp = new THREE.Vector3();
const swimSide = new THREE.Vector3();
const ease = (k: number) => k * k * (3 - 2 * k);
/** Swimming: a stroke and its glide take this long (s); the power stroke is the first `POWER` of it, the glide runs to `GLIDE`, then the recovery. */
const STROKE_TIME = 1.1;
const POWER = 0.3;
const GLIDE = 0.72;

/**
 * One sea lion's body, posed from a few numbers each frame (no clips). `lift` raises it from lying
 * flat on its belly (0) to propped up on straight fore-flippers with the neck high (1), the way they
 * sit on a beach; `gait` blends in the galumph, a bounding walk on the fore-flippers with the hind
 * flippers turned forward under the hips, its phase run on by how far it went (`stride`); `swim` blends in
 * swimming, the fore-flippers beating like wings. The head turns (`look`, radians to its left) and
 * nods (`nod`, up), and the jaw drops (`jaw`, radians) to bark.
 */
export class SeaLionBody {
  readonly root: THREE.Object3D;
  readonly rig: FreeRig;
  readonly length: number;
  readonly height: number;
  /** Its solid parts, fitted to the mesh at rest; `partAt` says where each is posed now. */
  readonly parts: BodyPart[];
  lift = 0;
  gait = 0;
  swim = 0;
  look = 0;
  nod = 0;
  jaw = 0;
  /** Lying, the head down on the sand (1) or held up (0). */
  rest = 0;
  /** Lying, how far its body curls round to the left (+) or right (-), the way a resting sea lion lies in a crescent (about -1..1). */
  curl = 0;
  /** Running: how much of the gait is a gallop (0 a walk, 1 a gallop: hind flippers together, the spine flexing and extending, the head bobbing). */
  run = 0;
  /** Swimming, how hard it's turning (about -1 left .. 1 right is +: to its left): the body curves into a C round the turn, head leading, hind flippers ruddering. */
  bend = 0;
  private phase: number;
  /** Where its fore-flippers are in their stroke, swimming (0..1): a power stroke, a glide, a recovery. */
  private stroke: number;
  /** Swimming: the thrust of its stroke now, 1 at the height of the power stroke, slightly below 0 gliding and recovering. */
  get beat() {
    const f = this.stroke % 1;
    return f < POWER ? Math.sin((f / POWER) * Math.PI) : -0.2;
  }
  private breath: number;
  /** Rest lengths of each fore-flipper's two bones, and the blade. */
  private arm: number;
  private fore: number;
  private footLen: number;
  private bladeDir = new Map<string, THREE.Vector3>();
  private footDir = new Map<string, THREE.Vector3>();

  /** `seed` staggers its cycles from the others'. */
  constructor(kit: SeaLionKit, readonly kind: SeaLionKind, seed = 0) {
    const k = kit[kind];
    this.phase = seed * 2.39;
    this.stroke = (seed * 0.37) % 1;
    this.breath = seed * 3.71;
    this.root = clone(k.scene);
    this.rig = new FreeRig(this.root);
    this.length = k.length;
    this.height = k.height;
    this.parts = fitParts(this.root, k.length);
    const r = (n: string) => this.rig.rest(n);
    this.arm = r('fore_L').distanceTo(r('arm_L'));
    this.fore = r('hand_L').distanceTo(r('fore_L'));
    this.footLen = 0.17 * k.length;
    for (const [s] of SIDES) {
      // Each blade's rest direction, from the bone's own rest turn (bones point along their +Y).
      this.bladeDir.set(s, this.boneDir('hand' + s));
      this.footDir.set(s, this.boneDir('foot' + s));
    }
  }

  private boneDir(name: string): THREE.Vector3 {
    let out = new THREE.Vector3(0, 1, 0);
    this.root.traverse((o) => {
      if (o.name === name) out = new THREE.Vector3(0, 1, 0).applyQuaternion(o.quaternion).normalize();
    });
    return out;
  }

  /** Run the cycles on: `travel` m moved this frame. */
  advance(dt: number, travel: number) {
    this.breath += dt;
    // A walking stride is about half a body length, a gallop's nearer a whole one; a stroke of the
    // fore-flippers and its glide take about 1.1 s at cruising speed.
    const stride = (0.5 + 0.45 * this.run) * this.length;
    this.phase += this.gait > 0.01 ? (travel / stride) * Math.PI * 2 : 0;
    if (this.swim > 0.01) this.stroke += dt / STROKE_TIME;
  }

  /** Pose every bone from the numbers above. */
  pose() {
    const rig = this.rig;
    const L = this.length;
    const lift = this.lift;
    const sw = this.swim;
    const dry = 1 - sw;
    const g = this.gait * dry;
    const r = this.run * g;
    const wk = g - r;
    const ph = this.phase;
    const breathe = Math.sin(this.breath * 1.6) * 0.02;
    // Walking is a lateral sequence: the body flexes side to side with each fore-flipper's step and
    // the neck swings the other way for balance, the head bobbing twice a stride.
    const heave = Math.sin(ph) * wk;
    const sway = Math.sin(ph) * wk;
    const bob = Math.sin(ph * 2) * wk;
    // Galloping, the hind flippers land together and the spine flexes (back arched, hind feet
    // swung forward under the belly) and extends (fore-flippers reaching out ahead), like a dog's;
    // the head bobs up and down, not side to side.
    const flexRaw = Math.sin(ph);
    // (Extending, it stays up off the sand on its fore-flippers: less of a dip than the arch.)
    const flex = (flexRaw > 0 ? flexRaw : 0.4 * flexRaw) * r;
    const nodRun = Math.sin(ph + 1.2) * r;
    // Swimming: a power stroke of the fore-flippers (down and back, ending pressed to the sides) then
    // a glide, then a quick recovery out to the sides. The body flexes a little with each stroke.
    const f = this.stroke % 1;
    const power = f < POWER ? f / POWER : 0;
    const pulse = (f < POWER ? Math.sin(power * Math.PI) : 0) * sw;
    const bend = this.bend * sw;
    // Spine: propped, the hindquarters and belly stay on the sand and the back curves up through the
    // ribs to a chest held high over straight fore-flippers, the thick neck rising out of it and the
    // head held level. Each turn below adds to its parent's, so keep the low ones small (a big turn
    // at the hips lifts the whole body off the sand like a plank). Walking, it's half propped and
    // heaves; level in the water, curving round its turns.
    // Galloping it stretches out low and long, its chest not reared up, the neck reaching forward.
    const up = Math.max(lift * (1 - 0.8 * r), 0.55 * g - 0.3 * r) * dry;
    const hipUp = -0.04 * up + 0.04 * heave + 0.1 * flex - 0.03 * pulse;
    const spineUp = 0.18 * up + 0.06 * heave + 0.24 * flex + 0.05 * pulse + breathe;
    const chestUp = 0.84 * up + 0.08 * heave - 0.2 * flex - 0.04 * pulse;
    const neckUp = 0.3 * up - 0.2 * this.rest * (1 - lift) + 0.1 * g - 0.12 * r - 0.08 * flex - 0.05 * sw - 0.06 * bob + 0.03 * pulse;
    const headUp = -1.15 * up + 0.1 * this.rest * (1 - lift) - 0.05 * g + 0.08 * bob + 0.14 * nodRun + this.nod;
    const bodyYaw = this.look * 0.15;
    const hipsAt = v.copy(rig.rest('hips'));
    // Walking, a sea lion carries its weight on all four flippers, the hind ones turned forward under
    // the pelvis, so the hips and belly come up off the sand (a seal would drag them); galloping, the
    // whole body rises and falls with each bound.
    hipsAt.y += L * (0.055 * g + 0.008 * Math.max(0, heave) + 0.03 * Math.max(0, flex) + 0.03 * r);
    const curl = this.curl * (1 - lift) * (1 - g) * dry;
    rig.chain('hips', null, turn(q, hipUp, -0.06 * sway - 0.12 * curl - 0.26 * bend, 0.03 * sway), hipsAt);
    rig.chain('spine', 'hips', turn(q, spineUp, bodyYaw * 0.4 + 0.1 * sway + 0.14 * curl + 0.24 * bend));
    rig.chain('chest', 'spine', turn(q, chestUp, bodyYaw * 0.6 + 0.08 * sway + 0.16 * curl + 0.26 * bend, -0.05 * sway));
    rig.chain('neck', 'chest', turn(q, neckUp, this.look * 0.45 - 0.16 * sway + 0.22 * curl + 0.3 * bend));
    rig.chain('head', 'neck', turn(q, headUp, this.look * 0.55 - 0.06 * sway + 0.1 * bend));
    rig.chain('jaw', 'head', turn(q, -this.jaw));

    for (const [s, side] of SIDES) {
      // Fore-flipper: the shoulder carried by the chest; the wrist reaches for where the flipper
      // stands (lying, where it rests; propped, under the shoulder; walking or galloping, stepping).
      rig.chain('arm' + s, 'chest', q.identity());
      const shoulder = rig.at.get('arm' + s)!;
      const restWrist = rig.point('chest', rig.rest('hand' + s), w);
      // Walking, one then the other; galloping, the two nearly together, reaching far out ahead
      // as the spine extends and sweeping back under the chest as it flexes.
      const fph = ph + (side > 0 ? 0 : Math.PI) * (1 - this.run) + (side > 0 ? 0 : 0.35) * this.run + Math.PI * this.run;
      const step = Math.sin(fph);
      const reachOut = 0.07 * wk + 0.13 * r;
      const target = end.set(shoulder.x + side * 0.03 * L, 0.004 * L, shoulder.z + 0.03 * L + reachOut * L * step);
      target.y += Math.max(0, Math.cos(fph)) * (0.03 * wk + 0.05 * r) * L;
      const prop = Math.min(1, lift + g);
      target.lerp(restWrist, 1 - prop);
      // The blade lies flat, pointing out and a little forward when propped, back along the side lying.
      const bladeRest = this.bladeDir.get(s)!;
      flat.copy(bladeRest).applyQuaternion(rig.turn.get('chest')!);
      flat.y = Math.min(flat.y, 0);
      const bladeTo = tmp.set(side * 0.75, -0.05, 0.55).normalize().lerp(flat.normalize(), 1 - prop).normalize();
      const bladeUp = tmp2.copy(UP);
      if (sw > 0) {
        // Out like wings at the start of the stroke, swept down and back to the sides through it,
        // held there through the glide, and brought back out in the recovery. The blade's face turns
        // with it: flat to the water going out, edge-on as it sweeps.
        const k = f < POWER ? ease(power) : f < GLIDE ? 1 : 1 - ease((f - GLIDE) / (1 - GLIDE));
        const steer = Math.max(0, side * bend) * 0.5;
        stroke0.set(side * 0.12, 0.015 - 0.02 * steer, 0.03);
        stroke1.set(side * 0.055, -0.055, -0.075);
        w.lerpVectors(stroke0, stroke1, k).multiplyScalar(L).add(shoulder);
        target.lerp(w, sw);
        swimDir.set(side * (0.95 - 0.7 * k), 0.08 - 0.3 * k - 0.2 * steer, 0.1 - 1.0 * k).normalize();
        bladeTo.lerp(swimDir, sw).normalize();
        swimUp.set(0, 1 - k, 0.2).addScaledVector(swimSide.set(side, 0, 0), k).normalize();
        bladeUp.lerp(swimUp, sw).normalize();
      }
      pole.set(side * 0.3, 0.2, -1);
      reach(shoulder, this.arm, this.fore, target, pole, mid, dir);
      const elbow = mid.clone();
      const wrist = dir.clone();
      rig.place('arm' + s, shoulder, aimFlat(q, this.restDir('arm' + s, 'fore' + s), UP, w.copy(elbow).sub(shoulder), UP));
      rig.place('fore' + s, elbow, aimFlat(q, this.restDir('fore' + s, 'hand' + s), UP, w.copy(wrist).sub(elbow), UP));
      rig.place('hand' + s, wrist, aimFlat(q, bladeRest, UP, bladeTo, bladeUp));

      // Hind flipper: trailing back lying; turned forward under the hips to walk (stepping in turn) or
      // gallop (together); swimming, held together behind as a rudder, flexing with the stroke and
      // swung into turns.
      rig.chain('thigh' + s, 'hips', q.identity());
      const ankle = rig.point('hips', rig.rest('foot' + s), mid);
      const footRest = this.footDir.get(s)!;
      const hindStep = Math.sin(ph + (side > 0 ? Math.PI * 0.5 : Math.PI * 1.5) * (1 - this.run) + (side > 0 ? 0 : 0.15) * this.run);
      dir.copy(footRest).applyQuaternion(rig.turn.get('hips')!);
      ankle.y = Math.max(ankle.y, 0.01 * L);
      const reachDown = Math.max(-0.95, Math.min(0, (0.004 * L + (0.012 + 0.025 * this.run) * L * Math.max(0, -hindStep) - ankle.y) / this.footLen));
      const swing = 0.25 + 0.3 * this.run;
      dir.lerp(flat.set(side * 0.3, 0, 0.9 + swing * hindStep).normalize().multiplyScalar(Math.sqrt(1 - reachDown * reachDown)).setY(reachDown), g).normalize();
      // Sitting up, the hind flippers turn out to the sides, the way a sitting sea lion splays them.
      dir.lerp(flat.set(side * 0.85, -0.12, -0.25).normalize(), 0.55 * Math.max(0, lift - g) * dry).normalize();
      if (sw > 0) {
        const fan = 0.12 + 0.12 * Math.abs(bend);
        dir.lerp(flat.set(side * fan - 0.45 * bend, -0.05 + 0.12 * pulse - 0.06, -1).normalize(), sw).normalize();
      }
      rig.place('foot' + s, ankle, aimFlat(q, footRest, UP, dir, sw > 0.5 ? w.set(side, 0, 0) : UP));
    }
  }

  /** Where part `i` is posed now (model space): its middle, and its turn with the capsule lying across the body. */
  partAt(i: number, centre: THREE.Vector3, turnOut: THREE.Quaternion) {
    const part = this.parts[i];
    this.rig.point(part.bone, part.centre, centre);
    return turnOut.copy(this.rig.turn.get(part.bone)!).multiply(ACROSS);
  }

  private restDir(from: string, to: string) {
    return new THREE.Vector3().copy(this.rig.rest(to)).sub(this.rig.rest(from));
  }
}
