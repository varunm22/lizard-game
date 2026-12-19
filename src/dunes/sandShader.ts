import * as THREE from 'three';
import { duneLava, duneRipples, WIND } from './layout';
import { ROCK_DETAIL } from '../render/lavaDetail';

/**
 * Wind ripples on the dunes' open sand, too fine for the ground's 3 cm grid: drawn per pixel in
 * the ground's toon shader as thin shadowed lines across the wind, about 7 cm apart, wavering
 * along their length. Each vertex carries `aSand`, how much its ground shows them (none on lava,
 * down a burrow or wet at the shore). They fade out once they'd be finer than a couple of pixels.
 */
export function rippleAttribute(geo: THREE.BufferGeometry) {
  const pos = geo.getAttribute('position');
  const sand = new Float32Array(pos.count);
  const lava = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    sand[i] = duneRipples(pos.getX(i), pos.getZ(i), pos.getY(i));
    lava[i] = duneLava(pos.getX(i), pos.getZ(i));
  }
  geo.setAttribute('aSand', new THREE.BufferAttribute(sand, 1));
  geo.setAttribute('aLava', new THREE.BufferAttribute(lava, 1));
}

export function rippleSand(material: THREE.Material) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSand;\nattribute float aLava;\nvarying float vSand;\nvarying float vLava;\nvarying vec2 vSandXZ;\nvarying vec3 vGroundAt;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSand = aSand;\nvLava = aLava;\nvGroundAt = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSandXZ = vGroundAt.xz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vSand;\nvarying float vLava;\nvarying vec2 vSandXZ;\nvarying vec3 vGroundAt;\n${SAND_NOISE_GLSL}\n${ROCK_DETAIL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${RIPPLE_GLSL}`);
  };
  material.customProgramCacheKey = () => 'dune-sand';
}

const SAND_NOISE_GLSL = /* glsl */ `
float sandHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float sandNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(sandHash(i), sandHash(i + vec2(1.0, 0.0)), f.x), mix(sandHash(i + vec2(0.0, 1.0)), sandHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

const RIPPLE_GLSL = /* glsl */ `
{
  vec2 wind = vec2(${WIND.x.toFixed(3)}, ${WIND.z.toFixed(3)});
  vec2 across = vec2(-wind.y, wind.x);
  float along = dot(vSandXZ, across);
  float phase = dot(vSandXZ, wind) / 0.07 + 0.5 * sin(along / 0.35) + 0.22 * sin(along / 0.11 + dot(vSandXZ, wind) * 3.0);
  float f = fract(phase);
  // Each ripple: a gentle lit back, a sharp crest, a thin shadowed lee.
  float lee = smoothstep(0.62, 0.78, f) * (1.0 - smoothstep(0.86, 1.0, f));
  float crest = smoothstep(0.4, 0.6, f) * (1.0 - smoothstep(0.6, 0.66, f));
  float fade = 1.0 - smoothstep(0.18, 0.45, fwidth(phase));
  // Dark basalt grains are heavier than the pale coral and shell sand: the wind leaves them lying in
  // the ripples' troughs and in long streaks downwind, so the dark lines thicken where the sand is coarse.
  float coarse = smoothstep(0.35, 0.8, sandNoise(vec2(dot(vSandXZ, wind) / 0.9, along / 0.25)));
  float trough = smoothstep(0.7, 0.85, f) * (1.0 - smoothstep(0.92, 1.0, f));
  diffuseColor.rgb *= 1.0 + vSand * fade * (0.04 * crest - 0.08 * lee - 0.2 * coarse * trough);
  // Broad, soft patches of paler, finer sand.
  float pale = smoothstep(0.45, 0.85, sandNoise(vSandXZ / 0.6 + 7.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.05, 1.04, 1.1), vSand * pale * 0.6);
  // The lava: pahoehoe's rope folds, lobe seams and grain, finer than the ground's grid.
  if (vLava > 0.01) diffuseColor.rgb = mix(diffuseColor.rgb, floorDetail(diffuseColor.rgb, vGroundAt), smoothstep(0.2, 0.8, vLava));
}
`;
