import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d';
import { wrapAngle } from '../math/angles';
import type { InputState } from '../input';
import { PlayerController } from '../player/controller';
import { MovementStateMachine, movementFacts } from '../player/state';
import type { LizardModel } from '../player/lizardModel';
import { LizardVisual } from '../player/visual';
import { CACTUS_GROUP, IGNORE_BODIES, IGUANA_GROUP, PLANT_STEM_GROUP, PLAYER_GROUP, RIVAL_GROUP, terrainHeight } from '../world/terrain';
import { DISPLAY_ROCKS, DISPLAY_TOPS, FEMALE_SPOTS, SULK_SPOTS } from './layout';
import { butt, KNOCK_EASE, LUNGE_REACH, meet, MISS_TIME, shove, type Side, TEMPERS, type Temper, TOUCH, TUMBLE, TUMBLE_TIME, uphill } from './scuffle';

/** Bitten by the bull, a male skids this fast (m/s) for this long (s) before he runs. */
const THROWN_SPEED = 0.35;
const THROWN_TIME = 0.6;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A display: the head bobbing, three times over this long (s). */
export const DISPLAY_TIME = 1.2;
/** The head's nod (radians, snout up) `t` s into a display. */
export function displayNod(t: number): number {
  if (t < 0 || t >= DISPLAY_TIME) return 0;
  const bob = Math.abs(Math.sin((t / DISPLAY_TIME) * 3 * Math.PI));
  return 0.42 * bob * Math.min(1, t / 0.1, (DISPLAY_TIME - t) / 0.15);
}
/**
 * How far a display has escalated, the way real males build it up: head-bobs at first (0), then
 * push-ups with them, the front of the body lifted on straightened forelegs (1), then bigger
 * push-ups (2). He keeps facing the lizard throughout: turned side-on, it read as bobbing at nothing.
 */
export type DisplayLevel = 0 | 1 | 2;
/** The push-up (radians, chest up) `t` s into a display at `level`: one with each bob. */
export function displayRear(t: number, level: number): number {
  if (level < 1 || t < 0 || t >= DISPLAY_TIME) return 0;
  return 0.2 * Math.abs(Math.sin((t / DISPLAY_TIME) * 3 * Math.PI)) * Math.min(1, t / 0.15, (DISPLAY_TIME - t) / 0.2);
}
/** Beaten, a male slinks off flat: head and chest low. */
const SUBMIT_NOD = -0.22;
/**
 * A male's head (nod, snout up) and chest (rear) as he fights: squared up, head low into the lizard;
 * gathering himself (the tell, big and slow on purpose), head jerked up and chest high; lunging or
 * rushing, head down and driving; off balance or tumbling, head thrown up and back.
 */
export type FightPose = 'brace' | 'gather' | 'lunge' | 'off';
const POSE_NOD: Record<FightPose, number> = { brace: 0.12, gather: 0.95, lunge: -0.2, off: 0.4 };
const POSE_REAR: Record<FightPose, number> = { brace: 0.06, gather: 0.5, lunge: 0.1, off: -0.05 };
/** How fast the head and chest go to each pose (1/s): slow into the tell, so it reads, then a snap into the lunge. */
const POSE_RATE: Record<FightPose, number> = { brace: 12, gather: 5, lunge: 30, off: 10 };

/** A rival warns a lizard this near his rock (m), and gives up warning past this. */
export const WARN = 0.9;
const LEAVE = 1.4;
/** He displays this often (s) while warning. */
const DISPLAY_GAP = 1.8;
/**
 * The lizard answers by standing its ground: still and facing him (within `FACE` radians), it bobs
 * back on its own as he finishes (`ANSWER_AFTER` s into his display, up to `ANSWER`). Held still
 * through its own display, that's an exchange; moving before it's done just cuts it short.
 */
export const ANSWER = 2.5;
const ANSWER_AFTER = 0.6;
export const FACE = 0.7;
/** A beaten male sulks this long (s) before coming back to challenge. */
export const SULK = 14;
/**
 * Up on a rock's top, with its male off it, this long (s) wins the rock (and beats him); a challenger
 * kept off it this long while the lizard's up there gives up, and one up there this long while it's
 * off takes it back. Away from it this long, with no challenger about, it's lost.
 */
export const HOLD_TIME = 1.5;
const AWAY_TIME = 4;
/** A female comes this near the lizard on its rock (m), and two displays to her this far apart (s) win her. */
const COURT = 0.2;
const COURT_GAP = 1.0;
export const COURTSHIP = 2;

/**
 * The three rival males, easiest to the west: how big each is drawn and how he fights (`TEMPERS`,
 * scuffle.ts). The young one rushes; the seasoned one braces on his rock and lunges; the old one,
 * three times the lizard's weight, is a wall head on, and comes off his rock to chase an intruder.
 */
export const RIVALS = [
  { scale: 1, temper: TEMPERS.young, tint: [1, 0.97, 0.95], name: 'young' },
  { scale: 1.75, temper: TEMPERS.old, tint: [0.88, 0.84, 0.84], name: 'old' },
  { scale: 1.3, temper: TEMPERS.seasoned, tint: [0.96, 0.92, 0.9], name: 'seasoned' },
] as const;
/** A rival's fighting state, fresh. */
const FRESH = { phase: 'wait', phaseT: 0, lunges: 0, followUp: false, landed: false, landedT: 0, knockX: 0, knockZ: 0, moveX: 0, moveZ: 0, tumble: 0, wasOn: true, sinceHit: Infinity } as const satisfies Partial<Rival>;
/** He fights a lizard this near (m, centre to centre) or up on his rock. */
const ENGAGE = 0.45;
const CHASER_ENGAGE = 0.3;
/** The young male rushes for this long (s), then falls back to his rock for this long. */
const RUSH_TIME = 0.6;
const REST_TIME = 1.0;
/** The seasoned male's tell, his lunge, and how long he's off balance after (s); between lunges he waits one of these in turn (s). */
const GATHER_TIME = 0.8;
const LUNGE_TIME = 0.25;
const OFF_TIME = 0.6;
const WAITS = [0.9, 1.4, 0.7, 1.1];
/** A lunge starts only with the lizard within this (m, skin to skin) ahead. */
const LUNGE_FROM = 0.09;
/**
 * The lizard's own lunge (F, the males' move: the user's ask 2026-12-22): it rears up this long (s),
 * off balance and only able to turn, then throws itself forward for up to `REAR_LUNGE_TIME`, hitting
 * `REAR_POWER` as hard as a male its weight would. Then a moment before it can rear again.
 */
const REAR_TIME = 0.3;
const REAR_LUNGE_TIME = 0.45;
/** It ends sooner once it has gone this far (m): only a rock's steep foot holds it up. */
const REAR_LUNGE_FAR = 0.24;
/** How much faster than its run it goes in the lunge. */
export const REAR_STRIDE = 1.7;
const REAR_POWER = 1.7;
/** However well it lands, it knocks a male its own weight back no faster than this (m/s), a heavier one less: a tumble, not a flight. */
const REAR_KNOCK_MAX = 0.9;
/** The speed it throws itself forward at (m/s; its run is 0.6). */
const REAR_SPEED = 0.7;
/** It springs off its hind feet for the first of the lunge (s). */
const REAR_SPRING = 0.03;
/** Below him, as at his rock's foot, it springs higher: up to this long (s) for him `REAR_HIGH` (m) or more above. */
const REAR_SPRING_HIGH = 0.06;
const REAR_HIGH = 0.06;
/** This near him (m, middle to middle) on the level it doesn't spring at all; and how much of its speed is left as a lunge ends. */
const REAR_CLOSE = 0.2;
const REAR_STOP = 0.2;
/** Thrown up at him from below, it still lands with at least this much of its strength (a push gets only half). */
const REAR_SLOPE = 0.85;
const REAR_REST = 0.35;
/** F is a lunge with a rival male this near (m, middle to middle), whatever he's up to; otherwise a bite. */
const REAR_NEAR = 0.5;
/** Pressed while it can't rear just yet (bowled over, finding its feet), it does as soon as it can within this long (s). */
const REAR_BUFFER = 0.5;
/** Aim: rearing and going, it turns itself toward the nearest male by up to this much in all (radians, 10 degrees: the user's ask 2026-12-22), this fast (rad/s). */
const REAR_AIM = Math.PI / 18;
const REAR_AIM_RATE = 1;
/** The lizard braced, standing its ground (its brace against a push). */
const LIZARD_BRACE = 0.3;
/** A lunge that misses counts as a miss only with a male this near (m, skin to skin). */
const MISS_NEAR = 0.15;
/** The old male's rock, the lek's best: in the middle, nearest the females, the only one they come to. */
export const OLD_ROCK = 1;
/** The old male chases an intruder off at a walk this fast (0 to 1), until it's this far ahead of him (m) or for this long (s). */
const CHASE_PACE = 1;
export const CHASE_LOSE = 1.0;
const CHASE_TIME = 30;
/**
 * The old male's pace over the lizard's: chasing it at a run (a running lizard gets away), and
 * racing back to his rock when it's nearer it than he is (his stride is longer: he's quick to get back).
 */
const CHASE_STRIDE = 0.85;
const RACE_STRIDE = 1.4;
/** Knocks and pushes move a body through this time constant (s): a shove builds over a few frames rather than jumping. */
const FOLLOW = 0.06;
/** A chasing male shoves the lizard again no sooner than this after the last (s). */
const CHASE_REKNOCK = 1.0;
/** Feet this far (m) out over a display rock's flat face still count as up on it. */
const TOP_GIVE = 0.008;

/** Whether (x, z) is inside outline `poly` (anticlockwise, convex), or within `give` of its edge. */
function within(poly: { x: number; z: number }[], x: number, z: number, give: number): boolean {
  let worst = Infinity;
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k];
    const b = poly[(k + 1) % poly.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const len = Math.hypot(ex, ez) || 1;
    // Inward distance from this edge (positive inside an anticlockwise outline, seen from above).
    worst = Math.min(worst, (ex * (z - a.z) - ez * (x - a.x)) / len);
  }
  return worst > -give;
}

/** A male this near the lizard (m, skin to skin) on his rock's flank is fighting it for the top: its claim doesn't count. */
const PRESS_GAP = 0.012;
/** Charged off the bull's beach, a male flees here (out past the females) and stays away. */
const ROUTED_SPOTS = [
  { x: -4.6, z: 4.4 },
  { x: 2.4, z: 5.0 },
  { x: 4.8, z: 4.4 },
] as const;

/** Cold-blooded: below this warmth the lizard's displays don't impress anyone, and its push is weak. */
export const WARM_ENOUGH = 0.5;
/** How much of its push (and lunge) the lizard has at warmth `w`: all of it from `WARM_ENOUGH`, down to `COLD_VIGOUR` at 0.15. */
const COLD_VIGOUR = 0.4;
export function vigour(w: number): number {
  return COLD_VIGOUR + (1 - COLD_VIGOUR) * clamp((w - 0.15) / (WARM_ENOUGH - 0.15), 0, 1);
}
/** Fed: from this fullness the lizard fights at full strength; hungrier, weaker. */
export const FED_ENOUGH = 0.5;
/** How much of its push (and lunge) the lizard has at fullness `f`: all of it from `FED_ENOUGH`, down to `HUNGRY_VIGOUR` at 0.1. */
const HUNGRY_VIGOUR = 0.55;
export function stamina(f: number): number {
  return HUNGRY_VIGOUR + (1 - HUNGRY_VIGOUR) * clamp((f - 0.1) / (FED_ENOUGH - 0.1), 0, 1);
}


/** Another marine iguana on the beach, driven like the player by an InputState. */
export class Npc {
  readonly body: PlayerController;
  readonly states = new MovementStateMachine();
  readonly visual: LizardVisual;
  readonly input: InputState = { move: { x: 0, y: 0 }, run: false, jump: false, look: { yaw: 0, pitch: 0 }, zoom: 0 };
  readonly feet = new THREE.Vector3();
  /** Time into the display under way, or -1. */
  displayT = -1;
  /** How far his displays have escalated (`DisplayLevel`). */
  level = 0;
  /** Beaten: slinking off, flat. */
  flat = false;
  /** Fighting: his stance, for the head and chest (gathering himself, head up and chest high, is the tell). */
  pose: FightPose | null = null;

  constructor(
    readonly model: LizardModel,
    world: RAPIER.World,
    x: number,
    z: number,
    yaw: number,
    /** Standing this high (m) over the ground: up on a rock. */
    up = 0,
    /** A rival male: his body and the lizard's pass through each other, meeting in code (`RIVAL_GROUP`). */
    rival = false,
  ) {
    this.body = new PlayerController(world, new THREE.Vector3(x, terrainHeight(x, z) + up + 0.005, z), ((rival ? RIVAL_GROUP : IGUANA_GROUP) << 16) | 0xffff);
    this.body.setFeet(this.body.feetAt(1, this.feet), yaw);
    this.body.wetClimbsHesitate = false;
    if (rival) this.body.moveGroups = (0xffff << 16) | (0xffff & ~PLAYER_GROUP);
    this.body.stillGroups = IGNORE_BODIES;
    this.body.climbGroups = IGNORE_BODIES & ~PLANT_STEM_GROUP & ~CACTUS_GROUP;
    this.visual = new LizardVisual(model, this.body, world);
  }

  get displaying() {
    return this.displayT >= 0;
  }

  display() {
    if (this.displayT < 0) this.displayT = 0;
  }

  /** Walk toward (x, z) at `pace` (0 to 1); returns how far off it is (m). */
  steer(x: number, z: number, pace = 0.6): number {
    this.body.feetAt(1, this.feet);
    const d = Math.hypot(x - this.feet.x, z - this.feet.z);
    const diff = wrapAngle(Math.atan2(x - this.feet.x, z - this.feet.z) - this.body.yaw);
    this.input.move.x = clamp(-diff * 2.5, -1, 1);
    this.input.move.y = Math.abs(diff) < 0.9 ? pace : Math.min(pace, 0.3);
    if (d < 0.03) this.input.move.x = this.input.move.y = 0;
    return d;
  }

  /** Stand still, turning toward `yaw` a little at a time. */
  face(yaw: number, dt: number, rate = 2) {
    this.input.move.x = this.input.move.y = 0;
    const diff = wrapAngle(yaw - this.body.yaw);
    if (Math.abs(diff) < 0.05 || !this.body.grounded) return;
    const turn = clamp(diff, -rate * dt, rate * dt);
    this.body.setFeet(this.body.feetAt(1, this.feet), wrapAngle(this.body.yaw + turn));
  }

  step(dt: number) {
    this.body.step(dt, this.input);
    this.states.update(movementFacts(this.body), dt);
    if (this.displayT >= 0 && (this.displayT += dt) >= DISPLAY_TIME) this.displayT = -1;
  }

  update(alpha: number, dt: number, low: boolean) {
    this.visual.lowDetail = low;
    // Fighting, his stance; beaten, head down; else his display.
    const pose = this.pose;
    const goal = pose ? POSE_NOD[pose] : this.flat ? SUBMIT_NOD : displayNod(this.displayT);
    const rear = pose ? POSE_REAR[pose] : displayRear(this.displayT, this.level);
    const rate = pose ? POSE_RATE[pose] : 30;
    this.model.nod += (goal - this.model.nod) * (1 - Math.exp(-rate * dt));
    this.model.rear += (rear - this.model.rear) * (1 - Math.exp(-rate * dt));
    this.visual.update(this.states.state, alpha, dt);
    this.model.updateBodySpheres();
  }
}

export type RivalState = 'hold' | 'warn' | 'chase' | 'retreat' | 'sulk' | 'return' | 'routed';
export type FemaleState = 'bask' | 'come' | 'watch' | 'chosen';

export interface Rival {
  npc: Npc;
  rock: number;
  /** How big he's drawn, against the lizard (the user's ask 2026-12-19: the bigger males disproportionately so); his physics body stays the lizard's size, and his drawn body is kept clear of the lizard's (scuffle.ts). */
  scale: number;
  temper: Temper;
  /** Fighting: what he's at and how long he's been at it (s), and the lunges or rushes so far. */
  phase: 'wait' | 'rush' | 'rest' | 'gather' | 'lunge' | 'off';
  phaseT: number;
  lunges: number;
  /** This gather is a quick follow-up straight after a lunge. */
  followUp: boolean;
  /** His lunge or rush has landed already, and since a chase's shove landed (s). */
  landed: boolean;
  landedT: number;
  /** Knocked back: how fast (m/s, level), easing off. */
  knockX: number;
  knockZ: number;
  /** How fast he's being moved by knocks and pushes (m/s, level), following them smoothly (`FOLLOW`). */
  moveX: number;
  moveZ: number;
  /** Tumbling: time left (s). */
  tumble: number;
  /** Up on his rock's top last step; and since the lizard last landed a lunge on him (s). */
  wasOn: boolean;
  sinceHit: number;
  state: RivalState;
  /** Displays answered this time round. */
  exchanges: number;
  /** Since his last display (s). */
  sinceDisplay: number;
  /** Since it started this state (s). */
  timer: number;
  /** Come back to take his rock from the lizard. */
  challenging: boolean;
  /** The lizard has already answered (or started to) his last display. */
  answered: boolean;
  /** Thrown by the bull's bite: the way (unit x, z), time left (s) and the bull's body, or null. */
  thrown?: { ax: number; az: number; t: number; by: RAPIER.Collider } | null;
  /** Chases an intruder off rather than backing down (the old male). */
  chaser: boolean;
}

/** What the lizard is doing, for the rivals, from the run. */
export interface Suitor {
  player: PlayerController;
  /** Free to be challenged: not down, not finished, not swimming. */
  free(): boolean;
  /** Any movement asked for this step (turning or walking): standing its ground is none. */
  moving(): boolean;
  /** Walking forward this step. */
  pushing(): boolean;
  /** Its warmth, 0 to 1: cold, its displays don't count and its push is weak. */
  warmth(): number;
  /** How full it is, 0 to 1: hungry, its push and lunge are weak too. */
  fullness(): number;
}

/**
 * The lek on the lava field behind the beach: three rival males, each holding a display rock, and
 * the females basking at its back. A lizard coming near a rock gets warned off, the male facing it
 * and bobbing his head, then adding push-ups as it holds its ground. Standing still and facing him,
 * the lizard bobs back on its own (only for show and a goal: no male backs down to it).
 * Up close it's bodies (scuffle.ts): touching, they push, the stronger holding and the weaker slid
 * back; a lunge (his, or the lizard's: F, rearUp) that lands knocks the other back, one that misses leaves the lunger off
 * balance. Nothing holds the lizard: it can walk off any time.
 * A rock is won by being up on its top, its male off it, for `HOLD_TIME`: he's beaten, and slinks
 * off flat to sulk at the field's edge, coming back later to challenge (kept off the top as long,
 * he gives up; up there as long while the lizard's off it, he takes it back).
 * The old male is a wall head on, and comes off his rock to chase the lizard off at a walk: back on
 * his rock before him, or him knocked off it from the side, it can win it. Led down onto the bull's
 * beach, the bull bowls him over (`rout`) and he flees for good. His rock is the one the females
 * come to: holding it brings the nearest over, and displaying to her wins her. Cold
 * (`WARM_ENOUGH`), the lizard's displays count for nothing and its push and lunge are weak.
 */
export class Rivals {
  readonly rivals: Rival[] = [];
  readonly females: { npc: Npc; state: FemaleState; home: (typeof FEMALE_SPOTS)[number] }[] = [];
  /** Which rock each is held by: a rival's index, 'player', or null. */
  readonly owner: (number | 'player' | null)[];
  /** Counts for the goals. */
  /** Displays the lizard has answered, warm (a goal). */
  displaysAnswered = 0;
  /** Each rock claimed at some point this run (its glow stays lit once it has been). */
  readonly won: boolean[] = DISPLAY_ROCKS.map(() => false);
  /** Males the lizard has beaten off their rocks; times it's knocked one off his rock's top; times it's tumbled. */
  shoveWins = 0;
  knockOffs = 0;
  tumbles = 0;
  claims = 0;
  defended = 0;
  /** The old male beaten off his rock (rather than routed by the bull). */
  oldBeaten = false;
  courtship = 0;
  chosen = false;
  /** The rock the lizard is up on, with its male off it, and for how long (s): winning it, or seeing off a challenger. */
  claiming: { rock: number; t: number } | null = null;
  /** The lizard knocked back (m/s, level, easing off), tumbling, off balance from a missed lunge (s left), and its lunge's reach left (s). */
  private knockX = 0;
  private knockZ = 0;
  /** How fast the lizard is being moved by knocks and pushes (m/s, level), following them smoothly. */
  private moveX = 0;
  private moveZ = 0;
  tumble = 0;
  private offBalance = 0;
  /** The lizard's own lunge (F): rearing up, throwing itself forward, or getting its feet back; and how long for (s). */
  lunge: 'gather' | 'lunge' | 'off' | null = null;
  private lungeT = 0;
  private lungeSpring = REAR_SPRING;
  private lungeFrom = { x: 0, z: 0 };
  /** How much it may still turn itself toward him (radians), and how long a press of F still counts (s). */
  private lungeAim = 0;
  private lungeWanted = 0;
  /** A challenger up on the lizard's rock while it's off it (s). */
  private retake = 0;
  /** Tests not about them stop them. */
  paused = false;
  /** Called as the lizard rears up to lunge. */
  onRear: (() => void) | null = null;
  /** Called as a lunge lands: the lizard's on a male ('butt', and how hard, m/s) or his on the lizard ('hit'), and a lunge that missed ('miss'). */
  onHit: ((what: 'butt' | 'hit' | 'miss', speed: number) => void) | null = null;
  /** Called as the lizard beats a male off his rock, answers a display, claims a rock, sees off a challenger, loses a rock, wins a female. */
  onEvent: ((what: 'won' | 'oldBeaten' | 'answered' | 'claimed' | 'defended' | 'lostRock' | 'female' | 'chosen' | 'cold' | 'chase' | 'routed', rock: number) => void) | null = null;
  /** The lizard's own display under way (s in, -1 for none), who it's answering, and how far it has escalated (mirroring his). */
  playerDisplayT = -1;
  playerLevel = 0;
  private answering: Rival | 'female' | null = null;
  private feet = new THREE.Vector3();
  private pf = new THREE.Vector3();
  private flatA = { x: 0, z: 0, yaw: 0, scale: 1 };
  private flatB = { x: 0, z: 0, yaw: 0, scale: 1 };
  private away = 0;
  private sinceCourt = Infinity;
  private female: (typeof this.females)[number] | null = null;

  constructor(
    rivalModels: LizardModel[],
    femaleModels: LizardModel[],
    scene: THREE.Scene,
    world: RAPIER.World,
    private suitor: Suitor,
  ) {
    RIVALS.forEach((r, i) => {
      const rock = DISPLAY_ROCKS[i];
      const model = rivalModels[i];
      scene.add(model.root);
      const npc = new Npc(model, world, rock.x, rock.z, rock.yaw, rock.top, true);
      model.root.scale.setScalar(r.scale);
      this.rivals.push({ npc, rock: i, scale: r.scale, temper: r.temper, state: 'hold', exchanges: 0, sinceDisplay: 0, timer: 0, challenging: false, answered: false, chaser: r.name === 'old', ...FRESH });
      // The old male is big and sure of himself: push-ups from his first display.
      if (r.name === 'old') npc.level = 1;
    });
    FEMALE_SPOTS.forEach((s, i) => {
      const model = femaleModels[i];
      scene.add(model.root);
      this.females.push({ npc: new Npc(model, world, s.x, s.z, s.yaw), state: 'bask', home: s });
    });
    this.owner = DISPLAY_ROCKS.map((_, i) => i);
  }

  /** The rock the lizard holds, or -1. */
  get held(): number {
    return this.owner.indexOf('player');
  }

  /** A rival is warning the lizard or chasing it. */
  get danger(): 'none' | 'watched' | 'chased' {
    return this.rivals.some((r) => r.state === 'warn' || r.state === 'chase') ? 'watched' : 'none';
  }

  /** The nearest rival male in reach of a lunge (F), whatever he's up to; one that's fighting it first. */
  lungeTarget(): Rival | null {
    const p = this.suitor.player.position;
    let best: Rival | null = null;
    let least = Infinity;
    for (const r of this.rivals) {
      const at = r.npc.body.position;
      const d = Math.hypot(at.x - p.x, at.z - p.z);
      if (d > REAR_NEAR) continue;
      const rank = d + (this.fights(r) ? 0 : 1);
      if (rank < least) [best, least] = [r, rank];
    }
    return best;
  }

  /** He's up for a fight: on his rock, warning, chasing or coming back, not beaten or routed. */
  fights(r: Rival): boolean {
    return r.state !== 'routed' && r.state !== 'retreat' && r.state !== 'sulk';
  }

  /** A male it might fight is in reach: F lunges, even with algae in reach too. */
  get lungeFirst(): boolean {
    const r = this.suitor.free() ? this.lungeTarget() : null;
    return !!r && this.fights(r);
  }

  /** F: the lizard rears up to lunge, now or as soon as it can. */
  rearUp() {
    this.lungeWanted = REAR_BUFFER;
  }


  /** Just throwing itself forward: a short spring, which carries it over a rock's steep foot. */
  get springing(): boolean {
    return this.lunge === 'lunge' && this.lungeT < this.lungeSpring;
  }

  /** The lizard's head and chest in its lunge, posed as the males' are: goals (radians) and how fast to go to them (1/s); null when it isn't lunging. */
  lungePose(): { nod: number; rear: number; rate: number } | null {
    if (!this.lunge) return null;
    // It rears quicker than they do.
    return { nod: POSE_NOD[this.lunge], rear: POSE_REAR[this.lunge], rate: POSE_RATE[this.lunge] * (this.lunge === 'gather' ? 2.5 : 1) };
  }

  /** The rival males where the bull might see them: out in the open unless already routed. */
  intruders() {
    return this.rivals.map((r) => ({ x: r.npc.feet.x, z: r.npc.feet.z, open: r.state !== 'routed' && !r.npc.body.swimming, collider: r.npc.body.collider }));
  }

  /** The old male is out chasing the lizard. */
  get chasing() {
    return this.rivals.some((r) => r.chaser && r.state === 'chase');
  }

  /**
   * The bull has caught rival `i` and bites at him: he's thrown along (fx, fz), flat, then flees the
   * beach and the lek, for good this run, his rock left vacant.
   */
  rout(i: number, fx = 0, fz = 0, by: RAPIER.Collider | null = null) {
    const r = this.rivals[i];
    if (!this.flee(r)) return;
    if (by) {
      r.thrown = { ax: fx, az: fz, t: THROWN_TIME, by };
      r.npc.flat = true;
    }
    this.onEvent?.('routed', r.rock);
  }

  /** Off the lek for good this run (routed by the bull, or the old male beaten head to head); false if already gone. */
  private flee(r: Rival): boolean {
    const i = this.rivals.indexOf(r);
    if (r.state === 'routed') return false;
    r.state = 'routed';
    r.timer = 0;
    r.challenging = false;
    r.npc.displayT = -1;
    if (this.owner[r.rock] === i) this.owner[r.rock] = null;
    return true;
  }

  /** Facing (x, z) within `FACE` from feet `pf` (the lizard's, unless `yaw` is someone else's). */
  private facing(pf: THREE.Vector3, x: number, z: number, within = FACE, yaw = this.suitor.player.yaw) {
    return Math.abs(wrapAngle(Math.atan2(x - pf.x, z - pf.z) - yaw)) < within;
  }

  /**
   * The lizard's answer: standing still and facing a male who has just displayed (or the female who
   * is watching it), it bobs back. Held still through it, it counts; moving off just cuts it short.
   * Cold, it bobs, but nobody's impressed.
   */
  private stepAnswer(dt: number, pf: THREE.Vector3) {
    const p = this.suitor;
    if (this.playerDisplayT >= 0) {
      const to = this.answering;
      // Moving off cuts it short: nothing counted, and nothing lost (bobbing back is only for show).
      if (!p.free() || p.moving()) {
        this.playerDisplayT = -1;
        this.answering = null;
        return;
      }
      if ((this.playerDisplayT += dt) < DISPLAY_TIME) return;
      this.playerDisplayT = -1;
      this.answering = null;
      if (to) this.answered(to);
      return;
    }
    if (!p.free() || p.moving() || !p.player.grounded) return;
    for (const r of this.rivals) {
      if (r.state !== 'warn' || r.answered || r.sinceDisplay < ANSWER_AFTER || r.sinceDisplay > ANSWER) continue;
      if (Math.hypot(r.npc.feet.x - pf.x, r.npc.feet.z - pf.z) > WARN + 0.2 || !this.facing(pf, r.npc.feet.x, r.npc.feet.z)) continue;
      r.answered = true;
      this.startAnswer(r, r.npc.level);
      return;
    }
    const f = this.female;
    if (f && f.state === 'watch' && this.sinceCourt > COURT_GAP && Math.hypot(f.npc.feet.x - pf.x, f.npc.feet.z - pf.z) < COURT + 0.25 && this.facing(pf, f.npc.feet.x, f.npc.feet.z, FACE + 0.3)) {
      this.startAnswer('female', 1);
    }
  }

  private startAnswer(to: Rival | 'female', level: number) {
    this.playerDisplayT = 0;
    this.playerLevel = level;
    this.answering = to;
  }

  /** A display seen through to the end, to rival `to` or the female. */
  private answered(to: Rival | 'female') {
    // Too cold to put on a show: nobody's impressed.
    if (this.suitor.warmth() < WARM_ENOUGH) {
      this.onEvent?.('cold', this.held);
      return;
    }
    if (to === 'female') {
      const f = this.female;
      if (!f || f.state !== 'watch') return;
      this.sinceCourt = 0;
      if (++this.courtship >= COURTSHIP) {
        this.chosen = true;
        f.state = 'chosen';
        this.onEvent?.('chosen', this.held);
      }
      return;
    }
    if (to.state !== 'warn') return;
    // Answering escalates it; it never makes him back down (the user's ask 2026-12-20: every male takes some doing).
    to.exchanges++;
    this.displaysAnswered++;
    this.onEvent?.('answered', to.rock);
    to.npc.level = Math.max(to.npc.level, Math.min(2, to.exchanges));
  }

  /** Tests: send rival `i` off to sulk now (its rock left vacant), or bring it back now to challenge. */
  send(i: number, state: 'retreat' | 'return') {
    const r = this.rivals[i];
    if (state === 'retreat') this.beaten(r);
    else {
      const s = SULK_SPOTS[i];
      r.npc.body.setFeet(this.feet.set(s.x, terrainHeight(s.x, s.z), s.z));
      if (this.owner[r.rock] === i) this.owner[r.rock] = null;
      r.state = 'return';
      r.timer = 0;
      r.exchanges = 0;
      r.npc.flat = false;
      r.npc.level = r.chaser ? 1 : 0;
    }
  }

  /** All back as they were (a new run); the lizard's displays and claims forgotten. */
  reset() {
    this.won.fill(false);
    for (const r of this.rivals) {
      const rock = DISPLAY_ROCKS[r.rock];
      r.npc.pose = null;
      r.npc.input.run = false;
      r.npc.body.setFeet(this.feet.set(rock.x, terrainHeight(rock.x, rock.z) + rock.top + 0.005, rock.z), rock.yaw);
      r.npc.feet.copy(this.feet);
      r.npc.flat = false;
      r.npc.level = r.chaser ? 1 : 0;
      r.thrown = null;
      Object.assign(r, { state: 'hold', exchanges: 0, sinceDisplay: 0, timer: 0, challenging: false, answered: false, ...FRESH });
    }
    for (const f of this.females) {
      f.state = 'bask';
      f.npc.body.setFeet(this.feet.set(f.home.x, terrainHeight(f.home.x, f.home.z), f.home.z), f.home.yaw);
      f.npc.feet.copy(this.feet);
    }
    this.owner.forEach((_, i) => (this.owner[i] = i));
    this.claiming = null;
    this.female = null;
    this.courtship = 0;
    this.chosen = false;
    this.playerDisplayT = -1;
    this.answering = null;
    this.oldBeaten = false;
    this.callOff();
  }

  /** The lizard went down: whatever knock or stumble it was in is over. */
  callOff() {
    this.knockX = this.knockZ = this.moveX = this.moveZ = 0;
    this.tumble = this.offBalance = 0;
    this.lunge = null;
    this.lungeWanted = 0;
    this.retake = 0;
  }

  private beaten(r: Rival) {
    if (r.challenging && this.held === r.rock) {
      this.defended++;
      this.onEvent?.('defended', r.rock);
    }
    r.state = 'retreat';
    r.timer = 0;
    r.challenging = false;
    r.npc.displayT = -1;
    r.npc.pose = null;
    r.npc.flat = true;
    if (this.owner[r.rock] === this.rivals.indexOf(r)) this.owner[r.rock] = null;
  }

  step(dt: number) {
    const p = this.suitor;
    const pf = p.player.feetAt(1, this.feet);
    this.sinceCourt += dt;
    this.stepAnswer(dt, pf);
    if (!this.paused) for (const [i, r] of this.rivals.entries()) this.stepRival(r, i, dt, pf);
    this.stepClaim(dt, pf);
    if (!this.paused) this.stepFemales(dt, pf);
    for (const r of this.rivals) r.npc.step(dt);
    for (const f of this.females) f.npc.step(dt);
    this.stepBodies(dt);
  }

  private stepRival(r: Rival, i: number, dt: number, pf: THREE.Vector3) {
    const npc = r.npc;
    const rock = DISPLAY_ROCKS[r.rock];
    npc.body.feetAt(1, npc.feet);
    r.timer += dt;
    r.sinceDisplay += dt;
    const free = this.suitor.free();
    const toLizard = Math.hypot(pf.x - npc.feet.x, pf.z - npc.feet.z);
    const lizardToRock = Math.hypot(pf.x - rock.x, pf.z - rock.z);
    const atLizard = Math.atan2(pf.x - npc.feet.x, pf.z - npc.feet.z);
    // His full pace, but for the old male's long stride chasing or racing back (below).
    npc.body.speedScale = 1;
    // The lizard up on his rock, whatever he was doing (holding it, coming back, chasing): he fights
    // it for it (`fight` goes straight at it), never just walking round it for the middle.
    if (free && (r.state === 'hold' || r.state === 'return' || r.state === 'chase') && this.onRock(r.rock, pf) && r.tumble <= 0) {
      if (r.state === 'return' && this.owner[r.rock] === 'player') r.challenging = true;
      npc.input.run = false;
      this.warn(r);
    }
    switch (r.state) {
      case 'hold':
        if (npc.steer(rock.x, rock.z, 0.4) < 0.05) npc.face(rock.yaw + 0.4 * Math.sin(r.timer * 0.2), dt);
        if (free && lizardToRock < WARN) this.warn(r);
        break;
      case 'warn': {
        // Up close, or with the lizard up on his rock, he fights; else he faces it and displays
        // (facing it throughout: turned side-on, as real males escalate, it read as a bob aimed elsewhere).
        // (The old male fights only a lizard right on him or up on his rock: one hanging about below it, he chases off.)
        const fighting = free && (toLizard < (r.chaser ? CHASER_ENGAGE : ENGAGE * (0.6 + 0.4 * r.scale)) || this.onRock(r.rock, pf));
        if (fighting) this.fight(r, dt, pf, atLizard);
        else {
          npc.pose = null;
          r.phase = 'wait';
          npc.face(atLizard, dt, r.temper.turn);
        }
        if (!fighting && r.sinceDisplay >= DISPLAY_GAP && r.timer > 0.3) {
          npc.display();
          r.sinceDisplay = 0;
          r.answered = false;
        }
        // The old male won't back down or stand for it: after a display he comes off his rock and chases the lizard off.
        if (r.chaser && free && !fighting && r.sinceDisplay >= DISPLAY_TIME && r.sinceDisplay < DISPLAY_GAP) {
          r.state = 'chase';
          r.timer = 0;
          this.onEvent?.('chase', r.rock);
          break;
        }
        if (!free || lizardToRock > LEAVE) {
          r.state = r.challenging ? 'return' : 'hold';
          r.timer = 0;
          npc.pose = null;
        }
        break;
      }
      case 'chase':
        // After it, at a walk, as long as it stays near; well ahead of him, or off in the water, he goes back.
        if (r.tumble > 0) {
          npc.input.move.x = npc.input.move.y = 0;
          npc.pose = 'off';
        } else {
          // At a lumbering run: a running lizard draws away from him.
          npc.steer(pf.x, pf.z, CHASE_PACE);
          npc.input.run = toLizard > ENGAGE * 0.5;
          npc.body.speedScale = CHASE_STRIDE;
          npc.pose = toLizard < ENGAGE ? 'lunge' : null;
        }
        // Lost it, or it's doubling back to his rock ahead of him: back he goes (racing, see 'return').
        const doubling = lizardToRock < Math.hypot(npc.feet.x - rock.x, npc.feet.z - rock.z) - 0.05;
        if (!free || toLizard > CHASE_LOSE || r.timer > CHASE_TIME || doubling) {
          npc.input.run = false;
          r.state = 'return';
          r.timer = 0;
          npc.pose = null;
        }
        break;
      case 'routed': {
        // Bowled over by the bull first: skidding along flat, then up and away.
        const th = r.thrown;
        if (th) {
          npc.input.move.x = npc.input.move.y = 0;
          npc.input.run = false;
          npc.body.shove(th.ax * THROWN_SPEED * dt, th.az * THROWN_SPEED * dt, th.by);
          if ((th.t -= dt) <= 0) {
            r.thrown = null;
            npc.flat = false;
          }
          break;
        }
        const s = ROUTED_SPOTS[i];
        npc.input.run = npc.steer(s.x, s.z, 1) > 0.5;
        if (Math.hypot(s.x - npc.feet.x, s.z - npc.feet.z) < 0.1) npc.face(Math.atan2(rock.x - npc.feet.x, rock.z - npc.feet.z), dt);
        break;
      }
      case 'retreat': {
        const s = SULK_SPOTS[i];
        if (npc.steer(s.x, s.z, 0.7) < 0.08) {
          r.state = 'sulk';
          r.timer = 0;
        }
        break;
      }
      case 'sulk':
        npc.face(Math.atan2(rock.x - npc.feet.x, rock.z - npc.feet.z), dt);
        if (r.timer > SULK) {
          r.state = 'return';
          r.timer = 0;
          r.exchanges = 0;
          r.npc.flat = false;
          r.npc.level = r.chaser ? 1 : 0;
        }
        break;
      case 'return': {
        // The lizard nearer his rock than he is: he hurries back.
        const behind = lizardToRock < Math.hypot(npc.feet.x - rock.x, npc.feet.z - rock.z);
        const d = npc.steer(rock.x, rock.z, behind ? 1 : 0.5);
        // The old male races back for it on his long legs.
        npc.input.run = r.chaser && behind && d > 0.1;
        if (npc.input.run) npc.body.speedScale = RACE_STRIDE;
        if (this.owner[r.rock] === 'player') {
          if (free && Math.hypot(npc.feet.x - rock.x, npc.feet.z - rock.z) < WARN * 0.8) {
            r.challenging = true;
            this.warn(r);
          }
        } else if (d < 0.06) {
          // Back on his rock, unclaimed: his again.
          if (this.owner[r.rock] === null) this.owner[r.rock] = i;
          if (this.claiming?.rock === r.rock) this.claiming = null;
          npc.input.run = false;
          r.state = 'hold';
          r.timer = 0;
        }
        break;
      }
    }
  }

  private warn(r: Rival) {
    r.npc.input.run = false;
    r.state = 'warn';
    r.timer = 0;
    r.sinceDisplay = DISPLAY_GAP;
    r.answered = false;
  }

  /**
   * Rival `r` fighting the lizard (it's up close, or up on his rock), his own way (`Temper.tactic`).
   * Each step sets his walk and stance; the pushing itself is `stepBodies`.
   */
  private fight(r: Rival, dt: number, pf: THREE.Vector3, atLizard: number) {
    const npc = r.npc;
    const rock = DISPLAY_ROCKS[r.rock];
    const t = r.temper;
    npc.input.run = false;
    // Tumbling: he stands, reeling.
    if (r.tumble > 0) {
      npc.input.move.x = npc.input.move.y = 0;
      npc.pose = 'off';
      return;
    }
    const toRock = Math.hypot(npc.feet.x - rock.x, npc.feet.z - rock.z);
    const gap = this.gapTo(r);
    // Back up onto his rock's top when he's off it (shouldering past the lizard if it's in the way).
    // With the lizard up on his top, he goes straight at it (not round it for the middle), and the
    // old male hurries.
    const takenUp = this.onRock(r.rock, pf);
    const holdRock = () => {
      if (takenUp && toRock > rock.r * 0.5) {
        // The old male races back; the seasoned one scrambles straight back up at it too.
        const keen = r.chaser || t.tactic === 'lunge';
        // Right beside it but facing away, he turns on the spot first: walking while he turned, he'd
        // only circle it.
        const at = Math.atan2(pf.x - npc.feet.x, pf.z - npc.feet.z);
        if (keen && gap < 0.12 && Math.abs(wrapAngle(at - npc.body.yaw)) > 0.9) {
          npc.face(at, dt, t.turn * 1.5);
          return;
        }
        npc.steer(pf.x, pf.z, keen ? 1 : 0.6);
        if (keen && gap > 0.03) {
          npc.input.run = true;
          if (r.chaser) npc.body.speedScale = RACE_STRIDE;
        }
      } else if (toRock > rock.r * 0.5) npc.steer(rock.x, rock.z, t.tactic === 'lunge' ? 0.6 : 0.4);
      else npc.face(atLizard, dt, t.turn);
    };
    r.phaseT += dt;
    const next = (phase: Rival['phase']) => {
      r.phase = phase;
      r.phaseT = 0;
      r.landed = false;
    };
    if (t.tactic === 'rush') {
      // At it in a rush, shoving; then back to his rock to catch his breath.
      if (r.phase === 'rush') {
        npc.steer(pf.x, pf.z, 1);
        npc.input.run = r.phaseT < RUSH_TIME * 0.6;
        npc.pose = 'lunge';
        if (r.phaseT > RUSH_TIME) next('rest');
      } else {
        npc.pose = 'brace';
        if (r.phase !== 'rest') next('rest');
        holdRock();
        if (r.phaseT > REST_TIME) {
          r.lunges++;
          next('rush');
        }
      }
      return;
    }
    if (t.tactic === 'lunge') {
      // Braced on his rock; then he rears up (the tell), lunges straight ahead, and is off balance after.
      if (r.phase === 'gather') {
        npc.face(atLizard, dt, t.turn * 0.5);
        npc.pose = 'gather';
        // A follow-up straight after a lunge comes quicker (a shorter tell).
        if (r.phaseT > (r.followUp ? GATHER_TIME * 0.6 : GATHER_TIME)) next('lunge');
      } else if (r.phase === 'lunge') {
        // Straight ahead, but he plants his feet at his top's rim rather than throw himself off it.
        const top = DISPLAY_TOPS[r.rock];
        const atRim = top ? !within(top, npc.feet.x + Math.sin(npc.body.yaw) * 0.02, npc.feet.z + Math.cos(npc.body.yaw) * 0.02, 0) : toRock > rock.r * 0.5;
        npc.input.move.x = 0;
        npc.input.move.y = r.wasOn && atRim ? 0 : 1;
        npc.input.run = true;
        npc.pose = 'lunge';
        if (r.phaseT > LUNGE_TIME) next('off');
      } else if (r.phase === 'off') {
        npc.input.move.x = npc.input.move.y = 0;
        npc.pose = 'off';
        if (r.phaseT > OFF_TIME) {
          // Still right there, and his first go: he comes again at once.
          const again = !r.followUp && gap < LUNGE_FROM && this.facing(npc.feet, pf.x, pf.z, 0.7, npc.body.yaw);
          next(again ? 'gather' : 'wait');
          r.followUp = again;
          if (again) r.lunges++;
        }
      } else {
        if (r.phase !== 'wait') next('wait');
        r.followUp = false;
        npc.pose = 'brace';
        holdRock();
        // A lizard up on his top gets no breather: he comes at it again almost at once, from a little farther.
        const wait = takenUp && !r.wasOn ? 0.3 : WAITS[r.lunges % WAITS.length];
        const from = takenUp && !r.wasOn ? LUNGE_FROM * 1.4 : LUNGE_FROM;
        if (r.phaseT > wait && gap < from && this.facing(npc.feet, pf.x, pf.z, 0.5, npc.body.yaw)) {
          r.lunges++;
          next('gather');
        }
      }
      return;
    }
    // A wall: braced, turning slowly to face it, shouldering back on; with it up on his top beside
    // him, he leans into it, step by step, to shoulder it off.
    npc.pose = 'brace';
    holdRock();
    if (toRock <= rock.r * 0.5 && takenUp && this.facing(npc.feet, pf.x, pf.z, 0.6, npc.body.yaw)) npc.steer(pf.x, pf.z, 0.3);
  }

  /** How hard rival `r` pushes on, and braces, right now (before facing, slope and weight). */
  private effort(r: Rival): { push: number; brace: number } {
    const t = r.temper;
    if (r.tumble > 0) return { push: 0, brace: 0 };
    if (r.phase === 'off' && r.state === 'warn') return { push: 0, brace: 0.05 };
    if (r.state === 'chase') return { push: 1, brace: t.brace };
    if (r.state !== 'warn') return { push: 0, brace: t.brace * 0.5 };
    if (r.phase === 'rush') return { push: t.push * 1.2, brace: 0 };
    if (r.phase === 'lunge') return { push: t.push * 1.8, brace: 0 };
    // A wall shoulders on; any of them off his rock's top shoulders his way back up; the seasoned
    // male shoulders a lizard up on his rock too.
    if (t.tactic === 'wall' || !r.wasOn) return { push: t.push, brace: t.brace };
    if (t.tactic === 'lunge' && this.onRock(r.rock, this.suitor.player.position)) return { push: t.push, brace: t.brace };
    return { push: 0, brace: t.brace };
  }

  /** How far (m, skin to skin) rival `r`'s drawn body is from the lizard's. */
  private gapTo(r: Rival): number {
    const p = this.suitor.player;
    return meet(this.flatOf(p.position.x, p.position.z, p.yaw, 1, this.flatA), this.flatOf(r.npc.body.position.x, r.npc.body.position.z, r.npc.body.yaw, r.scale, this.flatB)).gap;
  }

  private flatOf(x: number, z: number, yaw: number, scale: number, out: { x: number; z: number; yaw: number; scale: number }) {
    return Object.assign(out, { x, z, yaw, scale });
  }

  /**
   * The bodies after everyone has moved: each male touching the lizard pushes against it (the
   * weaker slid back), its drawn body kept clear of his; lunges land or miss; knocks carry on and
   * ease off.
   */
  private stepBodies(dt: number) {
    const p = this.suitor;
    const pl = p.player;
    const free = p.free();
    const ease = Math.exp(-KNOCK_EASE * dt);
    // What moves the lizard this step (m/s): its knock, then pushes from whoever's against it.
    let liftX = this.knockX;
    let liftZ = this.knockZ;
    let by: RAPIER.Collider | null = null;
    this.knockX *= ease;
    this.knockZ *= ease;
    this.tumble = Math.max(0, this.tumble - dt);
    this.offBalance = Math.max(0, this.offBalance - dt);
    this.lungeWanted = Math.max(0, this.lungeWanted - dt);
    if (this.lungeWanted > 0 && free && !this.lunge && this.tumble <= 0 && this.offBalance <= 0) {
      this.lunge = 'gather';
      this.lungeT = this.lungeWanted = 0;
      this.lungeAim = REAR_AIM;
      this.onRear?.();
    }
    if (this.lunge) {
      this.lungeT += dt;
      if (!free) this.lunge = null;
      else if (this.lunge === 'gather' && this.lungeT > REAR_TIME) this.setLunge('lunge');
      else if (this.lunge === 'off' && this.lungeT > REAR_REST) this.lunge = null;
    }
    this.aimLunge(dt);
    const lunging = this.lunge === 'lunge';
    const rearing = this.lunge === 'gather';
    let lungeLanded = false;
    let nearest = Infinity;
    // Cold or hungry, it pushes and lunges weaker.
    const warmth = vigour(p.warmth()) * stamina(p.fullness());
    const pf = pl.feetAt(1, this.pf);
    for (const r of this.rivals) {
      const npc = r.npc;
      r.tumble = Math.max(0, r.tumble - dt);
      r.sinceHit += dt;
      // His knock carries him on, easing off; pushes add to it below.
      let himX = r.knockX;
      let himZ = r.knockZ;
      r.knockX *= ease;
      r.knockZ *= ease;
      r.landedT += dt;
      const carry = () => {
        // He follows what moves him smoothly (a shove builds, it doesn't teleport him).
        const f = 1 - Math.exp(-dt / FOLLOW);
        r.moveX += (himX - r.moveX) * f;
        r.moveZ += (himZ - r.moveZ) * f;
        if (Math.hypot(r.moveX, r.moveZ) > 1e-4) npc.body.shove(r.moveX * dt, r.moveZ * dt, pl.collider);
      };
      // Knocked off his rock's top by the lizard's lunge: a goal.
      const on = this.onRock(r.rock, npc.body.feetAt(1, npc.feet));
      if (r.wasOn && !on && r.sinceHit < 1.5 && r.state === 'warn') this.knockOffs++;
      r.wasOn = on;
      // A beaten male slinking off is let be, unless the lizard lunges at him.
      if (!free || r.state === 'routed' || r.thrown || (!this.fights(r) && !lunging)) {
        carry();
        continue;
      }
      const m = meet(this.flatOf(pl.position.x, pl.position.z, pl.yaw, 1, this.flatA), this.flatOf(npc.body.position.x, npc.body.position.z, npc.body.yaw, r.scale, this.flatB));
      nearest = Math.min(nearest, m.gap);
      const dy = pf.y - npc.feet.y;
      const his = this.effort(r);
      const lizard: Side = {
        push: (lunging || (p.pushing() && !rearing)) && this.tumble <= 0 && this.offBalance <= 0 ? 1 : 0,
        brace: this.tumble > 0 || this.offBalance > 0 || rearing ? 0 : LIZARD_BRACE,
        mass: 1,
        k: uphill(dy) * warmth,
        faces: m.aFaces,
      };
      const him: Side = { push: his.push, brace: his.brace, mass: r.temper.mass, k: uphill(-dy), faces: m.bFaces };
      // The lizard's lunge landing on him.
      if (lunging && !lungeLanded && m.gap < LUNGE_REACH && m.aFaces > 0.5) {
        // Reared up for his lunge (the tell), he's caught off balance too: that's the moment to hit him.
        const hit = butt({ ...lizard, k: Math.max(uphill(dy), REAR_SLOPE) * warmth * REAR_POWER }, { ...him, offBalance: r.tumble > 0 || ((r.phase === 'off' || r.phase === 'gather') && r.state === 'warn') });
        const knock = Math.min(hit.knock, REAR_KNOCK_MAX / Math.sqrt(r.temper.mass));
        r.knockX -= m.nx * knock;
        r.knockZ -= m.nz * knock;
        this.knockX += m.nx * hit.bounce;
        this.knockZ += m.nz * hit.bounce;
        if (knock > TUMBLE) r.tumble = r.temper.down;
        if (hit.bounce > TUMBLE) this.knocked();
        r.sinceHit = 0;
        lungeLanded = true;
        this.setLunge('off');
        this.onHit?.('butt', knock);
      }
      // His lunge or rush landing on it (once each).
      if ((r.phase === 'lunge' || r.phase === 'rush' || r.state === 'chase') && !r.landed && m.gap < LUNGE_REACH && m.bFaces > 0.5 && r.state !== 'hold' && r.state !== 'return') {
        const hit = butt({ ...him, push: 1 }, { ...lizard, offBalance: this.offBalance > 0 || this.tumble > 0 || rearing });
        // A chase's or a rush's shove is clumsier than a lunge's; a chase's shoulders it along
        // without bowling it over.
        const k = r.state === 'chase' ? 0.6 : r.phase === 'rush' ? 0.5 : 1;
        const knock = r.state === 'chase' ? Math.min(hit.knock * k, TUMBLE * 0.8) : hit.knock * k;
        this.knockX += m.nx * knock;
        this.knockZ += m.nz * knock;
        if (knock > TUMBLE) this.knocked();
        r.landed = true;
        r.landedT = 0;
        if (r.state === 'chase') r.phase = 'rest';
        this.onHit?.('hit', hit.knock * k);
      }
      // A chase shoves again only once they've come apart and a moment has passed.
      if (r.state === 'chase' && m.gap > 0.05 && r.landedT > CHASE_REKNOCK) r.landed = false;
      if (m.gap > TOUCH) {
        carry();
        continue;
      }
      by = npc.body.collider;
      // Pushing: the weaker slid back along the line between them.
      const v = shove(lizard, him);
      if (v > 0) {
        liftX += m.nx * v;
        liftZ += m.nz * v;
      } else if (v < 0) {
        himX += m.nx * v;
        himZ += m.nz * v;
      }
      // Overlapping drawn bodies (his drawn bigger than his physics body) eased apart, the lighter moving more.
      if (m.gap < 0) {
        const out = Math.min(-m.gap / dt, 0.4);
        const mine = r.temper.mass / (1 + r.temper.mass);
        liftX += m.nx * out * mine;
        liftZ += m.nz * out * mine;
        himX -= m.nx * out * (1 - mine);
        himZ -= m.nz * out * (1 - mine);
      }
      carry();
    }
    // The lizard follows what moves it smoothly too.
    const f = 1 - Math.exp(-dt / FOLLOW);
    this.moveX += ((free ? liftX : 0) - this.moveX) * f;
    this.moveZ += ((free ? liftZ : 0) - this.moveZ) * f;
    by ??= this.rivals.find((r) => r.state !== 'routed')?.npc.body.collider ?? null;
    if (free && by && Math.hypot(this.moveX, this.moveZ) > 1e-4) pl.shove(this.moveX * dt, this.moveZ * dt, by);
    // A lunge that ran out, hitting nothing: off balance, if a male's close by.
    if (this.lunge === 'lunge' && (this.lungeT > REAR_LUNGE_TIME || Math.hypot(pl.position.x - this.lungeFrom.x, pl.position.z - this.lungeFrom.z) > REAR_LUNGE_FAR)) {
      this.setLunge('off');
      if (nearest < MISS_NEAR) {
        this.offBalance = MISS_TIME;
        this.onHit?.('miss', 0);
      }
    }
  }

  /** The lizard bowled over by a lunge: tumbling, no push or brace for a moment. */
  private knocked() {
    if (this.tumble <= 0) this.tumbles++;
    this.tumble = TUMBLE_TIME;
    this.lunge = null;
  }

  private setLunge(phase: 'lunge' | 'off') {
    this.lunge = phase;
    this.lungeT = 0;
    const at = this.suitor.player.position;
    this.lungeFrom.x = at.x;
    this.lungeFrom.z = at.z;
    const him = phase === 'lunge' && this.lungeTarget();
    if (him) {
      const there = him.npc.body.position;
      const above = clamp((there.y - at.y) / REAR_HIGH, 0, 1);
      // Right up against him on the level it doesn't spring: it would go clean over him.
      const close = above < 0.3 && Math.hypot(there.x - at.x, there.z - at.z) < REAR_CLOSE;
      this.lungeSpring = close ? 0 : REAR_SPRING + (REAR_SPRING_HIGH - REAR_SPRING) * above;
    }
    // Into him, or at the end of it, it pulls up rather than carrying on off the rock.
    const v = this.suitor.player.velocity;
    if (phase === 'off') v.set(v.x * REAR_STOP, v.y, v.z * REAR_STOP);
  }

  /** Rearing or going, the lizard turns itself a little toward the male it's after; going, it keeps its speed up. */
  private aimLunge(dt: number) {
    if (this.lunge !== 'gather' && this.lunge !== 'lunge') return;
    const pl = this.suitor.player;
    const him = this.lungeTarget()?.npc.body.position;
    if (him) {
      const most = Math.min(REAR_AIM_RATE * dt, this.lungeAim);
      const turn = clamp(wrapAngle(Math.atan2(him.x - pl.position.x, him.z - pl.position.z) - pl.yaw), -most, most);
      pl.yaw = wrapAngle(pl.yaw + turn);
      this.lungeAim -= Math.abs(turn);
    }
    // A rock's steep foot stops it dead until it's over the rim: then on it goes.
    if (this.lunge === 'lunge') pl.velocity.set(Math.sin(pl.yaw) * REAR_SPEED, pl.velocity.y, Math.cos(pl.yaw) * REAR_SPEED);
  }


  /**
   * Winning a rock by being up on its top with its male off it, for `HOLD_TIME`; once held, seeing
   * off a challenger the same way (or losing it to him); away from it with nobody about, losing it.
   */
  private stepClaim(dt: number, pf: THREE.Vector3) {
    const free = this.suitor.free();
    const on = DISPLAY_ROCKS.findIndex((_, i) => this.onRock(i, pf));
    const held = this.held;
    if (held >= 0) {
      const ch = this.rivals.find((r) => r.rock === held && r.challenging);
      const hisOn = !!ch && this.onRock(held, ch.npc.feet);
      if (ch && on === held && !hisOn && !this.pressing(ch) && free) {
        if (this.claiming?.rock !== held) this.claiming = { rock: held, t: 0 };
        if ((this.claiming.t += dt) >= this.holdTime(held)) {
          this.claiming = null;
          this.beaten(ch);
        }
      } else this.claiming = null;
      // Him up there and the lizard not: he's taking it back.
      this.retake = ch && hisOn && on !== held ? this.retake + dt : 0;
      if (ch && this.retake >= this.holdTime(held)) {
        this.retake = 0;
        this.owner[held] = this.rivals.indexOf(ch);
        ch.challenging = false;
        ch.state = 'hold';
        ch.timer = 0;
        this.onEvent?.('lostRock', held);
        return;
      }
      this.away = on === held || ch ? 0 : this.away + dt;
      if (this.away > AWAY_TIME) {
        this.owner[held] = null;
        this.onEvent?.('lostRock', held);
      }
      return;
    }
    if (on < 0 || !free) {
      this.claiming = null;
      return;
    }
    const o = this.owner[on];
    const r = typeof o === 'number' ? this.rivals[o] : null;
    // Its male up there too, or up against the lizard on his rock's flank, fighting for it: no
    // count, and what there was runs down fast.
    const contested = !!r && (this.onRock(on, r.npc.feet) || this.pressing(r));
    if (this.claiming?.rock !== on) this.claiming = { rock: on, t: 0 };
    this.claiming.t = contested ? Math.max(0, this.claiming.t - 2 * dt) : this.claiming.t + dt;
    if (this.claiming.t < this.holdTime(on)) return;
    this.claiming = null;
    if (r) {
      this.shoveWins++;
      // Beaten off his own rock, the old male quits the lek for good; the others sulk and come back.
      if (r.chaser) {
        this.oldBeaten = true;
        this.flee(r);
        r.npc.flat = true;
        r.npc.pose = null;
        this.onEvent?.('oldBeaten', r.rock);
      } else {
        this.beaten(r);
        this.onEvent?.('won', r.rock);
      }
    }
    this.owner[on] = 'player';
    this.claims++;
    this.won[on] = true;
    this.away = 0;
    this.onEvent?.('claimed', on);
  }

  /** How long (s) up on display rock i's top, its male off it, wins it: longer for the bigger males. */
  holdTime(i: number) {
    return this.rivals.find((r) => r.rock === i)?.temper.hold ?? HOLD_TIME;
  }

  /** Whether rival r is up against the lizard (touching it) on his rock's flank (not the young male: his rushes are all contact). */
  private pressing(r: Rival) {
    if (r.tumble > 0 || r.state === 'routed' || r.state === 'retreat' || r.temper.tactic === 'rush') return false;
    const d = DISPLAY_ROCKS[r.rock];
    const f = r.npc.feet;
    return Math.hypot(f.x - d.x, f.z - d.z) < d.r && f.y > terrainHeight(d.x, d.z) + d.top * 0.3 && this.gapTo(r) < PRESS_GAP;
  }

  /** Whether (feet) is up on display rock i. */
  onRock(i: number, pf: THREE.Vector3) {
    const d = DISPLAY_ROCKS[i];
    // On its flat face (a little give for the feet over its rim) and up at its height.
    if (pf.y <= terrainHeight(d.x, d.z) + d.top * 0.7) return false;
    const top = DISPLAY_TOPS[i];
    return top ? within(top, pf.x, pf.z, TOP_GIVE) : Math.hypot(pf.x - d.x, pf.z - d.z) < d.r * d.flat + TOP_GIVE;
  }

  private stepFemales(dt: number, pf: THREE.Vector3) {
    const held = this.held;
    // Once it holds the old male's rock, the lek's best, the nearest female comes over (no challenger about).
    if (!this.female && held === OLD_ROCK && !this.rivals.some((r) => r.challenging)) {
      const rock = DISPLAY_ROCKS[held];
      this.female = this.females.reduce((a, b) => (Math.hypot(a.home.x - rock.x, a.home.z - rock.z) <= Math.hypot(b.home.x - rock.x, b.home.z - rock.z) ? a : b));
      this.female.state = 'come';
      this.onEvent?.('female', held);
    }
    for (const f of this.females) {
      const npc = f.npc;
      npc.body.feetAt(1, npc.feet);
      if (f !== this.female || f.state === 'bask') {
        if (npc.steer(f.home.x, f.home.z, 0.4) < 0.05) npc.face(f.home.yaw, dt);
        continue;
      }
      if (held < 0 && f.state !== 'chosen') {
        f.state = 'bask';
        this.female = null;
        this.courtship = 0;
        continue;
      }
      const d = Math.hypot(pf.x - npc.feet.x, pf.z - npc.feet.z);
      if (f.state === 'come') {
        npc.steer(pf.x, pf.z, 0.8);
        if (d < COURT + 0.1) f.state = 'watch';
      } else {
        npc.face(Math.atan2(pf.x - npc.feet.x, pf.z - npc.feet.z), dt);
        if (f.state === 'watch' && d > COURT + 0.4) f.state = 'come';
        // Chosen, she nods back.
        if (f.state === 'chosen' && !npc.displaying && Math.sin(this.sinceCourt * 2) > 0.95) npc.display();
      }
    }
  }

  /** The female won over (or coming), for the camera and HUD. */
  get suitorFemale() {
    return this.female;
  }

  update(alpha: number, dt: number, eye: THREE.Vector3) {
    for (const n of [...this.rivals.map((r) => r.npc), ...this.females.map((f) => f.npc)]) {
      const far = Math.hypot(n.feet.x - eye.x, n.feet.z - eye.z) > 1.5;
      n.update(alpha, dt, far);
    }
  }
}
