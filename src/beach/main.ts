import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { FIXED_DT, startLoop } from '../loop';
import { createScene, followSun } from '../render/scene';
import { pushAnimalsOff } from '../creatures/solidBody';
import { ANIMAL_GROUP, buildTerrain, EDGE_WALL_GROUP, IGNORE_IGUANAS, IGUANA_GROUP, PLANT_STEM_GROUP, PLAYER_GROUP, RIVAL_GROUP, terrainHeight } from '../world/terrain';
import { WATER_Y, waterDepth } from '../world/shore';
import { UnderwaterView } from '../world/underwater';
import { covers } from '../world/obstacles';
import { Cover } from '../world/cover';
import { Plants } from '../world/plants';
import { ClimateSense } from '../player/climate';
import { Vitals, VITALS, type DownCause } from '../player/vitals';
import { Wounds } from '../player/wounds';
import { Feeding } from '../player/feeding';
import { Algae } from '../world/algae';
import { createEatPrompt, createHitFlash, createVitalsPanel } from '../vitalsPanel';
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
import { createBeachHooks } from '../debug/createBeachHooks';
import { createGoalsPanel } from '../goalsPanel';
import { createObjectivePanel } from '../objective';
import { stageSelect } from '../stageSelect';
import { Markers } from '../dunes/markers';
import { clock, createDunesHud, endKeys, runKeys, type HudText } from '../dunes/hud';
import { loadKit } from '../lagoon/props';
import lizardUrl from '../assets/lizard.glb?url';
import propsUrl from '../assets/props.glb?url';
import dunesUrl from '../assets/dunes.glb?url';
import plantsUrl from '../assets/plants.glb?url';
import seaLionsUrl from '../assets/sea-lions.glb?url';
import penguinUrl from '../assets/penguin.glb?url';
import cormorantUrl from '../assets/cormorant.glb?url';
import { beachLava, START } from './layout';
import { beachAlgaeSites, beachPlants, buildBeachProps } from './props';
import { ShoreFloor } from './shoreFloor';
import shoreUrl from '../assets/shore.glb?url';
import { loadSeaLionKit } from './sealionBody';
import { SeaLions } from './sealions';
import { Birds } from './birds';
import { Seaweed } from './seaweed';
import { Nest } from './nest';
import crabUrl from '../assets/crab.glb?url';
import { displayNod, displayRear, FED_ENOUGH, OLD_ROCK, REAR_STRIDE, Rivals, RIVALS } from './rivals';
import { wearBreedingColours } from './breeding';
import { BeachRun, CAUGHT_TIME } from './run';
import { createBeachHud } from './hud';
import { RockGlow, type RockGlowState } from './rockGlow';
import { note } from '../notes';

const TEXT: HudText = {
  intro:
    '<h2>Sea lion beach</h2>' +
    "Grown, in your <b>breeding colours</b>: win a <b>display rock</b> on the lava behind the beach, and a female's eye." +
    '<ul><li>The <b>bull</b> charges down his stretch of sand. Keep near his <b>cows</b>.</li>' +
    '<li>Cold and hungry: bask on black lava, bite (<b>F</b>) algae offshore.</li>' +
    '<li>Get on <b>top</b> of a rock with its male off it. Push him, or <b>F</b> to lunge.</li></ul>' +
    '<span class="go">Move to start.</span>',
  watched: 'A rival is warning you off!',
  chased: 'Charge!',
  controls: [
    ['F', 'bite'],
  ],
};

/** Rays for the ground itself: past plants, sea lions, iguanas, the lizard and the edge walls. */
const SURFACE_ONLY = (0xffff << 16) | (0xffff & ~(EDGE_WALL_GROUP | PLANT_STEM_GROUP | IGUANA_GROUP | RIVAL_GROUP | PLAYER_GROUP | ANIMAL_GROUP));

/** The sea lion beach (`?level=beach`), the last stage: ashore past the bull, and win a rock on the lek. */
export async function beach() {
  await (RAPIER as { init?: () => Promise<void> }).init?.();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });

  const { renderer, scene, camera, sun, sky } = createScene(document.body);
  const cel = new CelRenderer(renderer, sky, sun);
  cel.waterY = WATER_Y;
  buildTerrain(scene, world);
  const kit = await loadKit([propsUrl, dunesUrl]);
  const { obstacles, crowns } = buildBeachProps(kit, scene, world);
  const open = (x: number, z: number) => !obstacles.some((o) => covers(o, x, z, 0.015));
  const plants = await Plants.load(plantsUrl, scene, world, open, START, (o) => beachPlants(o));
  const algaeSites = beachAlgaeSites();
  const algae = new Algae(scene, { green: kit.geometry.get('algae_green')!, red: kit.geometry.get('algae_red')! }, [], algaeSites);
  // The shore's boulder banks, rubble, drift seaweed and scrub, laid down last so nothing else moves.
  const sites = [...algaeSites.first, ...algaeSites.spare].map((a) => a.position);
  const shoreFloor = await ShoreFloor.load(shoreUrl, scene, world, {
    placed: obstacles,
    taken: (x, z, r) => sites.some((p) => Math.hypot(p.x - x, p.z - z) < r + 0.03),
  });
  obstacles.push(...shoreFloor.obstacles);
  shoreFloor.dress(crowns);
  crowns.push(...shoreFloor.crowns);
  for (const p of [...plants.all]) {
    if (shoreFloor.obstacles.some((o) => covers(o, p.x, p.z, 0.006))) plants.eat(p);
  }
  const water = new Water(scene);
  const underwater = new UnderwaterView(scene);
  const splashes = new Splashes(water);

  const player = new PlayerController(world, new THREE.Vector3(START.x, terrainHeight(START.x, START.z), START.z), (PLAYER_GROUP << 16) | 0xffff);
  player.setFeet(player.feetAt(1, new THREE.Vector3()), START.yaw);
  player.stillGroups = IGNORE_IGUANAS;
  // Its shores and tide pools drop off up to about 16 cm.
  player.bankReach = 0.18;
  // The rival males' physics bodies are only lizard-sized under their bigger drawn ones: walking, it
  // passes through them, and their drawn bodies meet and push in code (Rivals.stepBodies).
  player.moveGroups = (0xffff << 16) | (0xffff & ~RIVAL_GROUP);
  const states = new MovementStateMachine();
  const lizard = await LizardModel.load(lizardUrl);
  await wearBreedingColours(lizard);
  scene.add(lizard.root);
  const visual = new LizardVisual(lizard, player, world);
  const vitals = new Vitals();
  // It comes in from the sea warm enough (the swim chills it) but hungry (`beachStartFullness`), and again after going down.
  const startBars = () => {
    vitals.reset();
    if (!vitals.frozen) vitals.fullness = VITALS.beachStartFullness;
  };
  startBars();
  const wounds = new Wounds(player, lizard, vitals, () => run.afterDown(), CAUGHT_TIME);
  const cover = new Cover(world, obstacles, plants, crowns);
  const feeding = new Feeding(lizard, algae);
  feeding.onMouthful = () => vitals.eat();

  const sealions = new SeaLions(await loadSeaLionKit(seaLionsUrl), scene, world, player);
  const down = { x: 0, y: -1, z: 0 };
  const birds = await Birds.load(
    penguinUrl,
    cormorantUrl,
    scene,
    world,
    (out) => (player.swimming ? player.feetAt(1, out) : null),
    // The top of the sand, lava or a rock (not plants, animals or the lizard).
    (x, z) => {
      const hit = world.castRay(new RAPIER.Ray({ x, y: 2, z }, down), 4, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, SURFACE_ONLY, undefined, player.body);
      return Math.max(terrainHeight(x, z), hit ? 2 - hit.timeOfImpact : -Infinity);
    },
  );
  // The rival males in their breeding colours, each a little different; the females plain and smaller-looking, duller.
  // The penguin's egg on the point, and the crab that's after it.
  const nest = await Nest.load(crabUrl, scene, (x, z) => {
    const hit = world.castRay(new RAPIER.Ray({ x, y: 2, z }, down), 4, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, SURFACE_ONLY, undefined, player.body);
    return Math.max(terrainHeight(x, z), hit ? 2 - hit.timeOfImpact : -Infinity);
  });
  birds.nest = nest;
  /** Tests: the penguin on its nest or away, whatever its trip says (null: as its trip says). */
  let nestParent: boolean | null = null;
  // The drift seaweed off the point, for the drying cormorant's nest.
  birds.seaweed = new Seaweed({ green: kit.geometry.get('algae_green')!, red: kit.geometry.get('algae_red')! }, scene, player);
  const rivalModels: LizardModel[] = [];
  for (const r of RIVALS) {
    const m = await LizardModel.load(lizardUrl);
    await wearBreedingColours(m, new THREE.Color(...r.tint));
    rivalModels.push(m);
  }
  const femaleModels: LizardModel[] = [];
  for (let i = 0; i < 3; i++) {
    const m = await LizardModel.load(lizardUrl);
    const tint = new THREE.Color(0.8 + 0.04 * i, 0.74, 0.7);
    m.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const tinted = (mat: THREE.Material) => {
        const c = mat.clone() as THREE.MeshToonMaterial;
        c.color?.multiply(tint);
        return c;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(tinted) : tinted(mesh.material);
    });
    femaleModels.push(m);
  }
  let rawInput: InputState | null = null;
  const free = (): boolean => (run.state === 'ready' || run.state === 'running') && !wounds.down && !player.swimming;
  const rivals: Rivals = new Rivals(rivalModels, femaleModels, scene, world, {
    player,
    free,
    moving: () => !!rawInput && (rawInput.move.x !== 0 || rawInput.move.y !== 0),
    pushing: () => !!rawInput && rawInput.move.y > 0,
    warmth: () => vitals.warmth,
    fullness: () => vitals.fullness,
  });
  // Lunging hungry: a word that it's weak (the push and lunge are, see stamina).
  rivals.onRear = () => {
    if (vitals.fullness < FED_ENOUGH) beachHud.hungry();
  };
  const run: BeachRun = new BeachRun(player, wounds, vitals, sealions, rivals, birds);
  sealions.prey = run.prey;
  // The bull sees rival males off his beach too: that's what gets the old male off his rock.
  sealions.intruders = () => rivals.intruders();
  sealions.onCharge = (i, fx, fz, by) => rivals.rout(i, fx, fz, by);
  const climate = new ClimateSense(player, cover, () => [...rivals.rivals.map((r) => r.npc), ...rivals.females.map((f) => f.npc)].map((n) => n.body.position), waterDepth, beachLava);
  const rockGlow = new RockGlow(scene);
  const glowStates: RockGlowState[] = rivals.owner.map(() => 'held');
  const markers = new Markers(scene, { start: START, finish: { x: 1e3, z: 1e3, r: 0 }, safe: [] });

  const fade = new OccluderFade(world, obstacles);
  const followCam = new FollowCamera(camera, world, player.body, fade.handles);
  followCam.yaw = START.yaw;
  const input = new Input(renderer.domElement);

  const hud = createDunesHud(TEXT);
  const beachHud = createBeachHud();
  const vitalsPanel = createVitalsPanel();
  const eatPrompt = createEatPrompt();
  wounds.onStrike = createHitFlash();
  stageSelect();
  // The objective over the goals: the one thing that finishes the stage.
  const objective = createObjectivePanel(hud.corner);
  objective.show(run.objective);
  const goalsPanel = createGoalsPanel(hud.corner, run.goals.list);
  run.goals.onDone = (goal) => goalsPanel.done(goal);
  let introShown = true;
  // Passing news goes to the corner notes, leaving the middle for warnings and the end screens.
  const flashMessage = (title: string, detail: string) => note(title, detail);
  const DOWN: Partial<Record<DownCause, string>> = {
    sealion: 'Flattened by the bull!',
    cold: 'Too cold to move!',
    air: 'Out of air!',
    hunger: 'Starved!',
  };
  run.onCaught = (by) => {
    hud.message(DOWN[by] ?? 'Down!', run.ashore ? 'Back where you came ashore...' : 'Back to the reef...');
  };
  run.onHurt = () => flashMessage('The bull caught you!', 'Keep off his stretch of beach, or dodge aside.');
  run.onAshore = () => flashMessage('Ashore', 'Mind the bull. The lek is on the lava behind the beach.');
  run.onRespawn = () => {
    startBars();
    hud.message(null);
  };
  run.onReset = () => {
    startBars();
    if (birds.seaweed?.state === 'adrift') birds.seaweed.reset();
    nest.reset();
    hud.message(null);
    followCam.yaw = START.yaw;
  };
  run.onHome = () => {
    const best = run.best === run.time ? 'A new best!' : `Best ${clock(run.best!)}`;
    hud.message(`Chosen! ${clock(run.time)}`, `Her eggs will hatch in the dunes. ${best}`, endKeys('beach'));
  };
  rivals.onEvent = (what, rock) => {
    const say: Record<string, [string, string]> = {
      answered: ['', ''],
      won: ['', ''],
      oldBeaten: ['The old male gives up!', 'He quits the lek.'],
      claimed: ['', ''],
      defended: ['Seen off!', 'He goes off to sulk.'],
      cold: ['Too cold', 'A cold display impresses nobody. Bask on the black lava first.'],
      chase: ['', ''],
      routed: ['The bull bowls him over!', 'He flees the lek. His rock is free.'],
      lostRock: ['', ''],
      chosen: ['', ''],
      female: ['', ''],
    };
    // Which rock it is, counting west to east by how tough its male is; until the best one's won, where to look next.
    const better = rivals.won[OLD_ROCK] ? '' : 'But the females seem to be around a better one.';
    const claimed: [string, string] =
      rock === OLD_ROCK ? ['The best rock!', 'A female will come over. Face her and hold still to bob for her.'] : [`Rock ${rock === 0 ? 1 : 2} won!`, better];
    const [t, d] = what === 'claimed' ? claimed : say[what];
    if (t) flashMessage(t, d);
  };
  runKeys('beach', run);

  let forcedInput: Partial<InputState> | null = null;
  let forcedSteps = 0;
  let frameInput: InputState = input.read(0);
  let viewOffset: THREE.Vector3 | null = null;
  let viewTarget: THREE.Vector3 | null = null;
  const feet = new THREE.Vector3();
  const tickFeet = new THREE.Vector3();
  const toTarget = new THREE.Vector3();
  const target = { x: 0, z: 0, r: 0 };
  const groundedFeet = new THREE.Vector3();
  const cameraPusher = { x: 0, y: 0, z: 0, r: 0.03 };
  const pushers = [...lizard.bodySpheres, ...rivalModels.flatMap((m) => m.bodySpheres), ...femaleModels.flatMap((m) => m.bodySpheres), cameraPusher];

  const hooks = createBeachHooks({
    world, obstacles, player, states, camera, followCam, fade, run, sealions, rivals, birds, vitals, wounds, algae, nest, setNestParent: (home: boolean | null) => (nestParent = home), playerDisplay: () => rivals.playerDisplayT, skinDepth: () => visual.clearance.skinDepth(),
    setInput: (i, forSteps = 0) => {
      forcedInput = i;
      forcedSteps = forSteps;
    },
    viewFrom: (offset, at) => {
      viewOffset = offset && new THREE.Vector3(offset.x, offset.y, offset.z);
      viewTarget = at ? new THREE.Vector3(at.x, at.y, at.z) : null;
    },
  });
  window.__beach = hooks;

  const still: Partial<InputState> = { move: { x: 0, y: 0 }, run: false, jump: false };
  const tick = (dt: number) => {
    let input = forcedInput ? { ...frameInput, ...forcedInput } : frameInput;
    rawInput = input;
    // F: rearing up to lunge at a rival male close by, or else a bite (algae in reach goes before a beaten male).
    if (input.bite && !wounds.down) {
      if (rivals.lungeFirst || (rivals.lungeTarget() && !feeding.inReach())) rivals.rearUp();
      else feeding.bite();
    }
    // Bowled over by a rival's lunge, it scrambles: a little say in where it goes, no running or lunging.
    if (run.held) input = { ...input, ...still };
    else if (rivals.tumble > 0) input = { ...input, move: { x: input.move.x * 0.6, y: input.move.y * 0.3 }, run: false };
    // Its own lunge: reared up it can only turn, then it goes straight ahead, then finds its feet.
    else if (rivals.lunge === 'lunge') input = { ...input, move: { x: 0, y: 1 }, run: true, jump: rivals.springing };
    else if (rivals.lunge) input = { ...input, move: { x: input.move.x, y: 0 }, run: false, jump: false };
    run.step(dt, input.move.x !== 0 || input.move.y !== 0);
    sealions.step(dt);
    rivals.step(dt);
    birds.step(dt);
    nest.step(dt, nestParent ?? birds.trips[0].state === 'ashore', player.feetAt(1, tickFeet), free() && !wounds.down);
    player.feetAt(1, tickFeet);
    climate.step(dt);
    const moving = input.move.x !== 0 || input.move.y !== 0;
    vitals.step(dt, climate.now, {
      still: player.grounded && !moving && player.horizontalSpeed < 0.02,
      running: input.run && moving && player.horizontalSpeed > 0.3,
      swimming: player.swimming,
      groomed: false,
    });
    wounds.step(dt);
    player.speedScale = plants.speedScale(tickFeet.x, tickFeet.z, Math.sin(player.yaw), Math.cos(player.yaw)) * vitals.speedScale * (rivals.lunge === 'lunge' ? REAR_STRIDE : 1);
    pushAnimalsOff(world, player);
    player.step(dt, input);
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
    visual.downed = wounds.down;
    // Its own head-bobs (and push-ups, answering his) as it stands its ground; bowled over, head thrown up.
    const lunge = rivals.lungePose();
    const nodGoal = rivals.tumble > 0 ? 0.35 : (lunge?.nod ?? displayNod(rivals.playerDisplayT));
    const rearGoal = rivals.tumble > 0 ? 0 : (lunge?.rear ?? displayRear(rivals.playerDisplayT, rivals.playerLevel));
    const poseEase = 1 - Math.exp(-(lunge?.rate ?? 30) * frameDt);
    lizard.nod += (nodGoal - lizard.nod) * poseEase;
    lizard.rear += (rearGoal - lizard.rear) * poseEase;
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
    fade.update(camera.position, followCam.target, player.yawAt(alpha), frameDt);
    lizard.updateBodySpheres();
    sealions.update(alpha, frameDt, camera.position);
    rivals.update(alpha, frameDt, camera.position);
    birds.update(alpha, camera.position);
    nest.update(alpha, frameDt, camera.position);
    algae.update(frameDt);
    shoreFloor.update(camera.position);
    Object.assign(cameraPusher, { x: camera.position.x, y: camera.position.y, z: camera.position.z });
    plants.update(pushers, frameDt);
    // What F would do now: lunge at a rival up for a fight (not while one is under way, or it's bowled over), or eat.
    const lunges = rivals.lungeFirst;
    const ready = !wounds.down && (lunges ? !rivals.lunge && rivals.tumble <= 0 : !!feeding.inReach());
    eatPrompt(ready, lunges ? 'to lunge' : 'to eat');
    markers.update(frameDt, camera.position);
    for (const [i, won] of rivals.won.entries()) glowStates[i] = won ? 'claimed' : 'held';
    rockGlow.update(frameDt, glowStates);
    beachHud.claim(rivals.claiming && rivals.claiming.t / rivals.holdTime(rivals.claiming.rock));
    if (introShown && run.state !== 'ready') {
      introShown = false;
      hud.intro(false);
    }
    run.target(target);
    toTarget.set(target.x, feet.y, target.z);
    const distance = Math.max(0, Math.hypot(target.x - feet.x, target.z - feet.z) - target.r);
    toTarget.applyMatrix4(camera.matrixWorldInverse);
    hud.status(run.time, run.best, distance, Math.atan2(toTarget.x, -toTarget.z));
    hud.danger(run.danger);
    objective.show(run.objective);
    vitalsPanel({
      health: vitals.health,
      warmth: vitals.warmth,
      fullness: vitals.fullness,
      air: vitals.air,
      healthRate: vitals.rate.health,
      warmthRate: vitals.rate.warmth,
    });
    water.update(frameDt);
    underwater.update(scene, camera, frameDt);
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
