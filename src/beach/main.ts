import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { FIXED_DT, startLoop } from '../loop';
import { createScene, followSun } from '../render/scene';
import { pushAnimalsOff } from '../creatures/solidBody';
import { ANIMAL_GROUP, buildTerrain, EDGE_WALL_GROUP, IGNORE_IGUANAS, IGUANA_GROUP, PLANT_STEM_GROUP, PLAYER_GROUP, terrainHeight } from '../world/terrain';
import { updateUnderwaterView, WATER_Y, waterDepth } from '../world/shore';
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
import { loadSeaLionKit } from './sealionBody';
import { SeaLions } from './sealions';
import { Birds } from './birds';
import { Seaweed } from './seaweed';
import { Nest } from './nest';
import crabUrl from '../assets/crab.glb?url';
import { displayNod, displayRear, OLD_ROCK, Rivals, RIVALS } from './rivals';
import { LOSE } from './bout';
import { BULL_STRETCH, shoreZ } from './layout';
import { wearBreedingColours } from './breeding';
import { BeachRun, CAUGHT_TIME } from './run';
import { createBeachHud } from './hud';
import { RockGlow, type RockGlowState } from './rockGlow';

const TEXT: HudText = {
  intro:
    '<h2>Sea lion beach</h2>' +
    "Grown now, and in your <b>breeding colours</b>: win the best <b>display rock</b> on the lava behind the beach, and a female's eye." +
    '<ul><li>The <b>bull</b> patrols the waterline. On his stretch of sand he barks, then charges. He turns slowly, and he won\'t charge in among his <b>cows</b>, unless a pup squeals and its mother barks for him.</li>' +
    '<li>You\'re <b>cold</b> and <b>hungry</b> from the sea: bask on black lava, bite (<b>F</b>) algae.</li>' +
    '<li>Walk into a rival to <b>butt heads</b>: hold <b>W</b>. He <b>rears up</b>: butt (<b>Shift</b>). He <b>crouches</b>: dodge (<b>A</b>/<b>D</b>).</li>' +
    "<li>Rivals get tougher west to east. The <b>old male</b> holds the rock the females watch: drive him down onto the bull's sand.</li></ul>" +
    '<span class="go">Move to start.</span>',
  watched: 'A rival is warning you off!',
  chased: 'Charge!',
  controls: [
    ['F', 'bite'],
  ],
};

/** Rays for the ground itself: past plants, sea lions, iguanas, the lizard and the edge walls. */
const SURFACE_ONLY = (0xffff << 16) | (0xffff & ~(EDGE_WALL_GROUP | PLANT_STEM_GROUP | IGUANA_GROUP | PLAYER_GROUP | ANIMAL_GROUP));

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
  const algae = new Algae(scene, { green: kit.geometry.get('algae_green')!, red: kit.geometry.get('algae_red')! }, [], beachAlgaeSites());
  const water = new Water(scene);
  const splashes = new Splashes(water);

  const player = new PlayerController(world, new THREE.Vector3(START.x, terrainHeight(START.x, START.z), START.z), (PLAYER_GROUP << 16) | 0xffff);
  player.setFeet(player.feetAt(1, new THREE.Vector3()), START.yaw);
  player.stillGroups = IGNORE_IGUANAS;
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
  let lunged = false;
  let dodged = 0;
  let sideWas = 0;
  const free = (): boolean => (run.state === 'ready' || run.state === 'running') && !wounds.down && !player.swimming;
  const rivals: Rivals = new Rivals(rivalModels, femaleModels, scene, world, {
    player,
    free,
    moving: () => !!rawInput && (rawInput.move.x !== 0 || rawInput.move.y !== 0),
    pushing: () => !!rawInput && rawInput.move.y > 0,
    lunging: () => lunged,
    warmth: () => vitals.warmth,
    fullness: () => vitals.fullness,
    dodging: () => dodged !== 0,
    dodgeSide: () => dodged,
  });
  const run: BeachRun = new BeachRun(player, wounds, vitals, sealions, rivals, birds);
  sealions.prey = run.prey;
  // The bull sees rival males off his beach too: that's what gets the old male off his rock.
  sealions.intruders = () => rivals.intruders();
  sealions.onCharge = (i) => rivals.rout(i);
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
  let canEat = false;
  wounds.onStrike = createHitFlash();
  stageSelect();
  // The objective over the goals: the one thing that finishes the stage.
  const objective = createObjectivePanel(hud.corner);
  objective.show(run.objective);
  const goalsPanel = createGoalsPanel(hud.corner, run.goals.list);
  run.goals.onDone = (goal) => goalsPanel.done(goal);
  let introShown = true;
  let messageLeft: number | null = null;
  const flashMessage = (title: string, detail: string) => {
    hud.message(title, detail);
    messageLeft = 3;
  };
  const DOWN: Partial<Record<DownCause, string>> = {
    sealion: 'Flattened by the bull!',
    cold: 'Too cold to move!',
    air: 'Out of air!',
    hunger: 'Starved!',
  };
  run.onCaught = (by) => {
    messageLeft = null;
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
    messageLeft = null;
    followCam.yaw = START.yaw;
  };
  run.onHome = () => {
    const best = run.best === run.time ? 'A new best!' : `Best ${clock(run.best!)}`;
    hud.message(`Chosen! ${clock(run.time)}`, `Her eggs will hatch in the dunes. ${best}`, endKeys('beach'));
  };
  rivals.onEvent = (what, rock) => {
    const say: Record<string, [string, string]> = {
      answered: ['', ''],
      won: ['He gives way!', 'He goes off to sulk. His rock is free.'],
      oldBeaten: ['The old male gives up!', "He quits the lek. His rock, the one the females watch, is free."],
      lost: ['Driven back', 'Rears up: Shift. Crouches: A/D.'],
      yielded: ['You back off', 'He keeps his rock.'],
      flinched: ['Flinched', 'Hold still, facing him, till your head-bob is done.'],
      claimed: ['Your rock!', 'Hold it: he will be back for it.'],
      defended: ['Seen off!', 'He goes off to sulk.'],
      cold: ['Too cold', 'A cold display impresses nobody. Bask on the black lava first.'],
      chase: ['He comes after you!', 'Turn and butt heads.'],
      routed: ['The bull charges him!', 'His rock is free.'],
      lostRock: ['Rock lost', 'Off your rock too long, or pushed off it.'],
      chosen: ['', ''],
      female: ['', ''],
    };
    const [t, d] = what === 'claimed' && rock === OLD_ROCK ? ['The best rock!', 'A female will come over. Face her and hold still to bob for her.'] : say[what];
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
  const cueAt = new THREE.Vector3();
  const groundedFeet = new THREE.Vector3();
  const cameraPusher = { x: 0, y: 0, z: 0, r: 0.03 };
  const pushers = [...lizard.bodySpheres, ...rivalModels.flatMap((m) => m.bodySpheres), ...femaleModels.flatMap((m) => m.bodySpheres), cameraPusher];
  let runWas = false;

  const hooks = createBeachHooks({
    world, obstacles, player, states, camera, followCam, fade, run, sealions, rivals, birds, vitals, wounds, algae, nest, setNestParent: (home: boolean | null) => (nestParent = home), playerDisplay: () => rivals.playerDisplayT,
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
    lunged = input.run && !runWas;
    runWas = input.run;
    // A sidestep is A or D just pressed (held down, it doesn't count again).
    const sideNow = Math.sign(input.move.x);
    dodged = sideNow !== 0 && sideNow !== sideWas ? -sideNow : 0;
    sideWas = sideNow;
    if (run.held) input = { ...input, ...still };
    // Head to head, walking on is the push (the match moves the pair); turning and backing off are its own.
    // A and D are sidesteps in a bout, not turns (the bout swings it aside).
    else if (rivals.match) input = { ...input, move: { x: 0, y: Math.min(0, input.move.y) }, run: false };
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
    if (frameInput.bite && !wounds.down) feeding.bite();
    player.speedScale = plants.speedScale(tickFeet.x, tickFeet.z, Math.sin(player.yaw), Math.cos(player.yaw)) * vitals.speedScale;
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
    // Its own head-bobs (and push-ups, answering his) as it stands its ground; head to head, leaning in,
    // driving its head down into a butt, or reeling, dazed, from a clash.
    const bout = rivals.match?.bout;
    const butting = !!bout?.last && bout.last.t < 0.18 && bout.last.hit !== 'clash';
    const nodGoal = bout ? (bout.dazed > 0 ? 0.35 : butting ? -0.15 : 0.15 + 0.1 * Math.sin(run.time * 10)) : displayNod(rivals.playerDisplayT);
    const rearGoal = bout ? (butting ? 0.14 : 0.06) : displayRear(rivals.playerDisplayT, rivals.playerLevel);
    lizard.nod += (nodGoal - lizard.nod) * (1 - Math.exp(-30 * frameDt));
    lizard.rear += (rearGoal - lizard.rear) * (1 - Math.exp(-30 * frameDt));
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
    Object.assign(cameraPusher, { x: camera.position.x, y: camera.position.y, z: camera.position.z });
    plants.update(pushers, frameDt);
    canEat = !wounds.down && !!feeding.inReach();
    eatPrompt(canEat);
    markers.update(frameDt, camera.position);
    for (const [i, o] of rivals.owner.entries()) glowStates[i] = rivals.won[i] ? 'claimed' : o === null ? 'free' : 'held';
    rockGlow.update(frameDt, glowStates);
    const m = rivals.match;
    const b = m?.bout;
    if (m && b) {
      // The old male's bar runs from where the bout began to the bull's sand at his x (a hand onto it).
      const nf = m.rival.npc.feet;
      const toSand = m.rival.chaser;
      const goal = toSand ? Math.max(0.1, m.startZ - (shoreZ(nf.x) + BULL_STRETCH - 0.1)) : b.profile.win;
      const lose = b.best - LOSE;
      camera.updateMatrixWorld();
      cueAt.set(nf.x, nf.y + 0.06 * m.rival.scale, nf.z).project(camera);
      const on = cueAt.z < 1 && Math.abs(cueAt.x) < 1.1 && Math.abs(cueAt.y) < 1.1;
      beachHud.shove({
        name: RIVALS[m.rival.rock].name,
        push: toSand || b.push > 0 ? b.push / goal : b.push / LOSE,
        lose: toSand ? lose / goal : lose / LOSE,
        toSand,
        phase: b.phase,
        wind: b.wind,
        his: b.his,
        hit: b.last && b.last.t < 0.6 ? b.last.hit : null,
        dazed: b.dazed > 0,
        at: on ? { x: ((cueAt.x + 1) / 2) * window.innerWidth, y: ((1 - cueAt.y) / 2) * window.innerHeight } : null,
      });
    } else beachHud.shove(null);
    beachHud.claim(rivals.claiming && rivals.claiming.t / 2);
    if (messageLeft !== null && (messageLeft -= frameDt) <= 0) {
      messageLeft = null;
      if (run.state === 'running' || run.state === 'ready') hud.message(null);
    }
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
