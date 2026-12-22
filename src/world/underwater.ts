import * as THREE from 'three';
import { FOG, PALETTE, SUN_OFFSET } from '../render/scene';
import { rng } from './noise';
import { WATER_Y, waterDepth } from './shore';
import { terrainHeight, TERRAIN_SIZE } from './terrain';

/**
 * What the sea looks like from inside, in the same flat-banded style as from above (the beach's toon
 * sea, `Water.toonSeaMaterial`, draws its own underside: the bright window to the sky overhead and
 * the mirror beyond it). Here: the water's colour, lighter up toward the surface and deepening
 * below, in three hard bands round the camera rather than one flat wash; the fog in the colour of
 * the middle band, reaching far enough to make out the bottom and the reef; and shafts of sunlight
 * slanting down from the surface, faint and hard-edged.
 */
const FOG_UNDER = { near: 0.0, far: 2.2 };
/** The bands of the water round the camera, from the surface down (sRGB), and where each starts (sine of the angle up). */
const BANDS = [
  { colour: 0x9ee0d8, from: 0.55 },
  { colour: 0x5cc0c0, from: 0.22 },
  { colour: 0x3ea3ae, from: -0.15 },
  { colour: 0x24798c, from: -1 },
];
// Under water (the only fog that starts at the camera) the fog thickens in flat steps, the way the
// sea's colour deepens in steps seen from above: a slight easing at each step keeps the edges from
// crawling as the camera moves. Fog that starts further out (the air's) is left smooth.
THREE.ShaderChunk.fog_fragment = THREE.ShaderChunk.fog_fragment.replace(
  'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
  `if ( fogNear <= 0.0 ) {
		float band = fogFactor * 4.0;
		fogFactor = ( floor( band ) + smoothstep( 0.42, 0.58, fract( band ) ) ) * 0.25;
	}
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );`,
);

/** The fog fades to the band at the horizon. */
const FOG_COLOUR = new THREE.Color(BANDS[2].colour);
/** Sun shafts: how many over the sea, their width (m) and how bright (added light). */
const SHAFTS = 220;
const SHAFT_WIDTH = [0.006, 0.022];
const SHAFT_LIGHT = 0.07;
const SEED = 131;

export class UnderwaterView {
  private dome: THREE.Mesh;
  private shafts: THREE.Mesh | null;
  private time = { value: 0 };

  constructor(scene: THREE.Scene) {
    // A sphere round the camera, coloured in bands by the angle up from the horizon.
    const sphere = new THREE.SphereGeometry(3, 24, 16);
    const pos = sphere.getAttribute('position');
    const colours = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const up = pos.getY(i) / 3;
      c.set(BANDS.find((b) => up >= b.from)!.colour);
      c.toArray(colours, i * 3);
    }
    sphere.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    // Hard bands: each face takes one colour, so the band edges don't smear across a face.
    const flat = sphere.toNonIndexed();
    const fc = flat.getAttribute('color');
    for (let i = 0; i < fc.count; i += 3) {
      const k = [i, i + 1, i + 2].reduce((best, j) => (flat.getAttribute('position').getY(j) > flat.getAttribute('position').getY(best) ? j : best), i);
      for (const j of [i, i + 1, i + 2]) fc.setXYZ(j, fc.getX(k), fc.getY(k), fc.getZ(k));
    }
    this.dome = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    this.dome.name = 'underwater-dome';
    this.dome.renderOrder = -1;
    this.dome.frustumCulled = false;
    this.dome.visible = false;
    scene.add(this.dome);
    this.shafts = this.buildShafts();
    if (this.shafts) scene.add(this.shafts);
  }

  /** Slanting shafts of light from the surface down to the bottom, two crossed strips each, in one mesh. */
  private buildShafts(): THREE.Mesh | null {
    const rand = rng(SEED);
    const half = TERRAIN_SIZE / 2;
    const slant = new THREE.Vector3(-SUN_OFFSET.x, -SUN_OFFSET.y, -SUN_OFFSET.z).normalize();
    const positions: number[] = [];
    const alphas: number[] = [];
    const phases: number[] = [];
    for (let i = 0, made = 0; i < SHAFTS * 20 && made < SHAFTS; i++) {
      const x = (rand() * 2 - 1) * half;
      const z = (rand() * 2 - 1) * half;
      const bottom = terrainHeight(x, z);
      const depth = WATER_Y - bottom;
      if (depth < 0.06 || waterDepth({ x, y: WATER_Y - 0.01, z }) <= 0) continue;
      const w = SHAFT_WIDTH[0] + (SHAFT_WIDTH[1] - SHAFT_WIDTH[0]) * rand();
      const len = depth / Math.max(0.3, -slant.y);
      const top = new THREE.Vector3(x, WATER_Y - 0.002, z);
      const end = top.clone().addScaledVector(slant, len);
      const phase = rand() * 10;
      for (const a of [0, Math.PI / 2]) {
        const side = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(w / 2);
        const quad = [top.clone().sub(side), top.clone().add(side), end.clone().add(side), end.clone().sub(side)];
        for (const k of [0, 1, 2, 0, 2, 3]) {
          positions.push(quad[k].x, quad[k].y, quad[k].z);
          // Bright under the surface, gone by the bottom, in two steps.
          alphas.push(k < 2 ? 1 : 0);
          phases.push(phase);
        }
      }
      made++;
    }
    if (positions.length === 0) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('aShaft', new THREE.Float32BufferAttribute(alphas, 1));
    geometry.setAttribute('aPhase', new THREE.Float32BufferAttribute(phases, 1));
    const material = new THREE.ShaderMaterial({
      uniforms: { uTime: this.time, uLight: { value: new THREE.Color(0xd8fff6).multiplyScalar(SHAFT_LIGHT) } },
      vertexShader: /* glsl */ `
        attribute float aShaft;
        attribute float aPhase;
        varying float vShaft;
        varying float vFlicker;
        varying float vFar;
        uniform float uTime;
        void main() {
          vShaft = aShaft;
          // Each shaft comes and goes as the waves above focus and spread the light.
          vFlicker = 0.5 + 0.5 * sin(uTime * 0.7 + aPhase) * sin(uTime * 0.31 + aPhase * 1.7);
          vec3 p = position;
          // Swaying a little at the bottom as the surface moves.
          p.x += (1.0 - aShaft) * 0.02 * sin(uTime * 0.5 + aPhase);
          vec4 view = modelViewMatrix * vec4(p, 1.0);
          vFar = -view.z;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */ `
        varying float vShaft;
        varying float vFlicker;
        varying float vFar;
        uniform vec3 uLight;
        void main() {
          // Two flat steps down its length, cut off where it fades, and lost in the murk past a metre
          // or so: hard-edged like the rest of the look.
          float s = step(0.25, vShaft) * (0.5 + 0.5 * step(0.65, vShaft)) * step(0.35, vFlicker) * (1.0 - smoothstep(0.6, 1.6, vFar));
          if (s <= 0.0) discard;
          gl_FragColor = vec4(uLight * s, 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'underwater-shafts';
    mesh.visible = false;
    mesh.frustumCulled = false;
    return mesh;
  }

  /** Swap the sky's fog for the sea's when the camera goes under, and back. */
  update(scene: THREE.Scene, camera: THREE.Camera, dt: number) {
    this.time.value += dt;
    const under = waterDepth(camera.position) > 0;
    const fog = scene.fog as THREE.Fog;
    fog.color.copy(under ? FOG_COLOUR : new THREE.Color(PALETTE.sky));
    fog.near = under ? FOG_UNDER.near : FOG.near;
    fog.far = under ? FOG_UNDER.far : FOG.far;
    (scene.background as THREE.Color).copy(fog.color);
    this.dome.visible = under;
    this.dome.position.copy(camera.position);
    if (this.shafts) this.shafts.visible = under;
  }
}
