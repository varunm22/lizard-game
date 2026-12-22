import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import type { Obstacle } from '../world/obstacles';

/** Opacity of an obstacle standing between the camera and the lizard. */
const FADED_OPACITY = 0.3;
/** How fast opacity eases toward its target (per second, exponential). */
const FADE_RATE = 12;
/** Sight lines run to the lizard's middle and to points this far ahead of and behind it (m). */
const BODY_REACH = 0.045;
/**
 * Sight lines stop this far short of the lizard (m), so something the lizard is touching (a log
 * its snout is up against) doesn't count as blocking the view of it.
 */
const NEAR_GAP = 0.03;

/** Trees and cactus aren't faded whole: a hole this wide (m, at the lizard) is cut through them round it. */
const HOLE_RADIUS = 0.13;

/**
 * Where the see-through hole is, shared by every tree's material: its centre and radius in the
 * drawing buffer's pixels, and the depth (0 to 1) of the lizard, so only what's in front of it is cut.
 */
const hole = { value: new THREE.Vector4(0, 0, 0, 0) };

/**
 * Cut the hole through a tree's material: anything nearer the camera than the lizard, within the
 * hole, isn't drawn (`open` 0 to 1 grows it). The rest of the tree stays solid and outlined, rather
 * than the whole tree turning into a pale ghost filling half the screen.
 */
function cutHole(material: THREE.Material) {
  const open = { value: 0 };
  const patch = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    patch.call(material, shader, renderer);
    shader.uniforms.uHole = hole;
    shader.uniforms.uHoleOpen = open;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec4 uHole;\nuniform float uHoleOpen;')
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
  if (uHoleOpen > 0.0 && gl_FragCoord.z < uHole.w) {
    // A slightly ragged edge, so it reads as a cut-away rather than a stencilled disc.
    vec2 d = gl_FragCoord.xy - uHole.xy;
    float wob = 1.0 + 0.06 * sin(atan(d.y, d.x) * 7.0);
    if (length(d) < uHole.z * uHoleOpen * wob) discard;
  }`,
      );
  };
  material.customProgramCacheKey = () => `${key.call(material)}-hole`;
  return open;
}

/**
 * Makes obstacles translucent while they block the view of the lizard, so the camera can stay at
 * its full distance behind rocks and logs instead of zooming in past them. Checks a few sight lines
 * from the camera to the lizard's body, plus whether the camera itself is inside an obstacle.
 */
export class OccluderFade {
  /** Obstacle colliders by handle; the camera's own collision sweep skips these. */
  readonly handles: Set<number>;
  private byHandle = new Map<number, Obstacle>();
  private opacity = new Map<Obstacle, number>();
  private blocking = new Set<Obstacle>();
  private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  private to = new THREE.Vector3();
  private only = (c: RAPIER.Collider) => this.byHandle.has(c.handle);
  /** Each tree's and cactus's hole, by obstacle. */
  private holes = new Map<Obstacle, { value: number }>();
  /** The camera drawing the scene and the size of what it draws into, for placing the hole on screen. */
  view: { camera: THREE.PerspectiveCamera; size: () => THREE.Vector2 } | null = null;
  private at = new THREE.Vector3();

  constructor(
    private world: RAPIER.World,
    private obstacles: Obstacle[],
  ) {
    for (const o of obstacles) {
      this.byHandle.set(o.collider.handle, o);
      this.opacity.set(o, 1);
      if (o.kind === 'tree' || o.kind === 'cactus') this.holes.set(o, cutHole(o.mesh.material as THREE.Material));
    }
    this.handles = new Set(this.byHandle.keys());
  }

  /** Names of the obstacles currently fading out (for tests). */
  get faded(): string[] {
    return [...this.blocking].map((o) => o.name);
  }

  update(camera: THREE.Vector3, target: THREE.Vector3, facingYaw: number, dt: number) {
    this.blocking.clear();
    const fx = Math.sin(facingYaw) * BODY_REACH;
    const fz = Math.cos(facingYaw) * BODY_REACH;
    for (const k of [0, 1, -1]) {
      this.to.set(target.x + fx * k, target.y, target.z + fz * k).sub(camera);
      const len = this.to.length();
      if (len <= NEAR_GAP) continue;
      this.ray.origin = camera;
      this.ray.dir = this.to.divideScalar(len);
      this.world.intersectionsWithRay(
        this.ray,
        len - NEAR_GAP,
        true,
        (hit) => {
          this.blocking.add(this.byHandle.get(hit.collider.handle)!);
          return true;
        },
        undefined,
        undefined,
        undefined,
        undefined,
        this.only,
      );
    }
    this.world.intersectionsWithPoint(
      camera,
      (c) => {
        this.blocking.add(this.byHandle.get(c.handle)!);
        return true;
      },
      undefined,
      undefined,
      undefined,
      undefined,
      this.only,
    );

    if (this.view) {
      // The hole sits over the lizard's middle, as wide on screen as HOLE_RADIUS is at its distance.
      const { camera: cam } = this.view;
      cam.updateMatrixWorld();
      const size = this.view.size();
      const dist = Math.max(0.05, this.at.copy(target).distanceTo(cam.position));
      this.at.project(cam);
      const px = (HOLE_RADIUS / (dist * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2))) * (size.y / 2);
      hole.value.set((this.at.x * 0.5 + 0.5) * size.x, (this.at.y * 0.5 + 0.5) * size.y, px, this.at.z * 0.5 + 0.5);
    }
    const k = 1 - Math.exp(-FADE_RATE * dt);
    for (const o of this.obstacles) {
      const goal = this.blocking.has(o) ? FADED_OPACITY : 1;
      let a = this.opacity.get(o)!;
      a = Math.abs(goal - a) < 0.01 ? goal : a + (goal - a) * k;
      this.opacity.set(o, a);
      const m = o.mesh.material as THREE.Material;
      const cut = this.holes.get(o);
      if (cut && this.view) {
        cut.value = (1 - a) / (1 - FADED_OPACITY);
        m.opacity = a;
        continue;
      }
      const see = a < 1;
      if (m.transparent !== see) {
        m.transparent = see;
        m.depthWrite = !see;
        // Self-shadowing shows as dark streaks through a see-through surface.
        o.mesh.receiveShadow = !see;
        m.needsUpdate = true;
      }
      m.opacity = a;
    }
  }
}
