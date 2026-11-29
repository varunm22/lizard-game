import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { createAnimationActions } from '../render/animationActions';
import { loadGltf } from '../render/gltf';
import { toonify, toonGradient } from '../render/toon';
import { WATER_Y } from '../world/shore';
import { PENGUIN_ROCKS } from './layout';

/** The penguin's egg sits this far behind its feet (m, away from the water), and is this long. */
const EGG_BACK = 0.035;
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
 * The Galápagos penguin's nest on the point: one egg on the bare lava behind the penguin that goes
 * to sea and back (the species lays in a crack or a small cave and builds nothing). While it's away a
 * Sally Lightfoot crab, one of the egg's real raiders, creeps out of the cracks for it, and left at it
 * long enough it breaks the egg. The lizard up and about near the crab sends it scuttling back, and
 * standing by the egg keeps it off; with the egg whole when the parent comes back, it's guarded.
 * The crab is the island's crab model and clips, walking sideways the way they do; it has no collider.
 */
export class Nest {
  readonly egg: THREE.Mesh;
  readonly eggAt = new THREE.Vector3();
  readonly crab: THREE.Object3D;
  state: ThiefState = 'lurk';
  /** The egg broken this run, and times it was guarded (whole when the parent came back after the crab came for it). */
  broken = false;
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
  /** The parent has been away this long (s), and the crab has come for the egg while it was. */
  private away = 0;
  private tried = false;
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
    // Behind its feet, away from the water (it faces the sea).
    this.eggAt.set(home.x - Math.sin(home.yaw) * EGG_BACK, 0, home.z - Math.cos(home.yaw) * EGG_BACK);
    this.eggAt.y = surface(this.eggAt.x, this.eggAt.z);
    this.egg = new THREE.Mesh(eggGeometry(), new THREE.MeshToonMaterial({ color: 0xece6d6, gradientMap: toonGradient() }));
    this.egg.name = 'penguin-egg';
    this.egg.position.copy(this.eggAt);
    // Lying on its side, as eggs do.
    this.egg.rotation.set(0, home.yaw + 1.2, Math.PI / 2);
    this.egg.position.y += EGG_LENGTH * 0.36;
    scene.add(this.egg);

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
    this.lurk.set(this.eggAt.x + LURK.x, 0, this.eggAt.z + LURK.z);
    this.lurk.y = surface(this.lurk.x, this.lurk.z);
    this.reset();
  }

  static async load(url: string, scene: THREE.Scene, surface: (x: number, z: number) => number) {
    return new Nest(await loadGltf(url), scene, surface);
  }

  /** A new run: the egg whole, the crab in its crack. */
  reset() {
    this.broken = false;
    this.egg.visible = true;
    this.state = 'lurk';
    this.t = 0;
    this.away = 0;
    this.tried = false;
    this.pecked = 0;
    this.pos.copy(this.lurk);
    this.prev.copy(this.pos);
    this.yaw = this.prevYaw = Math.atan2(-(this.eggAt.z - this.lurk.z), this.eggAt.x - this.lurk.x);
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
      // Back on the egg: guarded, if the crab came for it while it was away and it's still whole.
      if (this.away > 0 && this.tried && !this.broken) this.guarded++;
      this.away = 0;
      this.tried = false;
    } else this.away += dt;
    const near = about && Math.hypot(lizard.x - this.pos.x, lizard.z - this.pos.z) < SCARE;
    const guarding = about && Math.hypot(lizard.x - this.eggAt.x, lizard.z - this.eggAt.z) < GUARD;
    if (near && (this.state === 'creep' || this.state === 'peck')) {
      this.state = 'flee';
      this.t = 0;
      this.scares++;
    }
    switch (this.state) {
      case 'lurk':
        this.play('idle');
        if (this.walkTo(this.lurk, false, dt) && !parentHome && !this.broken && !guarding && this.away > WAIT && this.t > LIE_LOW) {
          this.state = 'creep';
          this.tried = true;
          this.t = 0;
        }
        break;
      case 'creep':
        if (parentHome || guarding) {
          this.state = 'lurk';
          this.t = LIE_LOW;
        } else if (this.walkTo(this.eggAt, false, dt, AT_EGG)) {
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
          this.broken = true;
          this.egg.visible = false;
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
