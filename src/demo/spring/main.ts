import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { FIXED_DT, startLoop } from '../../loop';
import { createScene, followSun } from '../../render/scene';
import { CelRenderer } from '../../render/cel';
import { buildTerrain, PLAYER_GROUP, terrainHeight } from '../../world/terrain';
import { buildObstacles, covers } from '../../world/obstacles';
import { buildProps } from '../../world/props';
import { Algae } from '../../world/algae';
import { loadReefKit, Reef } from '../../world/reef';
import { SPAWN, START } from '../../world/layout';
import { UnderwaterView } from '../../world/underwater';
import { Water } from '../../world/water';
import { Splashes } from '../../world/splashes';
import { Plants } from '../../world/plants';
import { ForestFloor } from '../../world/forestFloor';
import { clearForPuzzle, puzzleGround } from '../../island/layout';
import { WATER_Y } from '../../world/shore';
import { Input, type InputState } from '../../input';
import { MovementStateMachine } from '../../player/state';
import { LizardModel } from '../../player/lizardModel';
import { LizardVisual } from '../../player/visual';
import type { PlayerController } from '../../player/controller';
import { FollowCamera } from '../../camera/followCamera';
import { OccluderFade } from '../../camera/occluderFade';
import { RIDE, SpringLizard } from './springLizard';
import { LooseThings } from './loose';
import lizardUrl from '../../assets/lizard.glb?url';
import plantsUrl from '../../assets/plants.glb?url';
import propsUrl from '../../assets/props.glb?url';
import reefUrl from '../../assets/reef.glb?url';
import litterUrl from '../../assets/litter.glb?url';

/**
 * Spring demo: the island stage's south shore and sea, as in the game, with the lizard on a
 * spring-suspended dynamic body (`SpringLizard`) instead of the game's character controller. No
 * creatures, bars or puzzle: only moving about, to compare how it feels. Same keys as the game.
 */
async function demo() {
  await (RAPIER as { init?: () => Promise<void> }).init?.();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  // Tolerances for a world of 10 cm things, not 1 m ones.
  world.lengthUnit = 0.1;
  world.numSolverIterations = 8;

  const { renderer, scene, camera, sun, sky } = createScene(document.body);
  const cel = new CelRenderer(renderer, sky, sun);
  const terrain = buildTerrain(scene, world);
  const landmarks = buildObstacles(scene, world);
  const props = await buildProps(propsUrl, scene, world, landmarks);
  const laidOut = [...landmarks, ...props.obstacles];
  const kept = clearForPuzzle(props.obstacles, scene, world);
  const obstacles = [...landmarks, ...kept];
  const algae = new Algae(scene, props.algae, laidOut);
  const reefKit = await loadReefKit(reefUrl);
  const reef = new Reef(scene, reefKit.geometry, laidOut, (x, z) => algae.all().some((p) => Math.abs(p.x - x) < 0.03 && Math.abs(p.z - z) < 0.03));
  const water = new Water(scene);
  const underwater = new UnderwaterView(scene);
  cel.waterY = WATER_Y;
  const splashes = new Splashes(water);
  const open = (x: number, z: number) => !laidOut.some((o) => covers(o, x, z, 0.015));
  const plants = await Plants.load(plantsUrl, scene, world, open, SPAWN);
  const forestFloor = await ForestFloor.load(litterUrl, scene, world, { placed: obstacles, keepClear: puzzleGround, ground: terrain.children[0] as THREE.Mesh });
  obstacles.push(...forestFloor.obstacles);
  for (const p of [...plants.all]) {
    if (forestFloor.obstacles.some((o) => covers(o, p.x, p.z, 0.006))) plants.eat(p);
  }

  const startFeet = () => new THREE.Vector3(START.x, terrainHeight(START.x, START.z), START.z);
  const player = new SpringLizard(world, startFeet(), START.yaw, (PLAYER_GROUP << 16) | 0xffff);
  // The game's drawing reads the same fields off its controller.
  const asController = player as unknown as PlayerController;
  const states = new MovementStateMachine();
  const lizard = await LizardModel.load(lizardUrl);
  scene.add(lizard.root);
  const visual = new LizardVisual(lizard, asController, world);
  const loose = new LooseThings(scene, world);
  loose.scatter(START.x, START.z);

  const fade = new OccluderFade(world, obstacles);
  const bufferSize = new THREE.Vector2();
  fade.view = { camera, size: () => renderer.getDrawingBufferSize(bufferSize) };
  const followCam = new FollowCamera(camera, world, player.body, fade.handles);
  followCam.yaw = START.yaw;
  const input = new Input(renderer.domElement);
  const readout = createReadout();

  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyR') {
      player.place(startFeet(), START.yaw);
      followCam.yaw = START.yaw;
    }
  });

  let frameInput: InputState = input.read(0);
  let forced: Partial<InputState> | null = null;
  const feet = new THREE.Vector3();
  const groundedFeet = new THREE.Vector3();
  const cameraPusher = { x: 0, y: 0, z: 0, r: 0.04 };
  const pushers = [...lizard.bodySpheres, cameraPusher];

  const tick = (dt: number) => {
    const i = forced ? { ...frameInput, ...forced } : frameInput;
    player.step(dt, i);
    loose.step(dt);
    world.timestep = dt;
    world.step();
    player.afterStep();
    splashes.update(asController, dt);
    states.update(
      {
        grounded: player.grounded,
        jumped: player.jumped,
        landed: player.landed,
        verticalSpeed: player.velocity.y,
        horizontalSpeed: player.horizontalSpeed,
        climbing: player.climbing,
        swimming: player.swimming,
      },
      dt,
    );
  };
  const readInput = (frameDt: number) => {
    frameInput = input.read(frameDt);
    followCam.applyInput(frameInput);
  };
  const updateViews = (alpha: number, frameDt: number) => {
    visual.update(states.state, alpha, frameDt);
    loose.update(alpha);
    player.feetAt(alpha, feet);
    const steering = player.bodyTurning || player.horizontalSpeed > 0.02;
    const groundedFeetY = player.grounded || player.swimming ? player.feetAt(1, groundedFeet).y : null;
    followCam.update(feet, groundedFeetY, player.yawAt(alpha), steering, frameDt);
    fade.update(camera.position, followCam.target, player.yawAt(alpha), frameDt);
    lizard.updateBodySpheres();
    Object.assign(cameraPusher, { x: camera.position.x, y: camera.position.y, z: camera.position.z });
    forestFloor.update(camera.position);
    plants.update(pushers, frameDt);
    water.update(frameDt);
    algae.update(frameDt);
    reef.update(frameDt);
    underwater.update(scene, camera, frameDt);
    followSun(sun, feet);
    readout(player, states.state);
  };

  // ?test: no real-time loop; a probe drives it with window.__spring.
  const driven = new URLSearchParams(location.search).has('test');
  let stop: (() => void) | null = driven
    ? null
    : startLoop({
        step: tick,
        render(alpha, frameDt) {
          readInput(frameDt);
          updateViews(alpha, frameDt);
          cel.render(scene, camera);
        },
      });
  (window as unknown as { __spring: unknown }).__spring = {
    player,
    state: () => states.state,
    loose: () => loose.list.map((l) => l.body.translation()),
    obstacles: () => obstacles.map((o) => ({ name: o.name, kind: o.kind, x: o.position.x, y: o.position.y, z: o.position.z, height: o.height, radius: o.radius })),
    ground: (x: number, z: number) => terrainHeight(x, z),
    place: (x: number, y: number | null, z: number, yaw: number) => player.place(new THREE.Vector3(x, y ?? terrainHeight(x, z), z), yaw),
    setInput: (i: Partial<InputState> | null) => (forced = i),
    advance: (n: number, draw = false) => {
      stop?.();
      stop = null;
      for (let k = 0; k < n; k++) {
        readInput(FIXED_DT);
        tick(FIXED_DT);
        updateViews(1, FIXED_DT);
      }
      if (draw) cel.render(scene, camera);
    },
    ride: RIDE,
    ready: true,
  };
}

/** The controls, and a live readout of what the spring body is doing. */
function createReadout() {
  const box = document.createElement('div');
  box.style.cssText =
    'position:fixed;left:12px;top:12px;padding:10px 12px;background:rgba(20,30,28,.72);color:#eef5ef;font:13px/1.45 system-ui,sans-serif;border-radius:8px;max-width:320px;pointer-events:none';
  box.innerHTML =
    '<b>Spring-body demo</b> · island south shore<br>' +
    'W/S walk · A/D turn · Shift run · Space hop (in water: tilt up)<br>' +
    'Drag or Q/E orbit · wheel zoom · R back to start<br>' +
    '<span style="opacity:.75">The lizard is a dynamic body held up by four leg springs, pushed by forces, and floated by buoyancy. The pebbles and driftwood are loose.</span>';
  const live = document.createElement('div');
  live.style.cssText = 'margin-top:6px;font:12px/1.4 ui-monospace,monospace;opacity:.9';
  box.appendChild(live);
  document.body.appendChild(box);
  let frame = 0;
  return (p: SpringLizard, state: string) => {
    if (frame++ % 6) return;
    const gaps = p.gaps.map((g) => (g === null ? ' -- ' : (g * 1000).toFixed(0).padStart(3) + ' ')).join('');
    live.textContent = `${state.padEnd(5)} legs ${p.legsDown}/4  gaps mm [${gaps}]  ${(p.horizontalSpeed * 100).toFixed(0)} cm/s  under ${(p.submerged * 100).toFixed(0)}%`;
  };
}

void demo();
