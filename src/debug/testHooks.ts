import type { InputState } from '../input';

/** State exposed on `window.__game` so Playwright tests can check the game without reading pixels. */
export interface GameTestHooks {
  /** Loaded and drawn once, or with `?test` in the URL, loaded (then nothing is drawn until asked). */
  ready: boolean;
  physicsSteps: number;
  /**
   * Stop real time and run exactly `n` fixed physics steps right now, with input, camera and
   * animation updated each step, then draw one frame if `draw`. Headless Chromium renders slowly,
   * so tests use this instead of waiting for frames.
   */
  advance: (n: number, draw?: boolean) => void;
  /**
   * Stop real time and play one frame of `frameDt` seconds as the real-time loop would: the physics
   * steps it owes, then the views at the interpolated in-between point. Drawn only if `draw`. For
   * checking what the game looks like at a display's own frame rate, not just at whole steps.
   */
  frame: (frameDt: number, draw?: boolean) => void;
  /**
   * Draw one frame as the game stands and say what it cost: draw calls and triangles, the shadow
   * pass included, and how many skinned meshes are in the scene (one per creature).
   */
  renderStats: () => { calls: number; triangles: number; skinned: number };
  /** The analytic terrain height the mesh and heightfield are built from. */
  terrainHeight: (x: number, z: number) => number;
  /**
   * Height of the first physics surface under (x, z), found by a downward ray from `from` (default 5 m),
   * or null. It sees neither the player nor the other iguanas.
   */
  groundAt: (x: number, z: number, from?: number) => number | null;
  /**
   * Obstacles (rocks, logs, trees, cactus) with their footprint radius and current opacity (below 1
   * while faded for blocking the view). `height` is its top above the ground under its centre.
   */
  obstacles: () => { name: string; kind: string; x: number; y: number; z: number; height: number; radius: number; opacity: number }[];
  /**
   * Clips, the playing clip, the head bone's position in the lizard's own frame (+Z forward, +X its
   * left), and the spine fit: absolute pitch of the hips, chest and each tail bone (radians, positive
   * raises the end nearer the snout).
   */
  lizard: () => {
    clips: string[];
    current: string | undefined;
    head: { x: number; y: number; z: number };
    spine: { hips: number; chest: number; tail: number[] };
    /** A bite is under way, and how far the jaw hangs open now (radians). */
    biting: boolean;
    jawOpen: number;
    /** The drawn snout tip (world m) and the radius of its sphere. */
    snout: { x: number; y: number; z: number; r: number };
  };
  /**
   * Each foot's gap to the surface under it (m): the lowest point of its sole as drawn, minus the
   * physics surface height there. Positive floats, negative sinks in.
   */
  feet: () => { leg: string; gap: number }[];
  /**
   * How deep each point the drawn body keeps clear is inside a rock, log or the ground (m, 0 when
   * clear): two points on each tail bone from the hips back, then each foot.
   */
  clearance: () => number[];
  /**
   * The same points as `clearance`, as drawn, in the lizard's own frame (m, +Z forward), so a test
   * can see the tail or a foot jump from one frame to the next.
   */
  clearancePoints: () => { x: number; y: number; z: number }[];
  /** Feet position, facing, ground speed and movement state of the player (physics feet, not as drawn). */
  player: () => {
    x: number;
    y: number;
    z: number;
    yaw: number;
    speed: number;
    grounded: boolean;
    climbing: boolean;
    /** Standing on an animal (another iguana, a snake, a sea lion), which carries it as it moves (`Ride`). */
    mounted: boolean;
    swimming: boolean;
    /** Swimming pitch, radians, positive snout-up. */
    swimPitch: number;
    state: string;
  };
  /**
   * Every plant: its kind, root position, stem height (m), and current lean as a vector in the
   * ground plane (radians; points the way the top leans). `near` keeps only those within r of (x, z).
   */
  plants: (near?: { x: number; z: number; r: number }) => {
    kind: string;
    /** A big plant with a solid stem the lizard goes around; small ones it walks through. */
    solid: boolean;
    x: number;
    y: number;
    z: number;
    height: number;
    tiltX: number;
    tiltZ: number;
    /** How trampled: 1 just flattened, easing to 0 as it stands back up. */
    crush: number;
    /** 0 seedling to 1 full grown. */
    growth: number;
  }[];
  /**
   * Clear the ground of plants along the segment from (x0, z0) to (x1, z1), out to `r` either side
   * (each is eaten), for a test that needs to walk on open ground. Returns how many went.
   */
  clearPlants: (x0: number, z0: number, x1: number, z1: number, r: number) => number;
  /** Make a plant come up at (x, z), a seedling or `grown`; false if there's no room for it there. */
  sprout: (kind: string, x: number, z: number, grown?: boolean) => boolean;
  /**
   * The giant tortoise: where its centre stands, its facing (yaw, as the lizard's), what it's doing
   * and the clip playing, how far round its route it is (m), the route point 0.3 m ahead of it, and
   * the route itself (an oval: centre and half-axes).
   */
  tortoise: () => {
    x: number;
    y: number;
    z: number;
    yaw: number;
    state: string;
    clip: string | undefined;
    /** The lizard is riding on its shell. */
    ridden: boolean;
    /** Times it has walked onto the lizard and trampled it. */
    tramples: number;
    /** How far it has walked in all (m). */
    along: number;
    /** The point 0.3 m straight ahead of it, and where its mouth reaches the ground. */
    ahead: { x: number; z: number };
    mouth: { x: number; z: number };
    /** What it's making for: a fig, a plant or a spot in its meadow, and where. */
    heading: { kind: 'fig' | 'plant' | 'wander'; x: number; z: number } | null;
    /** Seconds since it last ate. */
    sinceMeal: number;
    /** Its meadow (an oval: centre and half-axes). */
    route: { x: number; z: number; rx: number; rz: number };
  };
  /** Make the tortoise lie down for a rest now, eat the next plant it comes to, or wander off toward a spot. */
  tortoiseDo: (action: 'eat' | 'rest' | { x: number; z: number }) => void;
  /** Stand the tortoise at (x, z) facing `yaw`, walking, and say how long since it ate. */
  tortoisePlace: (x: number, z: number, yaw: number, sinceMeal?: number) => void;
  /** The figs from the fig tree: where each is, whether it's falling, lying, lost in the crack or eaten, and how often the lizard has pushed it. */
  figs: () => { x: number; y: number; z: number; state: string; pushed: number }[];
  /** Lay fig `i` (making more if there are fewer) on the ground at (x, z). */
  figPlace: (i: number, x: number, z: number) => void;
  figTree: () => { x: number; z: number; roots: { x: number; y: number; z: number; r: number }[] };
  /** The dead tree on the crack's rim: standing, falling or fallen, its foot, how far over it is (radians) and its tip. */
  snag: () => { state: string; x: number; y: number; z: number; angle: number; tip: { x: number; y: number; z: number } };
  /** Knock the dead tree over now. */
  knockSnag: () => void;
  /** The crack at z: its centre line's x, half-width and depth (m). */
  crack: (z: number) => { x: number; half: number; depth: number };
  /** The island's objective: whether the lizard is over the crack ('home'), how far along, falls into the crack, and the objective line. */
  /** Go on from the island once it's over the crack (C): walk out west up the bank toward the mangrove lagoon as the screen fades. In tests nothing is loaded after; `left` says it would have been. `trees`: the lagoon's trees loaded into the view. */
  islandLeave: () => void;
  islandWalkOut: () => { walking: boolean; fade: number; left: boolean; lagoonInView: boolean; trees: number };
  islandRun: () => { state: string; progress: string; falls: number; fallen: 'stuck' | 'climbing' | null; text: string; hint: string; done: boolean };
  /**
   * The Sally Lightfoot crabs: where each stands, its facing (yaw, as the lizard's; it walks
   * sideways), what it's doing and the clip playing, whether it lives on a rock pile, how many hops
   * it has made, and who it's grooming.
   */
  crabs: () => {
    x: number;
    y: number;
    z: number;
    yaw: number;
    state: string;
    clip: string | undefined;
    onPile: boolean;
    hops: number;
    /** Who it's grooming or on its way to groom: 'player', another iguana's index, or null. */
    grooming: 'player' | number | null;
    /** Caught by the hawk and lying there, and eaten (off the rocks until it comes back). */
    dead: boolean;
    gone: boolean;
  }[];
  /** The crab's animation clips. */
  crabClips: () => string[];
  /** Send crab i walking to (x, z); it ignores the lizard until it gets there or is stopped. */
  crabGo: (i: number, x: number, z: number) => void;
  /** Put crab i down at (x, z), on the first surface below `y` (default 1 m). */
  crabPlace: (i: number, x: number, z: number, y?: number) => void;
  /**
   * The other marine iguanas: where each one's feet are, its facing, its home on the shore, what it's
   * doing (basking, shuffling to a new spot, going to food, grazing, going back to land), its movement
   * state and clip, whether it's on the ground or swimming, whether it's sneezing now, counts of its
   * sneezes, bites and meals, the algae patch it's going to or grazing, and the ground under it.
   */
  iguanas: () => {
    x: number;
    y: number;
    z: number;
    yaw: number;
    home: { x: number; z: number };
    activity: string;
    state: string;
    clip: string | undefined;
    grounded: boolean;
    swimming: boolean;
    sneezing: boolean;
    sneezes: number;
    bites: number;
    /** Its bite clip is playing. */
    biting: boolean;
    meals: number;
    meal: { id: number; x: number; y: number; z: number } | null;
    /** How far its drawn snout is from the fronds of that patch (m), or null. */
    touch: number | null;
    /** How much the ground under it is bare black lava, 0 (sand, soil) to 1. */
    lava: number;
    /** Strikes the hawk has landed on it, whether it's down, and whether it's been eaten. */
    hits: number;
    down: boolean;
    gone: boolean;
    /** Who it's going to bask beside: 'player', an iguana's index, or null. */
    mate: 'player' | number | null;
  }[];
  /**
   * Send iguana i to feed as soon as it can, make it get up and find somewhere else to bask, or make
   * it sneeze when next on land and still.
   */
  iguanaDo: (i: number, action: 'feed' | 'move' | 'sneeze') => void;
  /** Startle iguana i as if from (x, z): it bolts straight away from there. */
  iguanaScare: (i: number, x: number, z: number) => void;
  /** Put iguana i down at (x, z) facing `yaw`, basking there for `stay` seconds (default a minute). */
  iguanaPlace: (i: number, x: number, z: number, yaw: number, stay?: number) => void;
  /** How much the ground at (x, z) is bare black lava, 0 to 1. */
  lava: (x: number, z: number) => number;
  /** Salt spray droplets in the air. */
  saltSpray: () => number;
  /** The sea: height of its surface, and how deep the open sea floor lies below it. */
  ocean: () => { waterY: number; depth: number };
  /** X of the waterline at a given z (the sea is to the east, +X). */
  shoreX: (z: number) => number;
  /**
   * The rock piles running out into the sea: each runs east along z from x0 on the lava to x1 in the
   * water, its crest `peak` above the sea surface. Their slabs are obstacles named after the pile.
   */
  rockPiles: () => { name: string; z: number; x0: number; x1: number; peak: number }[];
  /**
   * The sheltered gaps beside the rock piles: a broad slab on two low ones, with room under it to
   * hide from the hawk. `reach` is how far out from the middle the roof covers (m).
   */
  shelters: () => { name: string; x: number; y: number; z: number; roofY: number; reach: number }[];
  /** Algae patches still growing, or only those within r of (x, y, z), nearest first; `grown` is how far in (0 to 1). */
  algae: (near?: { x: number; y: number; z: number; r: number }) => { id: number; kind: string; x: number; y: number; z: number; grown: number }[];
  /** Remove (eat) the algae patch with this id; false if there's none. */
  removeAlgae: (id: number) => boolean;
  /** Bite, as pressing F does; false while a bite is already under way. */
  bite: () => boolean;
  /**
   * The player's bites so far, those that got algae, what the last one got (null if nothing), and
   * whether algae is within a bite now (the "[F] to eat" prompt shows).
   */
  feeding: () => { bites: number; mouthfuls: number; lastBite: { id: number; ate: boolean } | null; canEat: boolean };
  /** Sprout a new algae patch on a bare site on the rocks now; its id, or null if there's no room. */
  sproutAlgae: () => number | null;
  /** Ripples spreading on the pond: where each started, seconds since, and its strength (0.35 wake to 1.2 splash). */
  ripples: () => { x: number; z: number; age: number; strength: number }[];
  /** `faded` names the obstacles currently blocking the view of the lizard. */
  camera: () => { x: number; y: number; z: number; yaw: number; pitch: number; arm: number; distance: number; faded: string[] };
  /**
   * Override player input fields (merged over the real devices) for exactly `forSteps` physics
   * steps, or until called with null when `forSteps` is 0. Camera look is not affected.
   */
  setInput: (input: Partial<InputState> | null, forSteps?: number) => void;
  /**
   * Pin the camera at this offset from the lizard's feet, or from the point `at`, looking at it (for
   * screenshots); null releases it.
   */
  viewFrom: (offset: { x: number; y: number; z: number } | null, at?: { x: number; y: number; z: number }) => void;
  /** Place the player's feet at (x, z) facing `yaw`, on the ground or at height `y`, with the camera behind. */
  /**
   * The hawk: where it is (its middle, world m), its speed, state and clip, what it's hunting and
   * whether it could see it at its last look, whether it's eating a kill, how many animals its shadow
   * has sent running, strikes made and landed, and the perch it's on or bound for.
   */
  hawk: () => {
    x: number;
    y: number;
    z: number;
    speed: number;
    state: string;
    clip: string | null;
    hunting: boolean;
    feeding: boolean;
    quarry: { kind: string; index: number } | null;
    scared: number;
    seesPrey: boolean;
    strikes: number;
    hitsLanded: number;
    /** Attacks on the lizard that came to nothing: a strike that missed, or a stoop it pulled out of. */
    dodged: number;
    /** Hunts of the lizard it gave up on, the lizard still alive, after diving at it at least once. */
    survived: number;
    /** How many times the lizard has flushed it off a perch. */
    flushed: number;
    /** How many times the lizard moving about beside a kill has driven it off its meal. */
    drivenOff: number;
    perch: number;
    enabled: boolean;
  };
  hawkClips: () => string[];
  /** Where the hawk can perch: a spot on top of a rock or a tree, and the way it faces. */
  hawkPerches: () => { x: number; y: number; z: number; yaw: number; on: string }[];
  /** The lowest drawn point of the hawk's toes and of its tail (world y). */
  hawkLowest: () => { feet: number; tail: number };
  /** Put the hawk straight onto perch `i`, sitting. */
  hawkSit: (i: number) => void;
  /**
   * 'hunt': go for the lizard now; 'hunt_iguana' and 'hunt_crab': for the nearest of those; 'off':
   * never hunt (tests that aren't about it); 'on'; 'perch'; 'soar'.
   */
  hawkDo: (action: 'hunt' | 'hunt_iguana' | 'hunt_crab' | 'off' | 'on' | 'perch' | 'soar') => void;
  /**
   * Stop these other iguanas (by index) and the crabs where they stand, for tests that aren't about
   * them: they cost most of each step. Paused iguanas stay solid; the hawk passes paused animals over.
   */
  pause: (paused: { iguanas?: number[]; crabs?: boolean }) => void;
  /** Corals and urchins on the sea floor and the sunken rocks (world/reef.ts): where each grows from and the height of its top. */
  corals: () => { kind: string; x: number; y: number; z: number; top: number }[];
  /**
   * The reef fish (creatures/fish.ts): species, which school (named by its home), where each is,
   * its speed (m/s) and length (m), the sea floor under it, and whether it's darting from a threat.
   */
  fish: () => { species: string; school: string; x: number; y: number; z: number; speed: number; length: number; bottom: number; darting: boolean }[];
  /** Fish the lizard's body has touched so far (the "Touch a fish" goal). */
  fishTouched: () => number;
  /** Whether a predator's eye at `from` could see the point (x, y, z) (world/cover.ts). */
  inSight: (from: { x: number; y: number; z: number }, x: number, y: number, z: number) => boolean;
  /**
   * How many of the lizard's watched spheres (head to tail base) an eye at `from` sees, out of how
   * many, and whether that's enough for the hawk to see the lizard (more than half).
   */
  lizardInView: (from: { x: number; y: number; z: number }) => { seen: number; of: number; sees: boolean };
  /**
   * The hawk's hits on the lizard, whether it's knocked down and the countdown's whole seconds, whether
   * it's hunted, a flinch under way, and the dust and feathers in the air from strikes.
   */
  wounds: () => { hits: number; down: boolean; downBy: string | null; countdown: number | null; hunted: boolean; flinching: boolean; puff: number };
  /** Health, warmth, fullness and air (0 to 1), their rates, the cold's speed scale, and what the surroundings read. */
  vitals: () => {
    health: number;
    warmth: number;
    fullness: number;
    air: number;
    rate: { health: number; warmth: number };
    speedScale: number;
    frozen: boolean;
    /** A crab is up on its back grooming it, so it mends faster. */
    groomed: boolean;
    climate: { sun: number; surface: number; surfaceKind: string; company: number; companyScale: number; wet: boolean; underwater: boolean };
  };
  /** Set any of the bars; `frozen` holds them where they are (specs freeze them at boot). */
  setVitals: (v: Partial<{ health: number; warmth: number; fullness: number; air: number; frozen: boolean }>) => void;
  /** The goals in the bottom-left tab ('hawk', 'tortoise', 'crab', 'iguana', 'fish') and which are done. */
  goals: () => { id: string; label: string; done: boolean }[];
  /** Tick goal `id` off now, with its animation; false if it's unknown or already done. */
  completeGoal: (id: string) => boolean;
  teleport: (x: number, z: number, yaw: number, y?: number) => void;
}

/**
 * State exposed on `window.__dunes` on the nesting dunes level (`?level=dunes`), where the island's
 * `__game` isn't set. The shared hooks work as `GameTestHooks` describes them.
 */
export interface DunesTestHooks
  extends Pick<GameTestHooks, 'ready' | 'physicsSteps' | 'advance' | 'frame' | 'terrainHeight' | 'groundAt' | 'obstacles' | 'player' | 'camera' | 'setInput' | 'viewFrom' | 'teleport'> {
  /** Each racer snake: state, where its neck is and its course, speed, lift, what it's after and counts. */
  racers(): {
    state: string;
    x: number;
    y: number;
    z: number;
    course: number;
    speed: number;
    lift: number;
    prey: string | null;
    home: { x: number; z: number };
    strikes: number;
    catches: number;
    chases: number;
    giveUps: number;
    paused: boolean;
    /** Length of path its body lies along (m), and its own length. */
    trail: number;
    length: number;
  }[];
  /**
   * One racer's body as posed: its joints (world m, head first) and the arc distance of each back from
   * the neck, and the world position of each spine bone of its skin (the same order, minus the head).
   */
  racerBody(i: number): { joints: { x: number; y: number; z: number }[]; arcs: number[]; bones: { x: number; y: number; z: number }[] };
  /** Lay racer `i` coiled at (x, z) with its head along `yaw`, lying up there (its new home). */
  placeRacer(i: number, x: number, z: number, yaw: number): void;
  /** Stop or start the racers and the other hatchlings: `true`/`false` for all, or the indices to leave running. */
  pause(what: { racers?: boolean | number[]; hatchlings?: boolean | number[] }): void;
  /** The other hatchlings: phase, feet, and how many made it or were caught. */
  hatchlings(): { phase: string; x: number; y: number; z: number; made: number; caught: number; paused: boolean }[];
  /** Put hatchling `i` running from (x, z) along `yaw`. */
  placeHatchling(i: number, x: number, z: number, yaw: number): void;
  /** The run: state, clock, best, counts, how much danger the lizard's in, and the goals. */
  run(): {
    state: string;
    time: number;
    best: number | null;
    attempts: number;
    catches: number;
    finishes: number;
    /** The furthest safe point reached this attempt, or -1, and whether the lizard is in one now. */
    checkpoint: number;
    safe: boolean;
    danger: string;
    inCover: boolean;
    goals: { id: string; label: string; done: boolean }[];
    /** The objective box: what finishes the stage, the hint toward it, and whether this run has done it. */
    objective: { text: string; hint: string; done: boolean };
  };
  /** Start the run over (R). */
  restart(): void;
  /** Go on from a won run (C): walk in among the adults as the screen fades. In tests nothing is loaded after; `arrival().left` says it would have been. */
  leave(): void;
  /** Walking in: whether it has begun, how far the screen has faded (0 to 1), and whether the next stage was asked for. */
  arrival(): { walking: boolean; fade: number; left: boolean };
  /** The colony at the finish: how many adults and crabs, and the adults' sneezes so far. */
  colony(): { adults: number; crabs: number; sneezes: number };
  /** The saltbushes (and whether each is see-through now), and the burrow mouths. */
  bushes(): { name: string; x: number; y: number; z: number; radius: number; height: number; faded: boolean }[];
  burrows(): { x: number; z: number; yaw: number }[];
  /** The start and finish: the nest burrow and the colony (its middle and reach). */
  marks(): {
    start: { x: number; z: number; yaw: number };
    safe: { x: number; z: number; r: number; yaw: number }[];
    finish: { x: number; z: number; r: number };
  };
}

export interface LagoonTestHooks
  extends Pick<GameTestHooks, 'ready' | 'physicsSteps' | 'advance' | 'frame' | 'terrainHeight' | 'groundAt' | 'obstacles' | 'player' | 'camera' | 'setInput' | 'viewFrom' | 'teleport'> {
  /** Each lava heron: state, where it stands and faces, its bill tip (world m), what it sees, and counts. */
  herons(): {
    state: string;
    x: number;
    y: number;
    z: number;
    yaw: number;
    bill: { x: number; y: number; z: number };
    sees: boolean;
    /** Seconds since it last saw the lizard while hunting, and left on the alert after losing it. */
    unseen: number;
    alert: number;
    strikes: number;
    catches: number;
    paused: boolean;
  }[];
  /** One heron as drawn: each bone's world position by name, and its feet (world m). */
  heronBody(i: number): { bones: Record<string, { x: number; y: number; z: number }>; feet: { x: number; y: number; z: number }[] };
  /** Stand heron `i` at (x, z) facing `yaw`, waiting there (its spot from now on). */
  placeHeron(i: number, x: number, z: number, yaw: number): void;
  /** Whether (x, z) is in a red mangrove's root tangle, and whether a heron could wade there. */
  tangle(x: number, z: number): boolean;
  wadeable(x: number, z: number): boolean;
  /** The island's bars here too: health, warmth, food, air (0 to 1), how they're changing, and whether it's down and why. */
  vitals(): {
    health: number;
    warmth: number;
    fullness: number;
    air: number;
    rate: { health: number; warmth: number };
    speedScale: number;
    frozen: boolean;
    cause: string | null;
    down: boolean;
    downBy: string | null;
  };
  /** Set bars, or hold them (`frozen`: strikes still land, nothing drifts). */
  setVitals(v: Partial<{ health: number; warmth: number; fullness: number; air: number; frozen: boolean }>): void;
  /** The juvenile fish among the mangrove roots: which shoal, species, where each is and how fast it's going (m/s). */
  fry(): { shoal: number; species: string; x: number; y: number; z: number; speed: number }[];
  /** The fry shoals: species, home, and the roots standing in the water round it (centre and radius). */
  fryShoals(): { species: string; x: number; z: number; roots: { x: number; z: number; r: number }[] }[];
  /** Darts so far, all fry together. */
  fryDarts(): number;
  /** The lagoon's algae patches: gutweed on the lava, Bostrychia on the mangrove roots, and how grown each is (0 to 1). */
  algae(): { id: number; kind: string; x: number; y: number; z: number; grown: number }[];
  /** Bite, as pressing F does; false while a bite is already under way. */
  bite(): boolean;
  /** The player's bites so far, those that got algae, and whether algae is within a bite now (the "[F] to eat" prompt shows). */
  feeding(): { bites: number; mouthfuls: number; canEat: boolean };
  /** Heron `i`'s standing spots. */
  haunts(i: number): { x: number; z: number; yaw: number }[];
  /** Stop or start the herons and the sharks and rays: `true`/`false` for all, or for herons the indices to leave running. */
  pause(what: { herons?: boolean | number[]; swimmers?: boolean }): void;
  /** The drift log: state, middle (world m), heading, drift speed, and counts. */
  log(): {
    state: string;
    x: number;
    y: number;
    z: number;
    heading: number;
    speed: number;
    inChannel: boolean;
    pushes: number;
    reachedChannel: number;
    lost: number;
    ridden: number;
    rider: boolean;
    /** How far it's rolled (radians, fork side down positive), how deep its keel reaches (m), and whether it's touching anything solid. */
    roll: number;
    keelDepth: number;
    /** Hooked on a twig of the wrack racked on the snag, swinging round on it. */
    hooked: boolean;
    touching: boolean;
    /** Where it touches anything this step: the bed, a piece of wrack, or anything else solid. */
    contacts: { x: number; y: number; z: number; what: string }[];
    ends: { x: number; y: number; z: number }[];
    /** The main limb's joints, butt to tip: the way along its top. */
    spine: { x: number; y: number; z: number }[];
  };
  /** The drift wrack: how open the creek is (0 to 1), how many pieces are racked on the snag, and each piece (with the middle of its share of the tangle across the creek, `cellZ`). */
  wrack(): { open: number; racked: number; pieces: { kind: string; state: string; hold: number; shake: number; cellZ: number; x: number; y: number; z: number }[] };
  /** Rack every piece on the snag at once. */
  rackWrack(): void;
  /** The fallen propagules: how many shoves so far, and each one (its middle, heading, and stuck upright, toppling or loose). */
  pods(): { shoves: number; list: { state: string; x: number; y: number; z: number; heading: number }[] };
  /** Work a piece free of the dam at once, toppling out along (x, z) at that speed (m/s). */
  pushWrack(i: number, x: number, z: number): void;
  /** A point given in the log's own frame (m, X along its main limb, Y up, the big fork toward -Z), in the world. */
  logPoint(x: number, y: number, z: number): { x: number; y: number; z: number };
  /** Put the log at (x, z), its main limb along `heading`, rolled by `roll`, at rest. */
  placeLog(x: number, z: number, heading: number, roll?: number): void;
  /** Sharks and rays: kind, state, home pool, where each is (its belly) and faces, the top of its fins or wingtips, speed, and a shark's bites. */
  swimmers(): { kind: string; state: string; pool: number; x: number; y: number; z: number; top: number; yaw: number; speed: number; bites: number }[];
  /** Put swimmer `i` at (x, z) facing `yaw`, calm. */
  placeSwimmer(i: number, x: number, z: number, yaw: number): void;
  /** The channel's middle and half-width at z, the current there (m/s), and water depth at (x, z). */
  channel(z: number): { x: number; half: number };
  current(x: number, z: number): { x: number; z: number };
  depth(x: number, z: number): number;
  /** The run, as the dunes'. */
  run(): {
    state: string;
    time: number;
    best: number | null;
    attempts: number;
    catches: number;
    finishes: number;
    checkpoint: number;
    safe: boolean;
    danger: string;
    goals: { id: string; label: string; done: boolean }[];
    /** The objective box: what finishes the stage, the hint toward it, and whether this run has done it. */
    objective: { text: string; hint: string; done: boolean };
  };
  restart(): void;
  /** Red mangroves: where each stands and how far its roots reach. */
  mangroves(): { name: string; x: number; z: number; reach: number; sapling: boolean }[];
  /** Start, safe point, finish, the log's pool, the creek, and the narrows where the log jams. */
  marks(): {
    start: { x: number; z: number; yaw: number };
    safe: { x: number; z: number; r: number; yaw: number }[];
    finish: { x: number; z: number; r: number };
    pool: { x: number; z: number; r: number };
    creek: { z: number; half: number };
    jam: { x: number; z: number };
    /** Where the drift wrack lies dammed in the creek's mouth, and the drowned snag it racks up on. */
    dam: { x: number; z: number };
    snag: { x: number; z: number };
  };
}

export interface TunnelsTestHooks
  extends Pick<GameTestHooks, 'ready' | 'physicsSteps' | 'advance' | 'frame' | 'terrainHeight' | 'groundAt' | 'player' | 'camera' | 'setInput' | 'viewFrom' | 'teleport'>,
    Pick<LagoonTestHooks, 'vitals' | 'setVitals'> {
  /** The run: state, clock, falls through holes (by hole name), climbs, leaps, swim, skylights basked under, goals. */
  run(): {
    state: string;
    time: number;
    best: number | null;
    attempts: number;
    finishes: number;
    drops: string[];
    climbs: number;
    leaps: number;
    swam: boolean;
    /** Times an owl caught the lizard, and where it goes back to after one. */
    catches: number;
    checkpoint: { x: number; y: number; z: number; yaw: number };
    basked: boolean[];
    goals: { id: string; label: string; done: boolean }[];
    /** The objective box: what finishes the stage, the hint toward it, and whether this run has done it. */
    objective: { text: string; hint: string; done: boolean };
  };
  restart(): void;
  /** The barn owls: which skylight each roosts in, what it's doing, where it is, and the floor it hunts (its skylight's middle). */
  owls(): { name: string; state: string; x: number; y: number; z: number; under: { x: number; y: number; z: number } }[];
  /** The whitetip pups in the flooded mouth: resting, bolting, away at sea or coming back. */
  sharks(): { state: string; x: number; y: number; z: number }[];
  /** The layout from `tunnels.json`: floors, start, finish, holes, rubble piles, skylights, the flooded dip. */
  layout(): {
    floors: number[];
    top: number;
    start: { x: number; z: number; yaw: number };
    finish: { x: number; z: number; r: number };
    holes: { kind: string; name: string; a: { x: number; z: number }; b: { x: number; z: number }; r: number }[];
    ramps: { name: string; foot: { x: number; z: number }; top: { x: number; z: number } }[];
    /** Each rubble pile's steps: how many, each riser's height and the treads' depth (m). */
    steps: { count: number; riser: number; tread: number };
    skylights: { name: string; x: number; z: number; r: number }[];
    pools: { x: number; z: number; rx: number; rz: number; depth: number }[];
    roosts: { name: string; x: number; y: number; z: number; dx: number; dz: number }[];
    islet: { x: number; z: number; r: number };
  };
  /** The baked light at a point: sun (open sky along the sun's slant) and glow, 0 to 1. */
  light(x: number, y: number, z: number): { sun: number; glow: number };
  /** The rock's surface straight down from (x, from, z), or null: the floor under a point on either floor. */
  floorBelow(x: number, z: number, from: number): number | null;
  /** Whether (x, z) is open on the lower floor (a tube, room, the jameo or the cove), not inside the rock between them. */
  floorOpen(x: number, z: number): boolean;
  /** Whether nothing drawn lies between the follow camera and the point on the lizard it looks at (rock the section cuts away doesn't count). */
  cameraClear(): boolean;
  /**
   * What lies on the floors (`src/tunnels/litter.ts`): pieces laid by kind, the climbable stones (solid,
   * by floor), where each green thing grew with the baked glow there, and its triangles drawn now and in all.
   */
  litter(): {
    counts: Record<string, number>;
    solids: { x: number; z: number; r: number; floor: number }[];
    green: { x: number; y: number; z: number; glow: number }[];
    triangles: { drawn: number; all: number };
  };
}

export interface BeachTestHooks
  extends Pick<GameTestHooks, 'ready' | 'physicsSteps' | 'advance' | 'frame' | 'terrainHeight' | 'groundAt' | 'obstacles' | 'player' | 'camera' | 'setInput' | 'viewFrom' | 'teleport'> {
  /** How deep the drawn lizard's skin is inside the ground or a rock at its deepest point, as last drawn (m). */
  skinDepth(): number;
  /** The run: state, clock, where it came ashore, danger, goals. */
  run(): {
    state: string;
    time: number;
    best: number | null;
    attempts: number;
    catches: number;
    finishes: number;
    ashore: { x: number; z: number } | null;
    danger: string;
    held: boolean;
    goals: { id: string; label: string; done: boolean }[];
    objective: { text: string; hint: string; done: boolean };
  };
  restart(): void;
  /** The bull: state, where he is and faces, his muzzle, whether he's swimming, and counts; the cows and pups. */
  sealions(): {
    /** `quarry`: what he's rearing at or charging, 'lizard' or a rival male's index; `routs`: rival males he's charged off. */
    bull: { state: string; x: number; y: number; z: number; yaw: number; nose: { x: number; z: number }; swim: number; dodged: number; hits: number; quarry: 'lizard' | number; routs: number };
    /** `gaps`: for each solid part of her trunk, rump to head, how far its underside is above the sand (m); `alarm`: her bark left (s). */
    cows: { x: number; z: number; yaw: number; lift: number; gaps: number[]; alarm: number }[];
    pups: { state: string; x: number; z: number; yaw: number; mother: number }[];
    nudges: number;
  };
  /** Whether (x, z) is beside a cow (and she isn't barking), where the bull won't charge. */
  sheltered(x: number, z: number): boolean;
  /** The algae patches growing: where, and how far grown (0..1). */
  algae(): { id: number; x: number; y: number; z: number; grown: number }[];
  /** The bull as drawn: each bone's world position by name. */
  bullBones(): Record<string, { x: number; y: number; z: number }>;
  /** Stand the bull at (x, z) facing `yaw`, on his beat or charging. */
  placeBull(x: number, z: number, yaw: number, state?: 'patrol' | 'charge'): void;
  /**
   * The rival males (state, rock, where, displays answered; fighting: his phase, stance, up on his
   * rock's top or not, tumbling or hesitating (s left), knocked back how fast, m/s), who holds each
   * rock, the females and the counts.
   */
  rivals(): {
    males: { state: string; rock: number; x: number; y: number; z: number; yaw: number; exchanges: number; displaying: boolean; challenging: boolean; level: number; flat: boolean; phase: string; pose: string | null; onTop: boolean; tumble: number; knock: number }[];
    owner: (number | 'player' | null)[];
    females: { state: string; x: number; z: number }[];
    claiming: { rock: number; t: number } | null;
    /** Displays answered (warm), and each rock claimed at some point this run. */
    displaysAnswered: number;
    won: boolean[];
    shoveWins: number;
    /** The old male beaten off his rock (he has quit the lek). */
    oldBeaten: boolean;
    /** Males knocked off their rock's top by a lunge; times the lizard has been bowled over, and how long it's still down (s). */
    knockOffs: number;
    tumbles: number;
    tumble: number;
    claims: number;
    defended: number;
    courtship: number;
    chosen: boolean;
    /** The player's display under way (s in), or -1. */
    playerDisplay: number;
    /** The lizard's own lunge (F): rearing up, going, or finding its feet; null when it isn't. */
    lunge: string | null;
  };
  /** Send rival `i` off to sulk now (its rock vacant), bring it back to challenge now, or have the bull charge it off (`routed`). */
  rivalTo(i: number, state: 'retreat' | 'return' | 'routed'): void;
  /** Stand rival `i` at (x, z), facing `yaw`. */
  placeRival(i: number, x: number, z: number, yaw: number): void;
  /** The display rocks: middle, top radius and the height of the top (world m). */
  displayRocks(): { x: number; z: number; r: number; top: number }[];
  /** The penguins and cormorants: where each is, swimming or not; whether the lizard has swum with each kind. */
  birds(): { kind: string; x: number; y: number; z: number; swim: number }[];
  /** The penguin and the cormorant that go to sea and back: what each is doing, and how far under it is on a dive (0..1). */
  birdTrips(): { kind: string; state: string; under: number; x: number; y: number; z: number; /** How far (m) each part of its solid body is from its feet. */ solid: number[] }[];
  /** The ellipses the swimming penguins follow (middle and half-widths, m). */
  swimLoops(): { x: number; z: number; rx: number; rz: number }[];
  birdGoals(): { egg: boolean; gift: boolean };
  /** The penguin's egg and the crab after it (lurking, creeping up, pecking at the egg, running off). */
  nest(): { state: string; x: number; z: number; eggs: { x: number; z: number; broken: boolean }[]; left: number; guarded: number; scares: number; pecked: number };
  /** Hold the nesting penguin home (true) or away (false) whatever its trip, or let it go by its trip (null). */
  nestParent(home: boolean | null): void;
  /** The drift seaweed (adrift, being fetched, carried, displayed over, in the nest) and the cormorant it's for (0 the one always drying, 1 the one that goes to sea). */
  seaweed(): { state: string; to: number; x: number; y: number; z: number; shoves: number; given: number; cormorant: { x: number; z: number; drying: boolean; courting: number } };
  /** Put the seaweed back adrift at (x, z). */
  placeSeaweed(x: number, z: number): void;
  /** The island's bars, as the lagoon's. */
  vitals(): { health: number; warmth: number; fullness: number; air: number; down: boolean; downBy: string | null };
  setVitals(v: Partial<{ health: number; warmth: number; fullness: number; air: number; frozen: boolean }>): void;
  /** Stop or start the sea lions, the rivals and females. */
  pause(what: { sealions?: boolean; rivals?: boolean }): void;
  /** Start, the waterline at x, whether (x, z) is on the bull's stretch, and water depth. */
  start(): { x: number; z: number; yaw: number };
  shoreZ(x: number): number;
  onBullStretch(x: number, z: number): boolean;
  depth(x: number, z: number): number;
}

declare global {
  interface Window {
    __game?: GameTestHooks;
    __dunes?: DunesTestHooks;
    __lagoon?: LagoonTestHooks;
    __tunnels?: TunnelsTestHooks;
    __beach?: BeachTestHooks;
  }
}
