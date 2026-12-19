import * as THREE from 'three';
import { toonGradient } from '../render/toon';
import { OCEAN_X0, SEA_DEPTH, WATER_Y } from './shore';
import { terrainHeight } from './terrain';
import { LEVEL } from '../level';

const LAGOON = LEVEL === 'lagoon';
const TUNNELS = LEVEL === 'tunnels';
const BEACH = LEVEL === 'beach';

/** Ripples alive at once; a new one replaces the oldest. */
const MAX_RIPPLES = 16;
/** Rings spread at this speed (m/s), about what small ripples on real water do. */
const RIPPLE_SPEED = 0.22;
/** Distance between a ripple's rings (m). */
const RIPPLE_WAVELENGTH = 0.028;
/** Height of a strength-1 ripple's rings (m). */
const RIPPLE_HEIGHT = 0.003;
/** A ripple lasts base + perStrength * strength seconds. */
const RIPPLE_LIFE = { base: 1.4, perStrength: 1.2 };
/**
 * The sheet runs from `west` (OCEAN_X0 off the island) out to the horizon (m east), and from `north` to `south`. Its grid
 * is ~8 cm, enough for the swells; ripple rings and the shore wash are shaded per pixel. The tunnels' sheet reaches out
 * past the cove to the islet, on a coarser grid since it's flat in the tubes.
 */
const SHEET = TUNNELS
  ? { west: -5, east: 20, north: -5, south: 26, cell: 0.16 }
  : LAGOON || BEACH
    ? { west: -10, east: 10, north: -10, south: 10, cell: 0.08 }
    : { west: OCEAN_X0, east: 12, north: -9, south: 9, cell: 0.08 };
/**
 * Water depth is read from a texture of the sea floor over this stretch (m), one texel every
 * DEPTH_TEXEL; past it the sea is open-water deep.
 */
const DEPTH_MAP = TUNNELS
  ? { x0: -5, x1: 11, z0: -5, z1: 18 }
  : LAGOON || BEACH
    ? { x0: -6.5, x1: 6.5, z0: -6.5, z1: 6.5 }
    : { x0: OCEAN_X0, x1: 5, z0: -6, z1: 6 };
/**
 * The water's tint over the shallows and the deep, how clear it is at its thinnest and thickest,
 * and how far the wash of foam runs up the shore (m): turquoise sea off the island and the dunes;
 * the lagoon's calm, tea-green water, darker over the mud, with barely a ripple at its edge; the
 * tunnels' still, clear, dark seep water (and the sea in the cove at the way out).
 */
const SEA_LOOK = { shallow: '0.42, 0.86, 0.82', deep: '0.16, 0.5, 0.66', alpha: '0.35, 0.82', wash: 1 };
const LOOK = TUNNELS
  ? { shallow: '0.3, 0.42, 0.4', deep: '0.08, 0.16, 0.18', alpha: '0.25, 0.8', wash: 0.2 }
  : LAGOON
    ? { shallow: '0.44, 0.74, 0.64', deep: '0.12, 0.36, 0.38', alpha: '0.2, 0.8', wash: 0.4 }
    : SEA_LOOK;
/** Where the water is the sea's rather than LOOK's: in the tunnels, the cove and the tube's flooded mouth (GLSL, of p). */
const OPEN_SEA = TUNNELS ? 'smoothstep(3.3, 4.1, p.y) * smoothstep(2.6, 3.2, p.x)' : '0.0';
const DEPTH_TEXEL = 0.025;

/** Sea-floor depth below the surface (m) at a world (x, z), from the depth texture. */
const DEPTH_GLSL = /* glsl */ `
uniform sampler2D uDepth;
float seaDepth(vec2 p) {
  vec2 uv = (p - vec2(${DEPTH_MAP.x0.toFixed(2)}, ${DEPTH_MAP.z0.toFixed(2)})) / vec2(${(DEPTH_MAP.x1 - DEPTH_MAP.x0).toFixed(2)}, ${(DEPTH_MAP.z1 - DEPTH_MAP.z0).toFixed(2)});
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return ${SEA_DEPTH.toFixed(2)};
  return texture2D(uDepth, uv).r * ${SEA_DEPTH.toFixed(2)};
}
`;

/** Smooth value noise (0 to 1) for the chop's glitter. */
const NOISE_GLSL = /* glsl */ `
float waterHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float waterNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(waterHash(i), waterHash(i + vec2(1.0, 0.0)), f.x), mix(waterHash(i + vec2(0.0, 1.0)), waterHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

/** The sea floor's depth below the surface over DEPTH_MAP, 0 on land, as a one-channel texture (1 = SEA_DEPTH or deeper). */
function depthTexture(): THREE.DataTexture {
  const w = Math.round((DEPTH_MAP.x1 - DEPTH_MAP.x0) / DEPTH_TEXEL);
  const h = Math.round((DEPTH_MAP.z1 - DEPTH_MAP.z0) / DEPTH_TEXEL);
  const data = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = DEPTH_MAP.x0 + ((i + 0.5) / w) * (DEPTH_MAP.x1 - DEPTH_MAP.x0);
      const z = DEPTH_MAP.z0 + ((j + 0.5) / h) * (DEPTH_MAP.z1 - DEPTH_MAP.z0);
      data[j * w + i] = Math.round(255 * Math.min(1, Math.max(0, (WATER_Y - terrainHeight(x, z)) / SEA_DEPTH)));
    }
  }
  const texture = new THREE.DataTexture(data, w, h, THREE.RedFormat);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Surface height above WATER_Y at a point of the sheet (world metres): a few slow crossing
 * swells, plus every live ripple, a packet of rings travelling out from where it started, widening
 * and fading as it goes, in .x. Shared by both shaders. In .y, how strongly a ripple's crest shows
 * there (0 to 1), for the foam lines that make even a gentle ripple readable in the toon shading.
 */
const HEIGHT_GLSL = /* glsl */ `
uniform float uTime;
uniform vec4 uRipples[${MAX_RIPPLES}];
uniform float uRipplesUntil;

float swellHeight(vec2 p) {
  return 0.0016 * sin(dot(p, vec2(9.0, 1.5)) + uTime * 1.1)
       + 0.0011 * sin(dot(p, vec2(17.0, 9.0)) - uTime * 1.3)
       + 0.0008 * sin(dot(p, vec2(-11.0, 23.0)) - uTime * 1.7)
       + 0.0005 * sin(dot(p, vec2(31.0, -26.0)) - uTime * 2.6);
}

vec2 rippleHeight(vec2 p) {
  // Most of the time nothing is rippling: skip the loop over every pixel of the sea.
  if (uTime > uRipplesUntil) return vec2(0.0);
  float h = 0.0;
  float crest = 0.0;
  for (int i = 0; i < ${MAX_RIPPLES}; i++) {
    vec4 r = uRipples[i];
    float age = uTime - r.z;
    float life = ${RIPPLE_LIFE.base.toFixed(2)} + ${RIPPLE_LIFE.perStrength.toFixed(2)} * r.w;
    if (r.w <= 0.0 || age < 0.0 || age > life) continue;
    float d = distance(p, r.xy);
    float front = ${RIPPLE_SPEED.toFixed(3)} * age;
    float width = 0.012 + 0.008 * r.w + 0.03 * age;
    float x = (d - front) / width;
    float t = age / life;
    float ring = exp(-x * x) * cos(${((2 * Math.PI) / RIPPLE_WAVELENGTH).toFixed(2)} * (d - front));
    h += ${RIPPLE_HEIGHT.toFixed(4)} * r.w * (1.0 - t) * (1.0 - t) / (1.0 + 6.0 * front) * ring;
    crest = max(crest, (1.0 - t * t) * (0.5 + 0.5 * min(1.0, r.w)) * ring);
  }
  return vec2(h, crest);
}
`;

/**
 * The sea's surface: a translucent toon sheet from the shore out to the horizon, seen from above
 * and below, that swells gently and carries ripples. Waves and ripples are all computed on the GPU
 * from a time and a short list of ripple origins; the vertices rise and fall with the swells, and
 * each pixel's normal comes from the same height function, so the rings (finer than the grid) shade
 * crisply in the toon light bands. A texture of the sea floor's depth tints it: clear turquoise over
 * the shallows, deep blue further out, with a band of foam washing up and down the waterline.
 */
export class Water {
  readonly mesh: THREE.Mesh;
  private time = 0;
  private next = 0;
  private uniforms = {
    uTime: { value: 0 },
    uRipples: { value: Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uRipplesUntil: { value: -1 },
    uDepth: { value: depthTexture() },
  };

  constructor(scene: THREE.Scene) {
    const material = new THREE.MeshToonMaterial({
      color: 0xffffff,
      gradientMap: toonGradient(),
      transparent: true,
      opacity: 1,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${HEIGHT_GLSL}\nvarying vec2 vWaterXZ;`)
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvWaterXZ = transformed.xz;\ntransformed.y += swellHeight(transformed.xz);',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${HEIGHT_GLSL}\n${DEPTH_GLSL}\n${NOISE_GLSL}\nvarying vec2 vWaterXZ;`)
        .replace(
          '#include <color_fragment>',
          /* glsl */ `#include <color_fragment>
          // Clear over the sand, turquoise in the shallows, deep blue offshore.
          float depth = seaDepth(vWaterXZ);
          vec2 p = vWaterXZ;
          float openSea = ${OPEN_SEA};
          diffuseColor.rgb = mix(
            mix(vec3(${LOOK.shallow}), vec3(${LOOK.deep}), smoothstep(0.02, 0.3, depth)),
            mix(vec3(${SEA_LOOK.shallow}), vec3(${SEA_LOOK.deep}), smoothstep(0.02, 0.3, depth)),
            openSea);
          diffuseColor.a = mix(mix(${LOOK.alpha}, smoothstep(0.0, 0.25, depth)), mix(${SEA_LOOK.alpha}, smoothstep(0.0, 0.25, depth)), openSea);
          // Wash: foam where the water thins out on the sand, sliding up and back with the waves.
          float wash = mix(${LOOK.wash.toFixed(2)}, ${SEA_LOOK.wash.toFixed(2)}, openSea) * (0.004 + 0.003 * sin(uTime * 0.9 + vWaterXZ.y * 2.3) + 0.0015 * sin(uTime * 2.1 - vWaterXZ.y * 5.0));
          float shoreFoam = 1.0 - smoothstep(wash, wash + 0.004, depth);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.96, 0.98, 1.0), 0.75 * shoreFoam);
          diffuseColor.a = max(diffuseColor.a, 0.8 * shoreFoam);
          const float E = 0.0015;
          vec2 dx = vWaterXZ + vec2(E, 0.0);
          vec2 dz = vWaterXZ + vec2(0.0, E);
          float swell = swellHeight(vWaterXZ);
          vec2 rings = rippleHeight(vWaterXZ);
          float h = swell + rings.x;
          vec2 slope = (vec2(swellHeight(dx) + rippleHeight(dx).x, swellHeight(dz) + rippleHeight(dz).x) - h) / E;
          // Foam on ripple crests; the swells' tops a shade lighter, their troughs a shade deeper.
          float foam = smoothstep(0.42, 0.52, rings.y);
          diffuseColor.rgb *= 0.94 + 0.12 * smoothstep(-0.003, 0.003, swell);
          // Sun glitter: the tiny wind chop on the swells catching the sun in short, drifting flecks,
          // only where each fleck is still bigger than a pixel (it would shimmer further off).
          vec2 q = vWaterXZ * vec2(120.0, 75.0);
          float chop = waterNoise(q + vec2(uTime * 1.3, uTime * 0.7)) * waterNoise(q * 0.61 - vec2(uTime * 0.9, uTime * 1.6));
          float fine = 1.0 - smoothstep(0.35, 1.2, length(fwidth(q)));
          float glitter = smoothstep(0.7, 0.78, chop) * fine * smoothstep(-0.002, 0.002, swell);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.98, 1.0), max(0.5 * foam, 0.6 * glitter));
          diffuseColor.a = max(diffuseColor.a, 0.9 * glitter);
          diffuseColor.a = mix(diffuseColor.a, 0.7, foam);`,
        )
        .replace(
          '#include <normal_fragment_begin>',
          /* glsl */ `#include <normal_fragment_begin>
          normal = normalize(mat3(viewMatrix) * vec3(-slope.x, 1.0, -slope.y)) * faceDirection;`,
        );
    };

    const width = SHEET.east - SHEET.west;
    const length = SHEET.south - SHEET.north;
    const geometry = new THREE.PlaneGeometry(width, length, Math.round(width / SHEET.cell), Math.round(length / SHEET.cell))
      .rotateX(-Math.PI / 2)
      .translate(SHEET.west + width / 2, 0, SHEET.north + length / 2);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.position.set(0, WATER_Y, 0);
    // The vertices move a few millimetres; don't let culling use the flat sheet's box.
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.name = 'water';
    scene.add(this.mesh);
  }

  /** Start a ripple at world (x, z), `delay` seconds from now; strength ~0.6 for a gentle touch up to 1.2 for a splash. */
  ripple(x: number, z: number, strength: number, delay = 0) {
    this.uniforms.uRipples.value[this.next].set(x, z, this.time + delay, strength);
    const end = this.time + delay + RIPPLE_LIFE.base + RIPPLE_LIFE.perStrength * strength;
    this.uniforms.uRipplesUntil.value = Math.max(this.uniforms.uRipplesUntil.value, end);
    this.next = (this.next + 1) % MAX_RIPPLES;
  }

  /** Live ripples, newest last, for tests. */
  ripples(): { x: number; z: number; age: number; strength: number }[] {
    const out = [];
    for (let k = 0; k < MAX_RIPPLES; k++) {
      const r = this.uniforms.uRipples.value[(this.next + k) % MAX_RIPPLES];
      const age = this.time - r.z;
      if (r.w > 0 && age >= 0 && age <= RIPPLE_LIFE.base + RIPPLE_LIFE.perStrength * r.w) out.push({ x: r.x, z: r.y, age, strength: r.w });
    }
    return out;
  }

  update(dt: number) {
    this.time += dt;
    this.uniforms.uTime.value = this.time;
  }
}
