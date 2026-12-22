import * as THREE from 'three';
import { SUN_OFFSET } from '../render/scene';
import { WATER_Y } from './shore';

/**
 * Shader pieces for the beach's sea (`Water`, `toonSea`) and the light it throws on the sand under
 * it: world-space noise, the caustic pattern, and the uniforms they share. All computed per pixel,
 * with no textures.
 */

/** Hashing, value noise and fbm over world positions. */
export const SEA_NOISE_GLSL = /* glsl */ `
float rlHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float rlNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(rlHash(i), rlHash(i + vec2(1.0, 0.0)), u.x), mix(rlHash(i + vec2(0.0, 1.0)), rlHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float rlFbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * rlNoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }
  return s;
}
`;

/**
 * Light focused by the moving surface onto whatever is under it: a wobbling net a few centimetres
 * across, as on any sunny sea floor (the usual iterated-trig caustic pattern).
 */
const CAUSTIC_GLSL = /* glsl */ `
float rlCaustic(vec2 p, float t) {
  vec2 q = mod(p * 6.2831, 6.2831) - 250.0;
  vec2 i = q;
  float c = 1.0;
  for (int n = 0; n < 4; n++) {
    float tt = t * (1.0 - 3.5 / float(n + 1));
    i = q + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(q.x / (sin(i.x + tt) / 0.005), q.y / (cos(i.y + tt) / 0.005)));
  }
  c = 1.17 - pow(c / 4.0, 1.4);
  return pow(abs(c), 8.0);
}
`;

/** Shared by the sea and the caustics: the sea's clock (`Water.update` sets it) and the sun's direction. */
export const seaUniforms = {
  uSeaTime: { value: 0 },
  uSeaSun: { value: SUN_OFFSET.clone().normalize() },
};

/**
 * Give the ground's toon material hard-edged caustics under the water: flat patches of light in the
 * cel look's own style, fading in just under the surface and out with depth.
 */
export function causticGround(material: THREE.MeshToonMaterial) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, seaUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSeaWorld;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvSeaWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uSeaTime;\nvarying vec3 vSeaWorld;\n${CAUSTIC_GLSL}`)
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        float seaDepthHere = ${WATER_Y.toFixed(4)} - vSeaWorld.y;
        if (seaDepthHere > 0.0) {
          float caust = rlCaustic(vSeaWorld.xz * 3.0, uSeaTime * 0.6) + 0.6 * rlCaustic(vSeaWorld.xz * 5.3 + 3.1, uSeaTime * 0.45);
          float fade = smoothstep(0.0, 0.01, seaDepthHere) * exp(-seaDepthHere * 4.0);
          reflectedLight.directDiffuse += diffuseColor.rgb * 0.4 * step(0.3, fade) * smoothstep(0.3, 0.34, caust * fade);
        }`,
      );
  };
  material.customProgramCacheKey = () => 'caustic-ground';
}
