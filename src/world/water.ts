import * as THREE from 'three';
import { toonGradient } from '../render/toon';
import { OCEAN_X0, SEA_DEPTH, WATER_Y } from './shore';
import { terrainHeight } from './terrain';
import { LEVEL } from '../level';
import { PALETTE } from '../render/scene';
import { hazeFog, NOISE_GLSL as REAL_NOISE_GLSL, realUniforms } from '../render/realLook';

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
    ? { shallow: '0.46, 0.72, 0.58', deep: '0.14, 0.38, 0.36', alpha: '0.3, 0.86', wash: 0.4 }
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
        .replace('#include <common>', `#include <common>\n${HEIGHT_GLSL}\n${DEPTH_GLSL}\nvarying vec2 vWaterXZ;`)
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
          // Foam on ripple crests, and a faint glint along the swells' tops.
          float foam = smoothstep(0.42, 0.52, rings.y);
          float glint = smoothstep(0.0029, 0.0031, swell);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.98, 1.0), max(0.5 * foam, 0.2 * glint));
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

  /**
   * The new sea drawn in the cel look's own style (`realLook.ts`, look 'water'): the realistic
   * sea's features in hard-edged bands. Depth tints it in three flat steps; the sky's reflection
   * comes in two bands towards the horizon; sun glints are hard white flecks off the small wind
   * waves; the foam lace along the wash is cut out sharp. The toon light still shades only the
   * swells and ripples, so the fine waves don't speckle its bands.
   */
  toonSeaMaterial(): THREE.MeshToonMaterial {
    const material = new THREE.MeshToonMaterial({
      color: 0xffffff,
      gradientMap: toonGradient(),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const sky = { value: new THREE.Color(PALETTE.sky) };
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms, realUniforms, { uSkyTint: sky });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${HEIGHT_GLSL}\nvarying vec2 vWaterXZ;`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWaterXZ = transformed.xz;\ntransformed.y += swellHeight(transformed.xz);');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\n${HEIGHT_GLSL}\n${DEPTH_GLSL}\n${REAL_NOISE_GLSL}\nvarying vec2 vWaterXZ;\nuniform vec3 uSkyTint;\nuniform vec3 uRealSun;`,
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `#include <color_fragment>
          vec2 p = vWaterXZ;
          float depth = seaDepth(p);
          // Three flat steps of colour and clearness: the thin sheet over the sand, the shallows, the deep.
          float shelf = smoothstep(0.025, 0.03, depth);
          float deep = smoothstep(0.13, 0.14, depth);
          diffuseColor.rgb = mix(mix(vec3(0.5, 0.9, 0.84), vec3(0.2, 0.72, 0.74), shelf), vec3(0.1, 0.42, 0.6), deep);
          diffuseColor.a = mix(mix(0.22, 0.5, shelf), 0.86, deep);
          // Foam lace along the wash's leading edge, and a thin trail behind it, cut out sharp.
          float wash = 0.004 + 0.003 * sin(uTime * 0.9 + p.y * 2.3) + 0.0015 * sin(uTime * 2.1 - p.y * 5.0);
          float lace = rlFbm(p * 45.0 + vec2(uTime * 0.25, -uTime * 0.15));
          float edgeLine = step(abs(depth - wash - 0.001), 0.0012) * step(0.47, lace);
          float trail = step(depth, wash + 0.005) * step(0.0015, depth) * step(abs(lace - 0.55), 0.02);
          float shoreFoam = max(edgeLine, trail);
          const float E = 0.0015;
          vec2 dx = p + vec2(E, 0.0);
          vec2 dz = p + vec2(0.0, E);
          vec2 rings = rippleHeight(p);
          float h = swellHeight(p) + rings.x;
          vec2 slope = (vec2(swellHeight(dx) + rippleHeight(dx).x, swellHeight(dz) + rippleHeight(dz).x) - h) / E;
          // The small wind waves, for the reflection and glints only.
          float t = uTime;
          vec2 fine = slope;
          fine += 0.05 * cos(dot(p, vec2(61.0, 23.0)) - t * 3.1) * vec2(61.0, 23.0) / 65.0;
          fine += 0.04 * cos(dot(p, vec2(-37.0, 71.0)) - t * 3.7) * vec2(-37.0, 71.0) / 80.0;
          fine += 0.03 * cos(dot(p, vec2(113.0, -54.0)) - t * 5.3) * vec2(113.0, -54.0) / 125.0;
          vec2 q = p * 90.0 + vec2(t * 0.6, t * 0.35);
          fine += 0.06 * vec2(rlNoise(q + vec2(0.05, 0.0)) - rlNoise(q - vec2(0.05, 0.0)), rlNoise(q + vec2(0.0, 0.05)) - rlNoise(q - vec2(0.0, 0.05))) / 0.1;
          fine *= smoothstep(0.0, 0.03, depth);
          float foam = max(shoreFoam, step(0.47, rings.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.96, 0.98, 1.0), foam);
          diffuseColor.a = max(diffuseColor.a, 0.9 * foam);`,
        )
        .replace(
          '#include <normal_fragment_begin>',
          /* glsl */ `#include <normal_fragment_begin>
          normal = normalize(mat3(viewMatrix) * vec3(-slope.x, 1.0, -slope.y)) * faceDirection;`,
        )
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `// Seen from above: the sky reflected, in two bands towards the horizon, and the sun's glints.
          if (faceDirection > 0.0) {
            vec3 n = normalize(vec3(-fine.x, 1.0, -fine.y));
            vec3 v = normalize((vec4(-vViewPosition, 0.0) * viewMatrix).xyz);
            float fresnel = pow(1.0 - max(dot(n, -v), 0.0), 5.0);
            float band = 0.35 * smoothstep(0.1, 0.12, fresnel) + 0.35 * smoothstep(0.32, 0.35, fresnel);
            outgoingLight = mix(outgoingLight, uSkyTint, band * (1.0 - foam));
            diffuseColor.a = max(diffuseColor.a, band);
            float glint = step(0.9965, dot(reflect(v, n), uRealSun)) * (1.0 - foam) * smoothstep(0.02, 0.05, depth);
            outgoingLight = mix(outgoingLight, vec3(1.0), glint);
            diffuseColor.a = max(diffuseColor.a, glint);
          }
          #include <opaque_fragment>`,
        );
    };
    return material;
  }

  /**
   * The sea for the realistic look (`render/realLook.ts`): a physically based, glossy surface that
   * reflects the sky and the sun, rippled by several trains of small wind waves and a drifting
   * fine chop (all computed per pixel, no textures). It is clear over the sand and the shallows and
   * absorbs to deep teal with depth, more opaque where seen at a glancing angle, with lacy foam
   * where it runs up the shore. The swells and ripples are the same as the cel sea's.
   */
  realMaterial(): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.04,
      metalness: 0,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms, realUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${HEIGHT_GLSL}\nvarying vec2 vWaterXZ;\nvarying vec3 vRealWorld;`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWaterXZ = transformed.xz;\ntransformed.y += swellHeight(transformed.xz);')
        .replace('#include <fog_vertex>', '#include <fog_vertex>\nvRealWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${HEIGHT_GLSL}\n${DEPTH_GLSL}\n${REAL_NOISE_GLSL}\nvarying vec2 vWaterXZ;\nvarying vec3 vRealWorld;`)
        .replace(
          '#include <color_fragment>',
          /* glsl */ `#include <color_fragment>
          vec2 p = vWaterXZ;
          float depth = seaDepth(p);
          // Light is absorbed on its way down and back: barely tinted over a few millimetres of
          // water, turquoise over the shallows, deep teal offshore.
          float absorb = 1.0 - exp(-depth * 9.0);
          diffuseColor.rgb = mix(vec3(0.08, 0.42, 0.42), vec3(0.005, 0.06, 0.1), smoothstep(0.0, 0.35, depth));
          diffuseColor.a = mix(0.1, 0.95, absorb);
          // Foam where the wash runs up the sand and drains back: a broken line along its leading
          // edge, and thin lace trailing behind it, over a sheet of water too thin to tint.
          float wash = 0.004 + 0.003 * sin(uTime * 0.9 + p.y * 2.3) + 0.0015 * sin(uTime * 2.1 - p.y * 5.0);
          float lace = rlFbm(p * 45.0 + vec2(uTime * 0.25, -uTime * 0.15));
          float edgeLine = smoothstep(0.0025, 0.0, abs(depth - wash - 0.001)) * smoothstep(0.35, 0.5, lace);
          float trail = smoothstep(wash + 0.006, wash, depth) * smoothstep(0.0, 0.002, depth) * smoothstep(0.05, 0.0, abs(lace - 0.55)) * 0.7;
          float shoreFoam = max(edgeLine, trail);
          const float E = 0.0015;
          vec2 dx = p + vec2(E, 0.0);
          vec2 dz = p + vec2(0.0, E);
          vec2 rings = rippleHeight(p);
          float h = swellHeight(p) + rings.x;
          vec2 slope = (vec2(swellHeight(dx) + rippleHeight(dx).x, swellHeight(dz) + rippleHeight(dz).x) - h) / E;
          // Wind waves too small for the mesh: a few trains of short crests and a drifting chop.
          float t = uTime;
          slope += 0.05 * cos(dot(p, vec2(61.0, 23.0)) - t * 3.1) * vec2(61.0, 23.0) / 65.0;
          slope += 0.04 * cos(dot(p, vec2(-37.0, 71.0)) - t * 3.7) * vec2(-37.0, 71.0) / 80.0;
          slope += 0.03 * cos(dot(p, vec2(113.0, -54.0)) - t * 5.3) * vec2(113.0, -54.0) / 125.0;
          slope += 0.025 * cos(dot(p, vec2(-150.0, -97.0)) - t * 6.1) * vec2(-150.0, -97.0) / 178.0;
          vec2 q = p * 90.0 + vec2(t * 0.6, t * 0.35);
          slope += 0.06 * vec2(rlNoise(q + vec2(0.05, 0.0)) - rlNoise(q - vec2(0.05, 0.0)), rlNoise(q + vec2(0.0, 0.05)) - rlNoise(q - vec2(0.0, 0.05))) / 0.1;
          // Calmer right at the edge, where the water is too thin to carry waves.
          slope *= smoothstep(0.0, 0.03, depth);
          float foam = max(0.85 * shoreFoam, 0.6 * smoothstep(0.42, 0.52, rings.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95), foam);
          diffuseColor.a = max(diffuseColor.a, foam);`,
        )
        .replace(
          '#include <normal_fragment_begin>',
          /* glsl */ `#include <normal_fragment_begin>
          normal = normalize(mat3(viewMatrix) * vec3(-slope.x, 1.0, -slope.y)) * faceDirection;`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.9, foam);',
        )
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `// Seen at a glancing angle the surface reflects almost everything, so it hides what is
          // under it; and the sky and sun it reflects must not fade with the water's clearness.
          float fresnel = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 5.0);
          diffuseColor.a = mix(diffuseColor.a, 1.0, fresnel * (1.0 - foam));
          diffuseColor.a = max(diffuseColor.a, min(1.0, dot(reflectedLight.directSpecular + reflectedLight.indirectSpecular, vec3(0.333))));
          #include <opaque_fragment>`,
        );
      hazeFog(shader);
    };
    return material;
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

  /** Seconds the sea has run. */
  get now() {
    return this.time;
  }

  update(dt: number) {
    this.time += dt;
    this.uniforms.uTime.value = this.time;
  }
}
