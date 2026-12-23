import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { toonGradient } from '../render/toon';
import { rng } from '../world/noise';

/**
 * Lava rubble lying thick over the ground: tens of thousands of broken stones, drawn only, too many to
 * lay down one by one. A few square patches of stones are made once (`PATCH` wide, packed close,
 * every stone its own size, turn and shade) and stamped over the ground as instances, each patch
 * turned its own way. The vertex shader sets each stone on the ground (a texture of the ground's
 * height at its grid points) and drops the stones a second texture says aren't there (how thick the
 * rubble lies, 0 to 1, against a number of the stone's own), so the cover thins and patches out
 * over the ground and the stamps don't show. Near the camera every stone is drawn; further off, only
 * the bigger ones (the patch lists them biggest first, so that's a shorter draw range).
 */
const PATCH = 0.75;
/** Patches are grouped into tiles this many patches wide, each one draw call. */
const TILE_PATCHES = 2;
const VARIANTS = 3;

export interface RubbleOptions {
  /** The stone meshes: small and cheap first (`grit`), then the bigger broken chunks. */
  grit: THREE.BufferGeometry[];
  chunks: THREE.BufferGeometry[];
  /** The square the rubble covers (m, centred on the origin), and its grid (cells per side). */
  size: number;
  cells: number;
  /** The ground's height at (x, z), and how thick the rubble lies there (0 to 1). */
  height: (x: number, z: number) => number;
  cover: (x: number, z: number) => number;
  /** All stones are drawn within `near` of the camera (m), the bigger ones within `far`. */
  near: number;
  far: number;
  seed: number;
}

export class Rubble {
  private tiles: { mesh: THREE.InstancedMesh; centre: THREE.Vector3 }[] = [];
  private near: THREE.BufferGeometry[] = [];
  private farGeo: THREE.BufferGeometry[] = [];
  readonly stones: number;

  constructor(
    scene: THREE.Scene,
    private options: RubbleOptions,
  ) {
    const { size, cells, seed } = options;
    const rand = rng(seed);
    const range = (a: number, b: number) => a + (b - a) * rand();

    // The ground's height and the rubble's cover at each grid point, for the vertex shader.
    const n = cells + 1;
    const data = new Float32Array(n * n * 4);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = (i / cells - 0.5) * size;
        const z = (j / cells - 0.5) * size;
        const k = (j * n + i) * 4;
        data[k] = options.height(x, z);
        data[k + 1] = options.cover(x, z);
      }
    const ground = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.FloatType);
    ground.minFilter = ground.magFilter = THREE.NearestFilter;
    ground.needsUpdate = true;

    // The patches: stones thrown down at random and kept where they don't sit on another, biggest
    // first, so the small ones fill the gaps between the big.
    let stones = 0;
    for (let v = 0; v < VARIANTS; v++) {
      const placed: { x: number; z: number; r: number }[] = [];
      const want: number[] = [];
      for (let k = 0; k < 2600; k++) want.push(0.0025 + 0.013 * rand() ** 2.4);
      want.sort((a, b) => b - a);
      const cellOf = (x: number, z: number) => `${Math.floor(x / 0.03)},${Math.floor(z / 0.03)}`;
      const grid = new Map<string, number[]>();
      for (const r of want) {
        for (let t = 0; t < 6; t++) {
          const x = range(0, PATCH);
          const z = range(0, PATCH);
          let ok = true;
          for (let gx = -1; gx <= 1 && ok; gx++)
            for (let gz = -1; gz <= 1 && ok; gz++)
              for (const id of grid.get(`${Math.floor(x / 0.03) + gx},${Math.floor(z / 0.03) + gz}`) ?? []) {
                const p = placed[id];
                // Wrapped: the patch's far edge meets the next patch's near one.
                const dx = Math.abs(x - p.x);
                const dz = Math.abs(z - p.z);
                if (Math.hypot(Math.min(dx, PATCH - dx), Math.min(dz, PATCH - dz)) < (p.r + r) * 0.85) ok = false;
              }
          if (!ok) continue;
          grid.set(cellOf(x, z), [...(grid.get(cellOf(x, z)) ?? []), placed.length]);
          placed.push({ x, z, r });
          break;
        }
      }
      const pieces: THREE.BufferGeometry[] = [];
      let big = 0;
      const m = new THREE.Matrix4();
      const tint = new THREE.Color();
      for (const p of placed) {
        const small = p.r < 0.006;
        const list = small ? options.grit : options.chunks;
        const src = list[Math.floor(rand() * list.length)];
        const box = src.boundingBox ?? (src.computeBoundingBox(), src.boundingBox!);
        const sc = p.r / Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z);
        const sy = sc * range(0.7, 1.0);
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(range(-0.25, 0.25), range(0, 2 * Math.PI), range(-0.25, 0.25), 'YXZ'));
        const y = -box.min.y * sy - range(0.4, 0.6) * (box.max.y - box.min.y) * sy;
        m.compose(new THREE.Vector3(p.x - PATCH / 2, y, p.z - PATCH / 2), q, new THREE.Vector3(sc, sy, sc));
        const g = (src.index ? src.toNonIndexed() : src.clone()).applyMatrix4(m);
        const col = g.getAttribute('color') as THREE.BufferAttribute;
        // Each its own shade: mostly lighter or darker, a little warmer or greyer.
        const warm = range(-0.06, 0.06);
        tint.setRGB(1 + warm, 1, 1 - warm);
        const dim = range(0.7, 1.1);
        for (let i = 0; i < col.count; i++) col.setXYZ(i, col.getX(i) * tint.r * dim, col.getY(i) * tint.g * dim, col.getZ(i) * tint.b * dim);
        // Each stone: its centre in the patch, its own number (against the cover), its size.
        const piece = new Float32Array(g.getAttribute('position').count * 4);
        const h = rand();
        for (let i = 0; i < piece.length; i += 4) piece.set([p.x - PATCH / 2, p.z - PATCH / 2, h, p.r], i);
        g.setAttribute('aPiece', new THREE.BufferAttribute(piece, 4));
        pieces.push(g);
        if (p.r >= 0.006) big += g.getAttribute('position').count;
      }
      stones += placed.length;
      const merged = mergeGeometries(pieces);
      pieces.forEach((g) => g.dispose());
      merged.boundingSphere = new THREE.Sphere(new THREE.Vector3(), PATCH);
      this.near.push(merged);
      const far = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(merged.attributes)) far.setAttribute(name, attr);
      far.setDrawRange(0, big);
      far.boundingSphere = merged.boundingSphere;
      this.farGeo.push(far);
    }
    this.stones = stones;

    const material = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uGround = { value: ground };
      shader.uniforms.uGroundSize = { value: size };
      shader.uniforms.uGroundCells = { value: cells };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec4 aPiece;
          uniform sampler2D uGround;
          uniform float uGroundSize;
          uniform float uGroundCells;
          vec2 groundAt(vec2 p) {
            vec2 g = clamp((p / uGroundSize + 0.5) * uGroundCells, vec2(0.0), vec2(uGroundCells - 0.001));
            ivec2 i = ivec2(floor(g));
            vec2 f = fract(g);
            vec2 a = texelFetch(uGround, i, 0).rg;
            vec2 b = texelFetch(uGround, i + ivec2(1, 0), 0).rg;
            vec2 c = texelFetch(uGround, i + ivec2(0, 1), 0).rg;
            vec2 d = texelFetch(uGround, i + ivec2(1, 1), 0).rg;
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          {
            vec2 at = (instanceMatrix * vec4(aPiece.x, 0.0, aPiece.y, 1.0)).xz;
            vec2 ground = groundAt(at);
            // The rubble thins out to nothing: the smallest stones go first.
            float keep = step(aPiece.z, ground.y * (0.55 + 0.45 * smoothstep(0.003, 0.012, aPiece.w)) * 1.4 - 0.2);
            transformed.y += ground.x;
            if (keep < 0.5) transformed = vec3(aPiece.x, -10.0, aPiece.y);
          }`,
        );
    };
    material.customProgramCacheKey = () => 'beach-rubble';

    // Instances: one patch on each square of the grid where any rubble lies.
    const half = size / 2;
    const count = Math.ceil(size / PATCH);
    const tileCount = Math.ceil(count / TILE_PATCHES);
    for (let tj = 0; tj < tileCount; tj++)
      for (let ti = 0; ti < tileCount; ti++) {
        const mats: THREE.Matrix4[] = [];
        for (let pj = tj * TILE_PATCHES; pj < Math.min(count, (tj + 1) * TILE_PATCHES); pj++)
          for (let pi = ti * TILE_PATCHES; pi < Math.min(count, (ti + 1) * TILE_PATCHES); pi++) {
            const x = -half + (pi + 0.5) * PATCH;
            const z = -half + (pj + 0.5) * PATCH;
            let any = false;
            for (let a = -0.5; a <= 0.5 && !any; a += 0.125) for (let b = -0.5; b <= 0.5 && !any; b += 0.125) any = options.cover(x + a * PATCH, z + b * PATCH) > 0.15;
            if (!any) continue;
            mats.push(new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.floor(rand() * 4) * (Math.PI / 2)), new THREE.Vector3(1, 1, 1)));
          }
        if (!mats.length) continue;
        const variant = (ti * 7 + tj * 3) % VARIANTS;
        const mesh = new THREE.InstancedMesh(this.near[variant], material, mats.length);
        mats.forEach((mm, k) => mesh.setMatrixAt(k, mm));
        mesh.userData.variant = variant;
        mesh.receiveShadow = true;
        mesh.name = 'rubble';
        // Culled by the tile, set on the ground's height range.
        const cx = -half + (ti + 0.5) * TILE_PATCHES * PATCH;
        const cz = -half + (tj + 0.5) * TILE_PATCHES * PATCH;
        const centre = new THREE.Vector3(cx, options.height(cx, cz), cz);
        mesh.boundingSphere = new THREE.Sphere(centre, TILE_PATCHES * PATCH * 0.75 + 0.3);
        scene.add(mesh);
        this.tiles.push({ mesh, centre });
      }
  }

  /** All stones near the camera, only the big ones further off, none past `far`. */
  update(camera: THREE.Vector3) {
    const reach = TILE_PATCHES * PATCH * 0.7;
    for (const t of this.tiles) {
      const d = Math.hypot(t.centre.x - camera.x, t.centre.z - camera.z) - reach;
      const v = t.mesh.userData.variant as number;
      t.mesh.visible = d < this.options.far;
      const g = d < this.options.near ? this.near[v] : this.farGeo[v];
      if (t.mesh.geometry !== g) t.mesh.geometry = g;
    }
  }
}
