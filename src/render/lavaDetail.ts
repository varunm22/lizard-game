import * as THREE from 'three';

/**
 * Detail finer than the rock's triangles, worked out per pixel from where the pixel is (the faces are
 * coloured flat, and a face can be a hand across): the lava's high-water lines along the walls, where
 * each level of the flow that drained the tube left a ledge and a glazed line; the cream, yellow and
 * white bacterial mats that speckle the roofs and upper walls of real lava tubes in colonies; and a
 * glassy spatter of sheen on the glaze. It multiplies the lit colour, so it stays in the baked light.
 * `floorDetail` is pahoehoe seen from above: rope folds in lobes, lobe seams, pale chips. The tunnels'
 * rock and lower floor use it, and the open lava on the dunes.
 */
export const ROCK_DETAIL = /* glsl */ `
float rockHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float rockNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(rockHash(i), rockHash(i + vec3(1, 0, 0)), f.x), mix(rockHash(i + vec3(0, 1, 0)), rockHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(rockHash(i + vec3(0, 0, 1)), rockHash(i + vec3(1, 0, 1)), f.x), mix(rockHash(i + vec3(0, 1, 1)), rockHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
// Distance to the nearest of a jittered lattice of spots (cell size 1), and that spot's hash.
vec2 rockSpots(vec3 p) {
  vec3 i = floor(p);
  float best = 9.0, id = 0.0;
  for (int dx = -1; dx <= 1; dx++) for (int dy = -1; dy <= 1; dy++) for (int dz = -1; dz <= 1; dz++) {
    vec3 c = i + vec3(dx, dy, dz);
    vec3 o = c + vec3(rockHash(c), rockHash(c + 17.0), rockHash(c + 31.0));
    float d = length(p - o);
    if (d < best) { best = d; id = rockHash(c + 7.0); }
  }
  return vec2(best, id);
}
vec3 rockDetail(vec3 col, vec3 p) {
  vec3 n = normalize(cross(dFdx(p), dFdy(p)));
  float up = n.y;
  float wall = 1.0 - smoothstep(0.35, 0.75, abs(up));
  // High-water lines: thin, slightly wavy, unevenly spaced, a pale glazed lip over a dark notch.
  float y = p.y + 0.006 * rockNoise(p * vec3(9.0, 0.0, 9.0)) + 0.002 * rockNoise(p * 40.0);
  float level = y / 0.028;
  float k = fract(level);
  float keep = step(0.55, rockHash(vec3(floor(level), 3.0, 1.0))) * smoothstep(0.3, 0.6, rockNoise(p * 3.0 + vec3(0.0, floor(level), 0.0)));
  float lip = smoothstep(0.0, 0.05, k) * (1.0 - smoothstep(0.05, 0.13, k));
  float notch = smoothstep(0.13, 0.17, k) * (1.0 - smoothstep(0.17, 0.3, k));
  col *= 1.0 + wall * keep * (0.22 * lip - 0.28 * notch);
  // Rough, pitted stone at a scale below the faces.
  float grain = rockNoise(p * 160.0) * 0.6 + rockNoise(p * 55.0) * 0.4;
  col *= 0.88 + 0.24 * grain;
  // Bacterial mats: colonies a few centimetres across on roofs and upper walls, each a cluster of
  // dots a few millimetres wide, cream to pale gold, densest where the roof is damp and dark.
  float roof = smoothstep(0.2, -0.5, up);
  float colony = smoothstep(0.6, 0.85, rockNoise(p * 18.0 + 4.0) * 0.75 + rockNoise(p * 50.0) * 0.25) * (0.35 + 0.65 * roof) * (0.4 + 0.6 * wall + roof);
  if (colony > 0.01) {
    vec2 s = rockSpots(p * 170.0);
    float dot1 = 1.0 - smoothstep(0.12 + 0.25 * colony, 0.24 + 0.3 * colony, s.x);
    float mat = clamp(dot1 * step(0.2, s.y) * smoothstep(0.0, 0.3, colony), 0.0, 1.0);
    vec3 tint = mix(vec3(2.7, 2.65, 2.4), vec3(2.5, 2.2, 1.5), smoothstep(0.82, 0.95, s.y));
    col = mix(col, col * tint, mat);
  }
  // A glassy glint here and there on the glaze.
  float glint = step(0.985, rockHash(floor(p * 420.0))) * (0.5 + 0.5 * wall);
  col *= 1.0 + 0.6 * glint;
  return col;
}
// The lower floor: ropy pahoehoe that set as the tube drained, in lobes whose ropes curve across the
// flow, a scatter of pale chips fallen from the roof, and the same pitted grain.
vec3 floorDetail(vec3 col, vec3 p) {
  float lobe = rockNoise(vec3(p.xz * 6.0, 2.0));
  float a = 9.0 * rockNoise(vec3(p.xz * 1.1, 5.0));
  vec2 dir = vec2(cos(a), sin(a));
    float along = dot(p.xz, dir) + 0.01 * rockNoise(vec3(p.xz * 18.0, 8.0));
  float phase = along / 0.028;
  float rope = pow(0.5 + 0.5 * sin(phase * 6.2832), 3.0) * 2.0 - 0.5;
  float sharp = 1.0 - smoothstep(0.2, 0.5, fwidth(phase));
  col *= 1.0 + 0.16 * rope * sharp * smoothstep(0.35, 0.6, lobe);
  col *= 1.0 - 0.3 * (1.0 - smoothstep(0.02, 0.06, abs(lobe - 0.33)));
  float grain = rockNoise(p * 160.0) * 0.6 + rockNoise(p * 55.0) * 0.4;
  col *= 0.88 + 0.24 * grain;
  vec2 s = rockSpots(vec3(p.xz * 140.0, 0.5));
  float chip = (1.0 - smoothstep(0.1, 0.16, s.x)) * step(0.7, s.y) * smoothstep(0.4, 0.7, rockNoise(vec3(p.xz * 9.0, 11.0)));
  col *= 1.0 + 0.7 * chip;
  return col;
}
`;

/**
 * Pahoehoe detail on a toon ground whose geometry carries `aLava` (how bare-lava each vertex is):
 * rope folds, lobe seams, grain and chips, finer than the ground's grid, faded in with the lava.
 */
export function lavaGround(material: THREE.Material, waterY: number) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLava;\nvarying float vLava;\nvarying vec3 vGroundAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLava = aLava;\nvGroundAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vLava;\nvarying vec3 vGroundAt;\n${ROCK_DETAIL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
  // Only where the ground is bare rock out of the water: sand washed over the lava, and the sea bed, keep their own look.
  float bare = smoothstep(0.2, 0.8, vLava) * (1.0 - smoothstep(0.16, 0.3, dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)))) * smoothstep(${(waterY - 0.012).toFixed(4)}, ${(waterY + 0.002).toFixed(4)}, vGroundAt.y);
  if (bare > 0.01) diffuseColor.rgb = mix(diffuseColor.rgb, floorDetail(diffuseColor.rgb, vGroundAt), bare);`,
      );
  };
  material.customProgramCacheKey = () => 'lava-ground';
}
