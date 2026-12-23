import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { pushAnimalsOff } from '../creatures/solidBody';
import { FIXED_DT, startLoop } from '../loop';
import { createScene, followSun } from '../render/scene';
import { buildTerrain, IGNORE_IGUANAS, PLAYER_GROUP, terrainHeight } from '../world/terrain';
import { updateUnderwaterView, WATER_Y } from '../world/shore';
import { CelRenderer } from '../render/cel';
import { Water } from '../world/water';
import { Splashes } from '../world/splashes';
import { Input, type InputState } from '../input';
import { PlayerController } from '../player/controller';
import { MovementStateMachine, movementFacts } from '../player/state';
import { LizardModel } from '../player/lizardModel';
import { LizardVisual } from '../player/visual';
import { FollowCamera } from '../camera/followCamera';
import { OccluderFade } from '../camera/occluderFade';
import { createDunesHooks } from '../debug/createDunesHooks';
import { createGoalsPanel } from '../goalsPanel';
import { createObjectivePanel } from '../objective';
import { stageSelect } from '../stageSelect';
import { ViewCheck } from '../render/viewCheck';
import { COLONY, NEST, RACER_HOMES, SAFE_POINTS } from './layout';
import lizardUrl from '../assets/lizard.glb?url';
import snakeUrl from '../assets/snake.glb?url';
import crabUrl from '../assets/crab.glb?url';
import dunesUrl from '../assets/dunes.glb?url';
import floorUrl from '../assets/dune-floor.glb?url';
import { loadSnakeKit } from './snakeBody';
import { buildDuneProps } from './props';
import { dunePlants } from './plants';
import { Plants } from '../world/plants';
import { covers } from '../world/obstacles';
import plantsUrl from '../assets/plants.glb?url';
import { GroundProbe } from './ground';
import { Racers, type Prey } from './racers';
import { Hatchlings } from './hatchlings';
import { Colony } from './colony';
import { Markers } from './markers';
import { DuneRun } from './run';
import { clock, createDunesHud, endKeys, runKeys } from './hud';
import { Arrival } from './arrival';
import { buildGrove } from './grove';
import { DuneFloor } from './duneFloor';
import { note } from '../notes';

/** The nesting dunes level (`?level=dunes`): hatch, and run for the shore past the racer snakes. */
export async function dunes() {
  await (RAPIER as { init?: () => Promise<void> }).init?.();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });

  const { renderer, scene, camera, sun, sky } = createScene(document.body);
  const cel = new CelRenderer(renderer, sky, sun);
  cel.waterY = WATER_Y;
  buildTerrain(scene, world);
  const { obstacles, bushes } = await buildDuneProps(dunesUrl, floorUrl, scene, world);
  // Plants grow anywhere a rock, log, tree or a bush's woody base isn't.
  const open = (x: number, z: number) => !obstacles.some((o) => covers(o, x, z, 0.015));
  const plants = await Plants.load(plantsUrl, scene, world, open, NEST, dunePlants);
  // The island's forest edge past the colony, where the hatchling heads at the end; nothing grows in its trunks.
  const before = obstacles.length;
  await buildGrove(scene, world, obstacles);
  // The ground cover: grass, litter, pebbles and bones drawn, the cactus mats solid.
  const floor = await DuneFloor.load(floorUrl, scene, world, { placed: obstacles, bushes: bushes.list });
  obstacles.push(...floor.obstacles);
  for (const t of obstacles.slice(before)) {
    for (const p of [...plants.near(t.position.x, t.position.z, t.radius + 0.02)]) plants.eat(p);
  }
  const water = new Water(scene);
  const splashes = new Splashes(water);

  const player = new PlayerController(world, new THREE.Vector3(NEST.x, terrainHeight(NEST.x, NEST.z), NEST.z), (PLAYER_GROUP << 16) | 0xffff);
  player.setFeet(player.feetAt(1, new THREE.Vector3()), NEST.yaw);
  player.stillGroups = IGNORE_IGUANAS;
  const states = new MovementStateMachine();
  const lizard = await LizardModel.load(lizardUrl);
  scene.add(lizard.root);
  const visual = new LizardVisual(lizard, player, world);

  const ground = new GroundProbe(world, player.body);
  const kit = await loadSnakeKit(snakeUrl);
  let preyList: Prey[] = [];
  const racers = new Racers(kit, scene, ground, obstacles, () => preyList, (from, to) => bushes.blocks(from, to), RACER_HOMES);
  const hatchlings = await Hatchlings.load(lizardUrl, scene, world, bushes, obstacles);
  hatchlings.racers = racers;
  const colony = await Colony.load(lizardUrl, crabUrl, scene, world);
  const markers = new Markers(scene, { start: NEST, finish: COLONY, safe: SAFE_POINTS });
  const run = new DuneRun(player, visual, bushes, racers);
  preyList = [run.prey, ...hatchlings.prey];
  const cameraPusher = { x: 0, y: 0, z: 0, r: 0.03 };
  const pushers = [...lizard.bodySpheres, ...hatchlings.list.flatMap((h) => h.model.bodySpheres), cameraPusher];
  const tickFeet = new THREE.Vector3();

  const fade = new OccluderFade(world, obstacles);
  const followCam = new FollowCamera(camera, world, player.body, fade.handles);
  followCam.yaw = NEST.yaw;
  const input = new Input(renderer.domElement);

  const hud = createDunesHud();
  stageSelect();
  const goalsPanel = createGoalsPanel(hud.corner, run.goals.list);
  run.goals.onDone = (goal) => goalsPanel.done(goal);
  // The objective over the goals: the one thing that finishes the stage.
  const objective = createObjectivePanel(hud.corner);
  objective.show(run.objective);
  let introShown = true;
  // Passing news goes to the corner notes, leaving the middle for warnings and the end screens.
  const flashMessage = (title: string, detail: string) => note(title, detail);
  run.onCaught = () => {
    hud.message('Caught!', run.checkpoint >= 0 ? 'Back to the safe point' : 'Back to the burrow');
  };
  run.onSafe = (i) => {
    markers.reached(i, true);
    flashMessage('Safe point', `${i + 1} of ${SAFE_POINTS.length}`);
  };
  run.onRespawn = () => {
    hud.message(null);
  };
  run.onReset = () => {
    hud.message(null);
    SAFE_POINTS.forEach((_, i) => markers.reached(i, false));
    followCam.yaw = NEST.yaw;
  };
  run.onHome = () => {
    objective.show(run.objective);
    const best = run.best === run.time ? 'A new best!' : `Best ${clock(run.best!)}`;
    hud.message(`You made it! ${clock(run.time)}`, best, endKeys('dunes'));
  };
  // Going on (C), the hatchling walks in among the adults as the screen fades, then it's the next stage.
  const arrival = new Arrival(player);
  const walkIntoColony = (then: () => void) => {
    hud.message(null);
    colony.solid = false;
    // The finish ring would cut across the view down the lane.
    markers.finish.visible = false;
    arrival.start(then);
  };
  runKeys('dunes', run, (go) => walkIntoColony(go));

  let forcedInput: Partial<InputState> | null = null;
  let forcedSteps = 0;
  let frameInput: InputState = input.read(0);
  let viewOffset: THREE.Vector3 | null = null;
  let viewTarget: THREE.Vector3 | null = null;
  const feet = new THREE.Vector3();
  const toFinish = new THREE.Vector3();
  const view = new ViewCheck();
  const groundedFeet = new THREE.Vector3();

  const hooks = createDunesHooks({
    world, obstacles, player, states, camera, followCam, fade, bushes, racers, hatchlings, run, colony, arrival, walkIntoColony,
    setInput: (i, forSteps = 0) => {
      forcedInput = i;
      forcedSteps = forSteps;
    },
    viewFrom: (offset, at) => {
      viewOffset = offset && new THREE.Vector3(offset.x, offset.y, offset.z);
      viewTarget = at ? new THREE.Vector3(at.x, at.y, at.z) : null;
    },
  });
  window.__dunes = hooks;

  const still: Partial<InputState> = { move: { x: 0, y: 0 }, run: false, jump: false };
  const tick = (dt: number) => {
    let input = forcedInput ? { ...frameInput, ...forcedInput } : frameInput;
    if (run.held) input = { ...input, ...still };
    const walkIn = arrival.step(dt);
    if (walkIn) input = { ...input, ...walkIn };
    run.step(dt, input.move.x !== 0 || input.move.y !== 0);
    racers.step(dt);
    hatchlings.step(dt);
    player.feetAt(1, tickFeet);
    player.speedScale = plants.speedScale(tickFeet.x, tickFeet.z, Math.sin(player.yaw), Math.cos(player.yaw));
    pushAnimalsOff(world, player);
    player.step(dt, input);
    // Walking into a hatchling pushes it along out of the way.
    if (input.move.y > 0) hatchlings.pushedBy(player, dt);
    if (forcedSteps > 0 && --forcedSteps === 0) forcedInput = null;
    splashes.update(player, dt);
    states.update(movementFacts(player), dt);
    world.timestep = dt;
    world.step();
    hooks.physicsSteps++;
  };
  const readInput = (frameDt: number) => {
    frameInput = input.read(frameDt);
    followCam.applyInput(frameInput);
  };
  const updateViews = (alpha: number, frameDt: number) => {
    visual.update(states.state, alpha, frameDt);
    player.feetAt(alpha, feet);
    const steering = player.bodyTurning || player.horizontalSpeed > 0.02;
    const groundedFeetY = player.grounded || player.swimming ? player.feetAt(1, groundedFeet).y : null;
    followCam.update(feet, groundedFeetY, player.yawAt(alpha), steering, frameDt);
    if (viewOffset) {
      const at = viewTarget ?? feet;
      camera.position.copy(at).add(viewOffset);
      camera.lookAt(at);
    }
    arrival.view(camera, feet, player.yawAt(alpha), frameDt);
    fade.update(camera.position, followCam.target, player.yawAt(alpha), frameDt);
    bushes.fade(camera.position, followCam.target, frameDt);
    lizard.updateBodySpheres();
    racers.update(frameDt);
    view.update(camera);
    hatchlings.update(alpha, frameDt, view);
    colony.update(frameDt, camera.position);
    Object.assign(cameraPusher, { x: camera.position.x, y: camera.position.y, z: camera.position.z });
    plants.update(pushers, frameDt);
    markers.update(frameDt, camera.position);
    floor.update(camera.position);
    if (introShown && run.state !== 'ready') {
      introShown = false;
      hud.intro(false);
    }
    toFinish.set(COLONY.x, feet.y, COLONY.z);
    const distance = Math.max(0, Math.hypot(COLONY.x - feet.x, COLONY.z - feet.z) - COLONY.r);
    toFinish.applyMatrix4(camera.matrixWorldInverse);
    hud.status(run.time, run.best, distance, Math.atan2(toFinish.x, -toFinish.z));
    objective.show(run.objective);
    hud.danger(run.danger);
    hud.fade(arrival.fade);
    water.update(frameDt);
    updateUnderwaterView(scene, camera);
    followSun(sun, feet);
  };
  const draw = () => {
    cel.render(scene, camera);
    hooks.ready = true;
  };

  const driven = new URLSearchParams(location.search).has('test');
  if (driven) {
    scene.updateMatrixWorld();
    hooks.ready = true;
  }
  let stopLoop: (() => void) | null = driven
    ? null
    : startLoop({
        step: tick,
        render(alpha, frameDt) {
          readInput(frameDt);
          updateViews(alpha, frameDt);
          draw();
        },
      });
  hooks.advance = (n, drawFrame = false) => {
    stopLoop?.();
    stopLoop = null;
    for (let i = 0; i < n; i++) {
      readInput(FIXED_DT);
      tick(FIXED_DT);
      updateViews(1, FIXED_DT);
    }
    if (drawFrame) draw();
  };
  let accumulator = 0;
  hooks.frame = (frameDt, drawFrame = false) => {
    stopLoop?.();
    stopLoop = null;
    readInput(frameDt);
    for (accumulator += frameDt; accumulator >= FIXED_DT; accumulator -= FIXED_DT) tick(FIXED_DT);
    updateViews(accumulator / FIXED_DT, frameDt);
    if (drawFrame) draw();
  };
}
