import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { loadGltf } from '../render/gltf';
import { FLOORS, JAMEO, rockColour, rockShade, SKYLIGHTS, TOP } from './layout';

/**
 * Detail finer than the rock's triangles, worked out per pixel from where the pixel is (the faces are
 * coloured flat, and a face can be a hand across): the lava's high-water lines along the walls, where
 * each level of the flow that drained the tube left a ledge and a glazed line; the cream, yellow and
 * white bacterial mats that speckle the roofs and upper walls of real lava tubes in colonies; and a
 * glassy spatter of sheen on the glaze. It multiplies the lit colour, so it stays in the baked light.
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

/** Colour of the rock's inside (its back faces). */
const ROCK_INSIDE = [0.025, 0.021, 0.018];

/**
 * The tunnels' rock (`tunnels.glb`, from `assets-src/tunnels.py`): one mesh of every wall, roof and
 * upper floor, coloured here from the baked light and drawn unlit. The same triangles are its
 * collider, so the lizard stands on exactly what is drawn. Internal edges are fixed up so the
 * lizard's capsule slides over the seams of the upper floor's triangles without catching.
 */
export async function buildRock(url: string, scene: THREE.Scene, world: RAPIER.World) {
  const gltf = await loadGltf(url);
  let geometry: THREE.BufferGeometry | null = null;
  gltf.scene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) geometry = (o as THREE.Mesh).geometry;
  });
  const geo = geometry! as THREE.BufferGeometry;
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  // Drawn faceted, each face coloured for where it faces, so every lump, ledge and broken block reads.
  const flat = geo.toNonIndexed();
  const fpos = flat.getAttribute('position') as THREE.BufferAttribute;
  // The generator's ambient occlusion, in the colour attribute.
  const ao = flat.getAttribute('color') as THREE.BufferAttribute | undefined;
  const colours = new Float32Array(fpos.count * 3);
  const c = new THREE.Color();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const d = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < fpos.count; i += 3) {
    a.fromBufferAttribute(fpos, i);
    b.fromBufferAttribute(fpos, i + 1);
    d.fromBufferAttribute(fpos, i + 2);
    n.subVectors(b, a).cross(d.clone().sub(a)).normalize();
    const occ = ao ? (ao.getX(i) + ao.getX(i + 1) + ao.getX(i + 2)) / 3 : 1;
    a.add(b).add(d).divideScalar(3);
    rockColour(a.x, a.y, a.z, n.y, c);
    c.multiplyScalar(rockShade(n.x, n.y, n.z, occ));
    for (let k = 0; k < 3; k++) c.toArray(colours, (i + k) * 3);
  }
  flat.deleteAttribute('normal');
  flat.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  // Back faces are the rock's inside: should the camera ever graze into the rock, it sees dark
  // stone there rather than straight through to the sky and the tubes beyond.
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRockAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vRockAt = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vRockAt;\n${ROCK_DETAIL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
  diffuseColor.rgb = rockDetail(diffuseColor.rgb, vRockAt);
  if (!gl_FrontFacing) diffuseColor.rgb = vec3(${ROCK_INSIDE.map((v) => v.toFixed(3)).join(', ')});`,
      );
  };
  const mesh = new THREE.Mesh(flat, material);
  mesh.name = 'rock';
  scene.add(mesh);

  const vertices = new Float32Array(pos.array as ArrayLike<number>);
  const indices = new Uint32Array(geo.getIndex()!.array as ArrayLike<number>);
  const collider = world.createCollider(
    RAPIER.ColliderDesc.trimesh(vertices, indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(1),
  );
  return { mesh, collider };
}

/**
 * Shafts of sunlight down each skylight and into the jameo: open cylinders slanted along the sun,
 * brightest at the top and fading down, added over the scene and never writing depth, so they read
 * as light in dusty air.
 */
export function buildSunbeams(scene: THREE.Scene, sun: THREE.Vector3) {
  const group = new THREE.Group();
  group.name = 'sunbeams';
  const material = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 } },
    vertexShader: /* glsl */ `
      varying float vUp;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vUp = uv.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float time;
      varying float vUp;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        float face = abs(dot(normalize(vNormal), normalize(vView)));
        float a = 0.09 * smoothstep(0.0, 0.7, vUp) * (0.35 + 0.65 * face * face) * (0.9 + 0.1 * sin(vUp * 30.0 + time * 0.7));
        gl_FragColor = vec4(1.0, 0.93, 0.74, a);
      }`,
    transparent: true,
    depthWrite: false,
    // Seen from outside only: from inside a shaft the beam would haze the whole view.
    side: THREE.FrontSide,
    blending: THREE.AdditiveBlending,
  });
  const slant = sun.clone().normalize();
  for (const s of [...SKYLIGHTS.map((s) => ({ ...s, floor: FLOORS[1] })), { ...JAMEO, r: JAMEO.r * 0.75, floor: FLOORS[0] }]) {
    const height = TOP - s.floor;
    const along = height / slant.y;
    const geometry = new THREE.CylinderGeometry(s.r * 0.85, s.r * 0.85, along, 24, 1, true).translate(0, along / 2, 0);
    const beam = new THREE.Mesh(geometry, material);
    // Stand it on the sunlit patch, leaning back toward the sun.
    beam.position.set(s.x - (slant.x * height) / slant.y, s.floor, s.z - (slant.z * height) / slant.y);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), slant);
    beam.renderOrder = 5;
    beam.frustumCulled = false;
    group.add(beam);
  }
  scene.add(group);
  return { group, material };
}
