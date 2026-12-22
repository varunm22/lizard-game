import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { createAnimationActions } from '../render/animationActions';
import { loadGltf } from '../render/gltf';
import { toonify, toonGradient } from '../render/toon';
import { WATER_Y } from '../world/shore';
import { PENGUIN_ROCKS } from './layout';

/** The penguin's eggs sit this far behind its feet (m, away from the water), and are this long. */
const EGG_BACK = 0.035;
/** A second nest on the point, up from the first (m, from its eggs), its pair at sea too; and how far apart a clutch's two eggs lie. */
const SECOND = { x: -0.1, z: 0.36 } as const;
const EGG_APART = 0.024;
/** The crab only comes out with the lizard this near the nests (m): no eggs are lost while it's off elsewhere. */
export const WATCH = 2.5;
export const EGG_LENGTH = 0.026;
/** Where the crab lurks, from the nest (m): in the lava's cracks up the point, out of the sun. */
const LURK = { x: 0.19, z: 0.21 } as const;
/** Up and about this near the crab (m, feet to its middle), the lizard sends it running back to its crack; standing this near the egg, it won't come on. */
export const SCARE = 0.22;
export const GUARD = 0.16;
/** Scared off, it lies low this long (s) before trying again. */
const LIE_LOW = 5;
/** With the parent gone this long (s), it comes out for the egg; at the egg, it takes this long (s) to break it. */
const WAIT = 3;
export const PECK_TIME = 5;
/** It stops this far short of the egg (m, its middle to the egg's) to work at it. */
const AT_EGG = 0.03;

export type ThiefState = 'lurk' | 'creep' | 'peck' | 'flee';

/**
 * The Galápagos penguins' nests on the point: two, each with the species' clutch of two eggs on the bare
 * lava (it lays in a crack or a small cave and builds nothing). While the penguin that goes to sea and
 * back is away, a Sally Lightfoot crab, one of the eggs' real raiders, creeps out of the cracks for the
 * nearest egg left alone, and left at it long enough breaks it, then comes for another. The lizard up
 * and about near the crab sends it scuttling back, and standing by an egg keeps it off that one. With
 * the crab seen off and any egg whole when the parent comes back, they're guarded. Eggs lost are laid
 * again by the next trip. The crab is the island's crab model and clips, walking sideways the way they
 * do; it has no collider.
 */
export class Nest {
  readonly eggs: { mesh: THREE.Mesh; at: THREE.Vector3; broken: boolean }[] = [];
  /** The egg the crab is after. */
  private after: { mesh: THREE.Mesh; at: THREE.Vector3; broken: boolean };
  readonly crab: THREE.Object3D;
  state: ThiefState = 'lurk';
  /** Times the eggs were guarded (the crab seen off, and some whole when the parent came back). */
  guarded = 0;
  /** Times the crab was sent off this run (tests), and how long it's been at the egg (s). */
  scares = 0;
  pecked = 0;
  readonly pos = new THREE.Vector3();
  private readonly prev = new THREE.Vector3();
  private readonly lurk = new THREE.Vector3();
  yaw = 0;
  private prevYaw = 0;
  private t = 0;
  /** The parent has been away this long (s), and the lizard has kept the crab off meanwhile. */
  private away = 0;
  private helped = false;
  private mixer: THREE.AnimationMixer;
  private actions: Record<string, THREE.AnimationAction>;
  private playing: THREE.AnimationAction | null = null;
  private speed: { walk: number; run: number };

  private constructor(
    gltf: Awaited<ReturnType<typeof loadGltf>>,
    scene: THREE.Scene,
    private surface: (x: number, z: number) => number,
  ) {
    const home = PENGUIN_ROCKS[0];
    const geometry = eggGeometry();
    const material = new THREE.MeshToonMaterial({ color: 0xece6d6, gradientMap: toonGradient() });
    // Behind its feet, away from the water (it faces the sea).
    const first = { x: home.x - Math.sin(home.yaw) * EGG_BACK, z: home.z - Math.cos(home.yaw) * EGG_BACK, yaw: home.yaw };
    for (const nest of [first, { x: first.x + SECOND.x, z: first.z + SECOND.z, yaw: home.yaw + 0.9 }]) {
      for (const side of [-0.5, 0.5]) {
        const at = new THREE.Vector3(nest.x + Math.cos(nest.yaw) * EGG_APART * side, 0, nest.z - Math.sin(nest.yaw) * EGG_APART * side);
        at.y = surface(at.x, at.z);
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = 'penguin-egg';
        mesh.position.copy(at);
        // Lying on its side, as eggs do, each its own way.
        mesh.rotation.set(0, nest.yaw + 1.2 + side * 0.7, Math.PI / 2);
        mesh.position.y += EGG_LENGTH * 0.36;
        scene.add(mesh);
        this.eggs.push({ mesh, at, broken: false });
      }
    }
    this.after = this.eggs[0];

    toonify(gltf.scene);
    const rig = gltf.scene.getObjectByName('Crab');
    if (!rig) throw new Error('crab.glb has no Crab armature');
    const extras = rig.userData as { gait_speed?: number; run_speed?: number };
    this.speed = { walk: Math.max(extras.gait_speed ?? 0, 0.025), run: Math.max(extras.run_speed ?? 0, 0.08) };
    this.crab = clone(gltf.scene);
    this.crab.name = 'egg-crab';
    scene.add(this.crab);
    this.mixer = new THREE.AnimationMixer(this.crab);
    this.actions = createAnimationActions(this.mixer, gltf.animations, []);
    this.lurk.set(first.x + LURK.x, 0, first.z + LURK.z);
    this.lurk.y = surface(this.lurk.x, this.lurk.z);
    this.reset();
  }

  static async load(url: string, scene: THREE.Scene, surface: (x: number, z: number) => number) {
    return new Nest(await loadGltf(url), scene, surface);
  }

  /** Eggs still whole. */
  get left(): number {
    return this.eggs.filter((e) => !e.broken).length;
  }

  private layAll() {
    for (const e of this.eggs) {
      e.broken = false;
      e.mesh.visible = true;
    }
  }

  /** A new run: the eggs whole, the crab in its crack. */
  reset() {
    this.layAll();
    this.after = this.eggs[0];
    this.state = 'lurk';
    this.t = 0;
    this.away = 0;
    this.helped = false;
    this.pecked = 0;
    this.pos.copy(this.lurk);
    this.prev.copy(this.pos);
    this.yaw = this.prevYaw = Math.atan2(-(this.after.at.z - this.lurk.z), this.after.at.x - this.lurk.x);
    this.play('idle');
  }

  /**
   * One step. `parentHome`: the penguin is on its nest. `lizard`: the lizard's feet, and whether it's
   * up and about (not swimming, not down).
   */
  step(dt: number, parentHome: boolean, lizard: THREE.Vector3, about: boolean) {
    this.prev.copy(this.pos);
    this.prevYaw = this.yaw;
    this.t += dt;
    if (parentHome) {
      // Back on the eggs: guarded, if the lizard kept the crab off while it was away and any are whole.
      if (this.away > 0 && this.helped && this.left > 0) this.guarded++;
      this.away = 0;
      this.helped = false;
    } else {
      if (this.away === 0) this.layAll();
      this.away += dt;
    }
    const near = about && Math.hypot(lizard.x - this.pos.x, lizard.z - this.pos.z) < SCARE;
    const by = (e: { at: THREE.Vector3 }) => Math.hypot(lizard.x - e.at.x, lizard.z - e.at.z);
    const guarding = about && by(this.after) < GUARD;
    if (near && (this.state === 'creep' || this.state === 'peck')) {
      this.state = 'flee';
      this.t = 0;
      this.scares++;
      this.helped = true;
    }
    switch (this.state) {
      case 'lurk':
        this.play('idle');
        if (this.walkTo(this.lurk, false, dt) && !parentHome && this.left > 0 && by(this.eggs[0]) < WATCH && this.away > WAIT && this.t > LIE_LOW) {
          // Out for the nearest egg with nobody standing by it.
          const free = this.eggs.filter((e) => !e.broken && !(about && by(e) < GUARD));
          if (free.length === 0) {
            this.helped = true;
            break;
          }
          const far = (e: { at: THREE.Vector3 }) => Math.hypot(e.at.x - this.pos.x, e.at.z - this.pos.z);
          this.after = free.reduce((a, b) => (far(b) < far(a) ? b : a));
          this.state = 'creep';
          this.pecked = 0;
          this.t = 0;
        }
        break;
      case 'creep':
        if (parentHome || guarding) {
          if (guarding) this.helped = true;
          this.state = 'lurk';
          this.t = LIE_LOW;
        } else if (this.walkTo(this.after.at, false, dt, AT_EGG)) {
          this.state = 'peck';
          this.t = 0;
        }
        break;
      case 'peck':
        // Picking at the shell with its claws.
        this.play('graze');
        this.pecked += dt;
        if (parentHome) {
          this.state = 'flee';
          this.t = 0;
        } else if (this.pecked >= PECK_TIME) {
          this.after.broken = true;
          this.after.mesh.visible = false;
          this.state = 'lurk';
          this.t = 0;
        }
        break;
      case 'flee':
        if (this.walkTo(this.lurk, true, dt)) {
          this.state = 'lurk';
          this.t = 0;
        }
        break;
    }
    this.fit();
  }

  /** Sideways toward `to` (stopping `short` of it), walking or running; true once there. */
  private walkTo(to: THREE.Vector3, run: boolean, dt: number, short = 0): boolean {
    const dx = to.x - this.pos.x;
    const dz = to.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d <= short + 0.004) return true;
    // Its left side leading: its left is (cos yaw, -sin yaw).
    const want = Math.atan2(-dz, dx);
    const turn = Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw));
    this.yaw += Math.max(-4 * dt, Math.min(4 * dt, turn));
    const step = Math.min(d - short, (run ? this.speed.run : this.speed.walk) * dt);
    this.pos.x += (dx / d) * step;
    this.pos.z += (dz / d) * step;
    this.play(run ? 'run_left' : 'walk_left');
    return false;
  }

  private fit() {
    this.pos.y = Math.max(this.surface(this.pos.x, this.pos.z), WATER_Y);
  }

  private play(name: string) {
    const a = this.actions[name];
    if (!a || a === this.playing) return;
    a.reset().play();
    if (this.playing) a.crossFadeFrom(this.playing, 0.2, false);
    this.playing = a;
  }

  update(alpha: number, dt: number, eye: THREE.Vector3) {
    this.crab.position.lerpVectors(this.prev, this.pos, alpha);
    this.crab.rotation.y = this.prevYaw + Math.atan2(Math.sin(this.yaw - this.prevYaw), Math.cos(this.yaw - this.prevYaw)) * alpha;
    if (Math.hypot(this.pos.x - eye.x, this.pos.z - eye.z) < 3) this.mixer.update(dt);
  }
}

/** A penguin's egg: blunt at one end, narrower at the other, chalky white. */
function eggGeometry() {
  const pts: THREE.Vector2[] = [];
  const L = EGG_LENGTH;
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const y = (t - 0.5) * L;
    // Wider toward the blunt end.
    const r = 0.37 * L * Math.sin(Math.PI * t) * (1 + 0.12 * (0.5 - t));
    pts.push(new THREE.Vector2(Math.max(r, 1e-4), y));
  }
  const g = new THREE.LatheGeometry(pts, 14);
  g.computeVertexNormals();
  return g;
}
