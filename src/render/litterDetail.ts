import type * as THREE from 'three';

/**
 * Leaf litter on the ground, drawn per pixel on a toon ground whose geometry carries `aLitter` (how
 * much of each vertex is forest floor): the carpet of small dead leaves and leaf pieces between the
 * modelled ones (`world/forestFloor.ts`), finer than the ground's 3 cm grid. Two layers of leaves on
 * jittered lattices, each leaf a pointed oval at its own angle, size and shade of brown, a dark rim
 * where it overlies the one under, and the soil dark between them. Where a leaf is smaller than a
 * couple of pixels it fades to the litter's average, so the far ground doesn't shimmer.
 */
const LITTER_DETAIL = /* glsl */ `
float litterHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
// One layer of leaves on a lattice of cell size 1: coverage of the nearest leaf (0..1), its shade, and how near its rim.
vec3 litterLayer(vec2 p, float seed) {
  vec2 i = floor(p);
  vec3 best = vec3(0.0, 0.0, 0.0);
  float top = -1.0;
  for (int dx = -1; dx <= 1; dx++) for (int dy = -1; dy <= 1; dy++) {
    vec2 c = i + vec2(dx, dy);
    float h = litterHash(c + seed);
    vec2 o = c + vec2(litterHash(c + seed + 3.1), litterHash(c + seed + 7.7));
    float a = h * 6.2832;
    vec2 d = p - o;
    vec2 q = vec2(cos(a) * d.x + sin(a) * d.y, -sin(a) * d.x + cos(a) * d.y);
    float len = 0.4 + 0.75 * litterHash(c + seed + 11.3);
    float wid = len * (0.22 + 0.16 * litterHash(c + seed + 5.9));
    // A leaf: widest a third of the way from its base (-x), drawn out to a point at its tip (+x),
    // bent a little along its midrib.
    q.y += 0.25 * wid * (q.x / len) * (q.x / len) * (litterHash(c + seed + 9.1) - 0.5) * 4.0;
    float t = clamp(q.x / len, -1.0, 1.0);
    float u = (t + 1.0) * 0.5;
    float hw = wid * pow(sin(3.14159 * pow(u, 0.7)), 0.8);
    float inside = hw - abs(q.y);
    float cover = step(0.0, inside) * step(abs(q.x), len) * step(0.25, litterHash(c + seed + 2.3));
    if (cover > 0.0 && h > top) {
      top = h;
      best = vec3(1.0, litterHash(c + seed + 13.7), 1.0 - smoothstep(0.0, 0.06, inside));
    }
  }
  return best;
}
vec3 litterDetail(vec3 col, vec2 p, float amount) {
  // Leaves a couple of centimetres long, two layers; the top one wins.
  vec2 s = p / 0.022;
  float blur = smoothstep(0.08, 0.35, fwidth(s.x) + fwidth(s.y));
  vec3 under = litterLayer(s, 0.0);
  vec3 over = litterLayer(s * 1.13 + 17.0, 40.0);
  vec3 leaf = over.x > 0.0 ? over : under;
  // Shades of dead leaf (linear colour): tan, brown, dark brown, now and then ochre or grey, a
  // little of the ground's own colour mixed in so they sit in it.
  float k = leaf.y;
  vec3 tone = k < 0.35 ? vec3(0.30, 0.20, 0.10) : k < 0.7 ? vec3(0.19, 0.11, 0.05) : k < 0.88 ? vec3(0.09, 0.06, 0.035) : k < 0.95 ? vec3(0.42, 0.28, 0.08) : vec3(0.26, 0.23, 0.18);
  tone = mix(tone, col, 0.25);
  vec3 lit = leaf.x > 0.0 ? tone * (1.0 - 0.4 * leaf.z * (over.x > 0.0 && under.x > 0.0 ? 1.0 : 0.5)) : col * 0.7;
  // Far off: the average of leaves and soil.
  lit = mix(lit, col * 1.02, blur);
  return mix(col, lit, amount);
}
`;

/**
 * Add the leaf litter to a toon ground material (after any other patch on it, such as `lavaGround`).
 * The geometry needs an `aLitter` attribute.
 */
export function litterGround(material: THREE.Material) {
  const patch = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    patch.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLitter;\nvarying float vLitter;\nvarying vec3 vLitterAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLitter = aLitter;\nvLitterAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vLitter;\nvarying vec3 vLitterAt;\n${LITTER_DETAIL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
  if (vLitter > 0.02) diffuseColor.rgb = litterDetail(diffuseColor.rgb, vLitterAt.xz, smoothstep(0.02, 0.6, vLitter));`,
      );
  };
  material.customProgramCacheKey = () => `${key.call(material)}-litter`;
}
