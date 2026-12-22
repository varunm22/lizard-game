import * as THREE from 'three';
import type { CelRenderer } from './cel';
import { SUN_OFFSET } from './scene';
import { toonGradient } from './toon';

/**
 * A trial "realistic" look, switchable against the bold cel look (`cel.ts`), which stays the default.
 * Nothing here downloads anything: the sky, the light it throws on everything, the water's surface,
 * wet sand and the caustics on the sea floor are all computed by small shader programs.
 *
 * - The sky is a gradient dome with a sun, drawn into a blurred environment map once at start, which
 *   lights every surface softly from the sky and gives shiny ones (wet sand, the sea) reflections.
 * - Every toon material gets a physically based twin (same colours, textures and shader patches),
 *   swapped in while the look is on. Each frame the twins copy what game code changes on the
 *   originals (colour, fades, visibility), so nothing else needs to know which look is showing.
 * - Anything near the waterline darkens and turns glossy where the waves wet it; anything under the
 *   water gets moving caustics.
 * - The frame is drawn straight to the screen with tone mapping (Khronos neutral, which keeps colours' hue) instead of the outline pass.
 */
export type Look = 'cel' | 'water' | 'real';
/** V steps through them in this order. 'water' is the cel look with the new sea and caustics drawn in its own hard-edged style. */
const LOOKS: Look[] = ['cel', 'water', 'real'];
const LOOK_NAMES: Record<Look, string> = { cel: 'cel', water: 'cel + new sea', real: 'realistic' };

/** Horizon haze, which the fog fades into, and the sky overhead (linear RGB). */
const HAZE = new THREE.Color(0.5, 0.68, 0.88);
const ZENITH = new THREE.Color(0.07, 0.2, 0.62);
/** Light in the real look, replacing the cel look's (which bands its shading and so wants it brighter). */
const SUN = { colour: new THREE.Color(1, 0.9, 0.76), intensity: 3.2 };
const SKY_FILL = 0.1;
/** How strongly the sky's environment lights and reflects. */
const ENV = 0.45;
const EXPOSURE = 1.0;

/** World-space helpers shared by every converted material: hashing, value noise and fbm. */
export const NOISE_GLSL = /* glsl */ `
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
 * Light focused by the moving surface onto whatever is under it: a bright, wobbling net of lines a
 * few centimetres across, as on any sunny sea floor. (The usual iterated-trig caustic pattern.)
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

/** Uniforms every converted material shares: time, the sea's level, the camera's world matrix. */
export const realUniforms = {
  uRealTime: { value: 0 },
  uRealWaterY: { value: -1e6 },
  uRealCamWorld: { value: new THREE.Matrix4() },
  uRealHaze: { value: HAZE },
  uRealZenith: { value: ZENITH },
  uRealSun: { value: SUN_OFFSET.clone().normalize() },
  /** 1 with the camera under the water, where the fog is the water's own colour, not the sky's. */
  uRealUnder: { value: 0 },
};

/** The sky's colour (linear) looking along d: shared by the dome and the haze things fade into. */
const SKY_GLSL = /* glsl */ `
uniform vec3 uRealHaze, uRealZenith, uRealSun;
uniform float uRealUnder;
vec3 rlSky(vec3 d) {
  float up = max(d.y, 0.0);
  vec3 c = mix(uRealHaze, uRealZenith, pow(up, 0.55));
  float s = max(dot(d, uRealSun), 0.0);
  return c + vec3(1.0, 0.9, 0.7) * (0.35 * pow(s, 12.0) + 0.8 * pow(s, 200.0));
}
`;

/**
 * Replace a material's fog with aerial haze: what is far off fades into the colour of the sky
 * behind it, tone mapped like the sky, rather than into one flat colour. Needs vRealWorld.
 */
export function hazeFog(shader: { fragmentShader: string }) {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${SKY_GLSL}`)
    .replace(
      '#include <fog_fragment>',
      /* glsl */ `#ifdef USE_FOG
      float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
      vec3 hazeSky = rlSky(normalize(vRealWorld - cameraPosition));
      #ifdef TONE_MAPPING
      hazeSky = toneMapping(hazeSky);
      #endif
      hazeSky = linearToOutputTexel(vec4(hazeSky, 1.0)).rgb;
      gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(hazeSky, fogColor, uRealUnder), fogFactor);
      #endif`,
    );
}

/** A material converted for the real look: wet near the water, caustics under it. */
function patchReal(material: THREE.Material, opts: { wet: boolean; caustics: boolean; grain?: boolean; toon?: boolean }) {
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, realUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uRealCamWorld;\nvarying vec3 vRealWorld;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvRealWorld = (uRealCamWorld * mvPosition).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform float uRealTime;\nuniform float uRealWaterY;\nvarying vec3 vRealWorld;\n${NOISE_GLSL}\n${CAUSTIC_GLSL}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        float rlAbove = vRealWorld.y - uRealWaterY;
        ${
          opts.grain
            ? /* glsl */ `
        // Sand grains and the odd shell fleck, finer than the ground's mesh.
        float grain = rlNoise(vRealWorld.xz * 900.0) * 0.6 + rlNoise(vRealWorld.xz * 260.0) * 0.4;
        // The cel look's colours are pale for its bright bands; real coral sand reflects about half the light.
        diffuseColor.rgb *= 0.8 * (0.9 + 0.2 * grain);`
            : ''
        }
        ${
          opts.wet
            ? /* glsl */ `
        // Wet where the wash reaches: darker and glossy, drying in patches above it.
        // (Skipped well above the water, which is most of the screen.)
        if (rlAbove < 0.04) {
          float rlWash = 0.006 + 0.004 * sin(uRealTime * 0.9 + vRealWorld.z * 2.3) + 0.0015 * sin(uRealTime * 2.1 - vRealWorld.z * 5.0);
          float rlWet = smoothstep(rlWash + 0.014 + 0.01 * rlFbm(vRealWorld.xz * 14.0), rlWash, rlAbove);
          diffuseColor.rgb *= mix(1.0, 0.58, rlWet);
          roughnessFactor = mix(roughnessFactor, 0.12, rlWet * smoothstep(-0.01, 0.0, rlAbove));
        }`
            : ''
        }`,
      )
      .replace(
        '#include <lights_fragment_end>',
        opts.caustics
          ? /* glsl */ `#include <lights_fragment_end>
        // Caustics fade in just under the surface and out with depth.
        float rlDepth = uRealWaterY - vRealWorld.y;
        if (rlDepth > 0.0) {
          float rlCaust = rlCaustic(vRealWorld.xz * 3.0, uRealTime * 0.6) + 0.6 * rlCaustic(vRealWorld.xz * 5.3 + 3.1, uRealTime * 0.45);
          float rlFade = smoothstep(0.0, 0.01, rlDepth) * exp(-rlDepth * 4.0);
        ${
          opts.toon
            ? `// In the cel look: flat, hard-edged bands of light, like the toon shading's own.
          reflectedLight.directDiffuse += diffuseColor.rgb * 0.4 * step(0.3, rlFade) * smoothstep(0.3, 0.34, rlCaust * rlFade);`
            : 'reflectedLight.directDiffuse += diffuseColor.rgb * min(rlCaust, 2.0) * 1.6 * rlFade;'
        }
        }`
          : '#include <lights_fragment_end>',
      );
    if (!opts.toon) hazeFog(shader);
  };
  material.customProgramCacheKey = () => `${key.call(material)}-real${opts.wet ? 'w' : ''}${opts.caustics ? 'c' : ''}${opts.grain ? 'g' : ''}${opts.toon ? 't' : ''}`;
}

/** The physically based twin of a toon (or other) material, with the same colour, texture and shader patches. */
function standardTwin(src: THREE.Material): THREE.Material {
  const s = src as THREE.MeshToonMaterial;
  if (!(s as THREE.Material & { isMeshToonMaterial?: boolean }).isMeshToonMaterial) return src;
  const m = new THREE.MeshStandardMaterial({
    color: s.color,
    map: s.map,
    vertexColors: s.vertexColors,
    side: s.side,
    transparent: s.transparent,
    opacity: s.opacity,
    depthWrite: s.depthWrite,
    alphaTest: s.alphaTest,
    name: s.name,
    roughness: 0.8,
    metalness: 0,
  });
  // The toon material's patches (plant bending, joined creature parts, line weights) apply as they are.
  m.onBeforeCompile = s.onBeforeCompile.bind(s);
  m.customProgramCacheKey = s.customProgramCacheKey.bind(s);
  patchReal(m, { wet: true, caustics: true });
  return m;
}

/** A sky dome: haze at the horizon fading to blue overhead, a sun with a glow, and the fog's colour below. */
function skyDome(): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    uniforms: realUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        // On the far plane, just inside it, so it is behind everything and never clipped.
        p.z = p.w * 0.99999;
        gl_Position = p;
      }`,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = rlSky(d) + vec3(30.0) * smoothstep(0.9993, 0.9996, dot(d, uRealSun));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), material);
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  dome.name = 'sky';
  return dome;
}

/**
 * Switches a stage between the cel look and the real one, and draws its frames. Overrides let a
 * mesh use a purpose-built material in the real look (the sea, the sand) instead of the generic twin.
 */
export class LookSwitch {
  look: Look = 'cel';
  onChange: ((look: Look) => void) | null = null;
  private dome = skyDome();
  private env: THREE.Texture;
  private twins = new WeakMap<THREE.Material, THREE.Material>();
  private swapped = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private overrides: Record<Look, Map<THREE.Mesh, THREE.Material>> = { cel: new Map(), water: new Map(), real: new Map() };
  private cel: { sun: number; sunColour: THREE.Color; sky: number };
  private button: HTMLButtonElement;
  /** Frames drawn and when counting started, for the frame rate shown on the button. */
  private frames = 0;
  private since = 0;
  private fps = 0;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private sky: THREE.HemisphereLight,
    private sun: THREE.DirectionalLight,
    private celRenderer: CelRenderer,
    waterY: number,
  ) {
    realUniforms.uRealWaterY.value = waterY;
    this.cel = { sun: sun.intensity, sunColour: sun.color.clone(), sky: sky.intensity };
    // The sky, blurred for every roughness, once: it lights and reflects in everything.
    const pmrem = new THREE.PMREMGenerator(renderer);
    const skyScene = new THREE.Scene();
    const envDome = skyDome();
    envDome.scale.setScalar(10);
    skyScene.add(envDome);
    renderer.toneMapping = THREE.NoToneMapping;
    this.env = pmrem.fromScene(skyScene, 0.02).texture;
    pmrem.dispose();
    this.dome.visible = false;
    this.dome.scale.setScalar(camera.far * 0.9);
    scene.add(this.dome);

    this.button = document.createElement('button');
    this.button.style.cssText =
      'position:fixed;right:16px;top:52px;padding:5px 12px;border:0;border-radius:9px;background:#fffc;cursor:pointer;' +
      'font:600 13px system-ui,sans-serif;color:#2f3a2a;box-shadow:0 1px 4px #0002';
    const next = () => this.set(LOOKS[(LOOKS.indexOf(this.look) + 1) % LOOKS.length]);
    this.button.addEventListener('click', next);
    document.body.appendChild(this.button);
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyV' && !e.repeat) next();
    });
    const asked = new URLSearchParams(location.search).get('look');
    this.set(LOOKS.includes(asked as Look) ? (asked as Look) : 'cel');
  }

  /** Draw `mesh` with `material` in the given look. */
  override(mesh: THREE.Mesh, material: THREE.Material, look: Look = 'real') {
    this.overrides[look].set(mesh, material);
    if (this.look === look) this.swapIn();
  }

  set(look: Look) {
    this.look = look;
    const real = look === 'real';
    this.fps = 0;
    this.frames = 0;
    this.since = performance.now();
    this.label();
    this.renderer.toneMapping = real ? THREE.NeutralToneMapping : THREE.NoToneMapping;
    this.renderer.toneMappingExposure = EXPOSURE;
    this.scene.environment = real ? this.env : null;
    this.scene.environmentIntensity = ENV;
    this.sun.intensity = real ? SUN.intensity : this.cel.sun;
    this.sun.color.copy(real ? SUN.colour : this.cel.sunColour);
    this.sky.intensity = real ? SKY_FILL : this.cel.sky;
    this.dome.visible = real;
    for (const [mesh, original] of this.swapped) mesh.material = original;
    this.swapped.clear();
    this.swapIn();
    this.onChange?.(look);
  }

  /**
   * Put every mesh's material for this look on, remembering its own; meshes added since are picked up
   * each frame. The real look swaps every mesh; the others only those with an override.
   */
  private swapIn() {
    const overrides = this.overrides[this.look];
    if (this.look !== 'real' && overrides.size === 0) return;
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh === this.dome) return;
      if (this.look !== 'real' && !overrides.has(mesh)) return;
      const current = mesh.material;
      const original = this.swapped.get(mesh);
      // Game code may give a mesh a new material (a tint, a fade): take it as the new original.
      if (original !== undefined) {
        const expected = Array.isArray(original) ? original.map((m) => this.twins.get(m)) : this.twins.get(original);
        const same = Array.isArray(expected) && Array.isArray(current) ? expected.every((m, i) => m === current[i]) : expected === current || overrides.get(mesh) === current;
        if (same) return;
      }
      this.swapped.set(mesh, current);
      const override = overrides.get(mesh);
      if (override) {
        mesh.material = override;
        return;
      }
      const twin = (m: THREE.Material) => {
        let t = this.twins.get(m);
        if (!t) this.twins.set(m, (t = standardTwin(m)));
        return t;
      };
      mesh.material = Array.isArray(current) ? current.map(twin) : twin(current);
    });
  }

  /** Copy what game code changes on the originals each frame (colours, fades) onto the twins. */
  private sync() {
    for (const original of this.swapped.values()) {
      for (const m of Array.isArray(original) ? original : [original]) {
        const t = this.twins.get(m) as THREE.MeshStandardMaterial | undefined;
        if (!t || t === m) continue;
        const s = m as THREE.MeshToonMaterial;
        t.color.copy(s.color);
        t.opacity = s.opacity;
        t.visible = s.visible;
        if (t.transparent !== s.transparent || t.map !== s.map) {
          t.transparent = s.transparent;
          t.map = s.map;
          t.needsUpdate = true;
        }
        t.depthWrite = s.depthWrite;
      }
    }
  }

  /** The button: the look showing and its frame rate here, so the two can be compared on this machine. */
  private label() {
    const name = LOOK_NAMES[this.look];
    // (Not in tests, where frames are drawn one at a time on demand.)
    const fps = this.fps && !new URLSearchParams(location.search).has('test') ? ` · ${this.fps} fps` : '';
    this.button.textContent = `Look: ${name} (V)${fps}`;
  }

  /** Draw the frame in the current look. `time` drives the water's wash and the caustics. */
  render(time: number) {
    const now = performance.now();
    this.frames++;
    if (now - this.since > 1000) {
      // (The browser caps it at the screen's refresh rate.)
      this.fps = Math.round((this.frames * 1000) / (now - this.since));
      this.frames = 0;
      this.since = now;
      this.label();
    }
    this.swapIn();
    realUniforms.uRealTime.value = time;
    realUniforms.uRealCamWorld.value.copy(this.camera.matrixWorld);
    if (this.look !== 'real') {
      this.celRenderer.render(this.scene, this.camera);
      return;
    }
    this.sync();
    const under = this.camera.position.y < realUniforms.uRealWaterY.value;
    realUniforms.uRealUnder.value = under ? 1 : 0;
    this.dome.visible = !under;
    this.dome.position.copy(this.camera.position);
    this.renderer.info.reset();
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.scene, this.camera);
  }

  /** The ground in the cel look with the new sea: hard-edged caustics under the water. */
  static toonGround(): THREE.MeshToonMaterial {
    const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() });
    patchReal(m, { wet: false, caustics: true, toon: true });
    return m;
  }

  /** The real look's ground: wet sand at the waterline, sand grain, caustics under the water. */
  static ground(): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    patchReal(m, { wet: true, caustics: true, grain: true });
    return m;
  }
}
