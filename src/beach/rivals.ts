import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { wrapAngle } from '../math/angles';
import type { InputState } from '../input';
import { PlayerController } from '../player/controller';
import { MOVEMENT as M } from '../player/movement';
import { MovementStateMachine, movementFacts } from '../player/state';
import type { LizardModel } from '../player/lizardModel';
import { LizardVisual } from '../player/visual';
import { CACTUS_GROUP, IGNORE_BODIES, IGNORE_STEMS_AND_IGUANAS, IGUANA_GROUP, PLANT_STEM_GROUP, PLAYER_GROUP, terrainHeight } from '../world/terrain';
import { DISPLAY_ROCKS, FEMALE_SPOTS, SULK_SPOTS } from './layout';
import { Bout, BOUT_PROFILES, type BoutHit, type BoutPhase, type BoutProfile, startWind } from './bout';

/** Bitten by the bull, a male skids this fast (m/s) for this long (s) before he runs. */
const THROWN_SPEED = 0.35;
const THROWN_TIME = 0.6;
/** How high above its feet a bout lifts either of the pair onto rising ground (m). */
const MATCH_LIFT = 0.1;
/** What a bout stands them on: ground and rock, not plants, iguanas, animals or the lizard. */
const MATCH_GROUND = IGNORE_STEMS_AND_IGUANAS & ~PLAYER_GROUP;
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
 * A male's head (nod, snout up) and chest (rear) through a bout's rhythm: easing, nodding into the
 * lizard; gathering (the tell), head jerked up and chest lifted; surging, head down and driving.
 */
export const BOUT_NOD: Record<BoutPhase, number> = { ease: 0.12, gather: 0.95, surge: -0.12, crouch: -0.4, lunge: -0.2 };
export const BOUT_REAR: Record<BoutPhase, number> = { ease: 0.06, gather: 0.5, surge: 0, crouch: -0.12, lunge: 0.1 };
/** How fast the head and chest go to each phase's pose (1/s): slow into a tell, so it reads, then a snap into the surge or lunge. */
const BOUT_RATE: Record<BoutPhase, number> = { ease: 12, gather: 5, surge: 30, crouch: 5, lunge: 30 };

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
/** Within this (m, centre to centre) the two are head to head: walked into him, facing him, the shoving starts. */
export const CONTACT = 2 * (M.bodyHalfLength + M.bodyRadius) + 0.015;
/** How far a lizard drawn at `scale` reaches from its feet to its snout (m), and the centre-to-centre gap head to head with the player's lizard. */
const reach = (scale: number) => (M.bodyHalfLength + M.bodyRadius) * scale + 0.0075;
export const contactWith = (scale: number) => reach(1) + reach(scale);
/** In a shove, not pushing on for this long (s), or turned this far off him (radians), is backing off: it gives in. */
const YIELD_TIME = 0.3;
const YIELD_TURN = 1.2;
/** A male who walks into a lizard that isn't pushing back butts it aside: this fast (m/s), for this long (s). */
const BUMP_SPEED = 0.3;
const BUMP_TIME = 0.25;
/** A sidestep swings the lizard this far (m) to the side and back over this long (s); his lunge carries him this far on (m). */
const SIDESTEP = 0.05;
const SIDESTEP_TIME = 0.45;
const LUNGE_REACH = 0.035;
/** After losing or giving in, the lizard can't start shoving again for this long (s). */
const LOST_GAP = 1.5;
/** A beaten male sulks this long (s) before coming back to challenge. */
export const SULK = 14;
/** Standing on a vacant rock this long (s) claims it; away from it this long, it's lost. */
export const CLAIM_TIME = 2;
const AWAY_TIME = 4;
/** A female comes this near the lizard on its rock (m), and two displays to her this far apart (s) win her. */
const COURT = 0.2;
const COURT_GAP = 1.0;
export const COURTSHIP = 2;

/**
 * The three rival males: how many displays it takes to make each back down (never, the big one),
 * and how each fights a head-butting bout (`BOUT_PROFILES`). The old male, twice the lizard's
 * weight, chases an intruder off rather than display back; head to head he can be beaten only by
 * countering his surges, warm and fed (`bout.ts`), or the bull can see him off.
 */
export const RIVALS = [
  { scale: 1, bout: BOUT_PROFILES.young, tint: [1, 0.97, 0.95], name: 'young' },
  { scale: 1.75, bout: BOUT_PROFILES.old, tint: [0.88, 0.84, 0.84], name: 'old' },
  { scale: 1.3, bout: BOUT_PROFILES.seasoned, tint: [0.96, 0.92, 0.9], name: 'seasoned' },
] as const;
/** The old male's rock, the lek's best: in the middle, nearest the females, the only one they come to. */
export const OLD_ROCK = 1;
/** The old male chases an intruder off at a walk this fast (0 to 1), until it's this far ahead of him (m) or for this long (s). */
const CHASE_PACE = 1;
export const CHASE_LOSE = 1.0;
const CHASE_TIME = 30;
/** Charged off the bull's beach, a male flees here (out past the females) and stays away. */
const ROUTED_SPOTS = [
  { x: -4.6, z: 4.4 },
  { x: 2.4, z: 5.0 },
  { x: 4.8, z: 4.4 },
] as const;

/** Cold-blooded: below this warmth the lizard's displays don't impress anyone, and its shove is weak. */
export const WARM_ENOUGH = 0.5;
/** How much of its push (and butt) the lizard has at warmth `w`: all of it from `WARM_ENOUGH`, down to `COLD_VIGOUR` at 0.15. */
const COLD_VIGOUR = 0.4;
export function vigour(w: number): number {
  return COLD_VIGOUR + (1 - COLD_VIGOUR) * clamp((w - 0.15) / (WARM_ENOUGH - 0.15), 0, 1);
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
  /** In a shoving match: the input held, its position set by the match. */
  locked = false;
  /** How far his displays have escalated (`DisplayLevel`). */
  level = 0;
  /** Beaten: slinking off, flat. */
  flat = false;
  /** In a bout, where he is in his rhythm: gathering himself is the tell, head jerked up and chest lifted. */
  boutPhase: BoutPhase | null = null;

  constructor(
    readonly model: LizardModel,
    world: RAPIER.World,
    x: number,
    z: number,
    yaw: number,
    /** Standing this high (m) over the ground: up on a rock. */
    up = 0,
  ) {
    this.body = new PlayerController(world, new THREE.Vector3(x, terrainHeight(x, z) + up + 0.005, z), (IGUANA_GROUP << 16) | 0xffff);
    this.body.setFeet(this.body.feetAt(1, this.feet), yaw);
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
    if (this.locked) this.input.move.x = this.input.move.y = 0;
    this.body.step(dt, this.input);
    this.states.update(movementFacts(this.body), dt);
    if (this.displayT >= 0 && (this.displayT += dt) >= DISPLAY_TIME) this.displayT = -1;
  }

  update(alpha: number, dt: number, low: boolean) {
    this.visual.lowDetail = low;
    // Head to head, both keep nodding into each other; beaten, head down.
    const goal = this.locked ? BOUT_NOD[this.boutPhase ?? 'ease'] + (this.boutPhase === 'ease' ? 0.05 * Math.sin(performance.now() * 0.01) : 0) : this.flat ? SUBMIT_NOD : displayNod(this.displayT);
    const rear = this.locked ? BOUT_REAR[this.boutPhase ?? 'ease'] : displayRear(this.displayT, this.level);
    const rate = this.locked ? BOUT_RATE[this.boutPhase ?? 'ease'] : 30;
    this.model.nod += (goal - this.model.nod) * (1 - Math.exp(-rate * dt));
    this.model.rear += (rear - this.model.rear) * (1 - Math.exp(-rate * dt));
    this.visual.update(this.states.state, alpha, dt);
    this.model.updateBodySpheres();
  }
}

export type RivalState = 'hold' | 'warn' | 'chase' | 'shove' | 'retreat' | 'sulk' | 'return' | 'routed';
export type FemaleState = 'bask' | 'come' | 'watch' | 'chosen';

export interface Rival {
  npc: Npc;
  rock: number;
  /** How big he's drawn, against the lizard (the user's ask 2026-12-19: the bigger males disproportionately so); his body stays the lizard's size. */
  scale: number;
  bout: BoutProfile;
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

/** The head-butting bout under way. */
export interface Match {
  rival: Rival;
  /** The bout itself: its push (how far the lizard has driven him back, m), his rhythm and both their wind. */
  bout: Bout;
  /** Unit vector from him to the lizard, level. */
  ax: number;
  az: number;
  /** Where the pair's middle started. */
  mx: number;
  mz: number;
  /** Where his feet were (z) as it began: the old male's bar runs from there to the bull's sand. */
  startZ: number;
  /** A sidestep under way: how far through (s) and to which side (1 or -1). */
  side?: { t: number; dir: number };
}

/** What the lizard is doing, for the rivals, from the run. */
export interface Suitor {
  player: PlayerController;
  /** Free to be challenged: not down, not finished, not swimming. */
  free(): boolean;
  /** Any movement asked for this step (turning or walking): standing its ground is none. */
  moving(): boolean;
  /** Walking forward this step, and a lunge (run, a head-butt) just started. */
  pushing(): boolean;
  lunging(): boolean;
  /** Its warmth, 0 to 1: cold, its displays don't count and its shove is weak. */
  warmth(): number;
  /** Its fullness, 0 to 1: hungry, it starts a bout short of wind. */
  fullness(): number;
  /** A sidestep (A or D) just pressed, and which way (1 or -1). */
  dodging(): boolean;
  dodgeSide(): number;
}

/**
 * The lek on the lava field behind the beach: three rival males, each holding a display rock, and
 * the females basking at its back. A lizard coming near a rock gets warned off, the male facing it
 * and bobbing his head, then adding push-ups as it holds its ground. Standing still and facing him, the
 * lizard bobs back on its own (only for show and a goal: no male backs down to it). Walk on into one and it's a shoving match,
 * head to head, walking on to push, lunging (run) to butt as he eases off between surges; nothing
 * holds the lizard in it: stop pushing, turn away or back off and it gives in. Beaten either way, a
 * male slinks off flat to sulk at the field's edge and comes back later to challenge.
 * A vacant rock is claimed by standing on it a moment; seeing off a returning challenger is a goal.
 * The old male never backs down and can't be shoved: he comes off his rock and chases the lizard
 * off at a walk. Led down onto the bull's beach, the bull charges him (`rout`) and he flees for good.
 * His rock is the one the females come to: holding it brings the nearest over, and displaying to
 * her wins her. Cold (`WARM_ENOUGH`), the lizard's displays count for nothing and its shove is weak.
 */
export class Rivals {
  readonly rivals: Rival[] = [];
  readonly females: { npc: Npc; state: FemaleState; home: (typeof FEMALE_SPOTS)[number] }[] = [];
  /** Which rock each is held by: a rival's index, 'player', or null. */
  readonly owner: (number | 'player' | null)[];
  match: Match | null = null;
  /** Counts for the goals. */
  /** Displays the lizard has answered, warm (a goal). */
  displaysAnswered = 0;
  /** Each rock claimed at some point this run (its glow stays lit once it has been). */
  readonly won: boolean[] = DISPLAY_ROCKS.map(() => false);
  shoveWins = 0;
  shoveLosses = 0;
  claims = 0;
  defended = 0;
  /** Bouts begun (each its own seed), and the old male beaten head to head. */
  bouts = 0;
  oldBeaten = false;
  courtship = 0;
  chosen = false;
  /** The rock the lizard is claiming, and for how long it's stood there (s). */
  claiming: { rock: number; t: number } | null = null;
  /** Tests not about them stop them. */
  paused = false;
  /** Called as a butt lands in a bout: a counter, a butt as he eases, or a clash into his surge. */
  onHit: ((hit: BoutHit) => void) | null = null;
  /** Called as the lizard wins or loses a match, beats a male back by displays, claims a rock, sees off a challenger, wins a female. */
  onEvent: ((what: 'won' | 'oldBeaten' | 'lost' | 'yielded' | 'answered' | 'claimed' | 'defended' | 'lostRock' | 'female' | 'chosen' | 'cold' | 'chase' | 'routed', rock: number) => void) | null = null;
  /** The lizard's own display under way (s in, -1 for none), who it's answering, and how far it has escalated (mirroring his). */
  playerDisplayT = -1;
  playerLevel = 0;
  private answering: Rival | 'female' | null = null;
  /** A male butting the lizard aside: which way (unit, level), and for how much longer (s). */
  private bump: { ax: number; az: number; t: number; by: Rival } | null = null;
  private sinceForward = 0;
  private feet = new THREE.Vector3();
  private sinceLost = Infinity;
  private away = 0;
  private sinceCourt = Infinity;
  private female: (typeof this.females)[number] | null = null;

  constructor(
    rivalModels: LizardModel[],
    femaleModels: LizardModel[],
    scene: THREE.Scene,
    private world: RAPIER.World,
    private suitor: Suitor,
  ) {
    RIVALS.forEach((r, i) => {
      const rock = DISPLAY_ROCKS[i];
      const model = rivalModels[i];
      scene.add(model.root);
      const npc = new Npc(model, world, rock.x, rock.z, rock.yaw, rock.top);
      model.root.scale.setScalar(r.scale);
      this.rivals.push({ npc, rock: i, scale: r.scale, bout: r.bout, state: 'hold', exchanges: 0, sinceDisplay: 0, timer: 0, challenging: false, answered: false, chaser: r.name === 'old' });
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

  /** A rival is warning the lizard or chasing it (head to head, the bout box says it all). */
  get danger(): 'none' | 'watched' | 'chased' {
    if (this.match) return 'none';
    return this.rivals.some((r) => r.state === 'warn' || r.state === 'chase') ? 'watched' : 'none';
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
    if (this.match?.rival === r) this.endMatch(false, true);
    r.state = 'routed';
    r.timer = 0;
    r.challenging = false;
    r.npc.displayT = -1;
    if (this.owner[r.rock] === i) this.owner[r.rock] = null;
    return true;
  }

  /** Facing (x, z) within `FACE` from the lizard's feet. */
  private facing(pf: THREE.Vector3, x: number, z: number, within = FACE) {
    return Math.abs(wrapAngle(Math.atan2(x - pf.x, z - pf.z) - this.suitor.player.yaw)) < within;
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
      if (!p.free() || this.match || p.moving()) {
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
    if (!p.free() || this.match || p.moving() || !p.player.grounded) return;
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
    this.match = null;
    for (const r of this.rivals) {
      const rock = DISPLAY_ROCKS[r.rock];
      r.npc.locked = false;
      r.npc.input.run = false;
      r.npc.body.setFeet(this.feet.set(rock.x, terrainHeight(rock.x, rock.z) + rock.top + 0.005, rock.z), rock.yaw);
      r.npc.feet.copy(this.feet);
      r.npc.flat = false;
      r.npc.level = r.chaser ? 1 : 0;
      r.thrown = null;
      Object.assign(r, { state: 'hold', exchanges: 0, sinceDisplay: 0, timer: 0, challenging: false, answered: false });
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
    this.bump = null;
    this.oldBeaten = false;
    this.sinceLost = Infinity;
  }

  /** The lizard went down: any match is off. */
  callOff() {
    if (this.match) this.endMatch(false, true);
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
    r.npc.flat = true;
    if (this.owner[r.rock] === this.rivals.indexOf(r)) this.owner[r.rock] = null;
  }

  step(dt: number) {
    const p = this.suitor;
    const pf = p.player.feetAt(1, this.feet);
    this.sinceLost += dt;
    this.sinceCourt += dt;
    this.sinceForward = p.pushing() ? 0 : this.sinceForward + dt;
    this.stepAnswer(dt, pf);
    this.stepBump(dt);
    if (this.match) this.stepMatch(dt);
    if (!this.paused) for (const [i, r] of this.rivals.entries()) this.stepRival(r, i, dt, pf);
    this.stepClaim(dt, pf);
    if (!this.paused) this.stepFemales(dt, pf);
    for (const r of this.rivals) r.npc.step(dt);
    for (const f of this.females) f.npc.step(dt);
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
    switch (r.state) {
      case 'hold':
        if (npc.steer(rock.x, rock.z, 0.4) < 0.05) npc.face(rock.yaw + 0.4 * Math.sin(r.timer * 0.2), dt);
        if (free && lizardToRock < WARN) this.warn(r);
        break;
      case 'warn': {
        // He keeps facing it while he displays (side-on, as real males escalate, read as a bob aimed elsewhere).
        npc.face(atLizard, dt, 2);
        if (r.sinceDisplay >= DISPLAY_GAP && r.timer > 0.3) {
          npc.display();
          r.sinceDisplay = 0;
          r.answered = false;
        }
        // The old male won't back down or stand for it: after a display he comes off his rock and chases the lizard off.
        if (r.chaser && free && r.sinceDisplay >= DISPLAY_TIME && r.sinceDisplay < DISPLAY_GAP) {
          r.state = 'chase';
          r.timer = 0;
          this.onEvent?.('chase', r.rock);
          break;
        }
        if (!free || lizardToRock > LEAVE) {
          r.state = r.challenging ? 'return' : 'hold';
          r.timer = 0;
        } else this.contact(r, toLizard, pf);
        break;
      }
      case 'chase':
        // After it, at a walk, as long as it stays near; well ahead of him, or off in the water, he goes back.
        npc.steer(pf.x, pf.z, CHASE_PACE);
        if (!free || toLizard > CHASE_LOSE || r.timer > CHASE_TIME) {
          r.state = 'return';
          r.timer = 0;
        } else this.contact(r, toLizard, pf);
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
      case 'shove':
        break;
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
        const d = npc.steer(rock.x, rock.z, 0.5);
        if (this.owner[r.rock] === 'player') {
          if (free && Math.hypot(npc.feet.x - rock.x, npc.feet.z - rock.z) < WARN * 0.8) {
            r.challenging = true;
            this.warn(r);
          }
        } else if (d < 0.06) {
          // Back on his rock, unclaimed: his again.
          if (this.owner[r.rock] === null) this.owner[r.rock] = i;
          if (this.claiming?.rock === r.rock) this.claiming = null;
          r.state = 'hold';
          r.timer = 0;
        }
        break;
      }
    }
  }

  private warn(r: Rival) {
    r.state = 'warn';
    r.timer = 0;
    r.sinceDisplay = DISPLAY_GAP;
    r.answered = false;
  }

  /**
   * Rival `r` and the lizard touching: walking on into him, facing him, the lizard starts a shove;
   * otherwise (it stood still, or he walked into it from wherever) he just butts it aside.
   */
  private contact(r: Rival, toLizard: number, pf: THREE.Vector3) {
    const CONTACT = contactWith(r.scale);
    if (toLizard >= CONTACT || this.match || !this.suitor.free()) return;
    const nf = r.npc.feet;
    if (this.suitor.pushing() && this.facing(pf, nf.x, nf.z) && this.sinceLost > LOST_GAP) {
      this.startMatch(r);
      return;
    }
    if (!this.bump && toLizard < CONTACT - 0.005) {
      const d = toLizard || 1;
      this.bump = { ax: (pf.x - nf.x) / d, az: (pf.z - nf.z) / d, t: BUMP_TIME, by: r };
    }
  }

  /** Being butted aside: slid along the ground, stopping at anything solid but him. */
  private stepBump(dt: number) {
    const b = this.bump;
    if (!b) return;
    if (this.match || !this.suitor.free() || (b.t -= dt) <= 0) {
      this.bump = null;
      return;
    }
    this.suitor.player.shove(b.ax * BUMP_SPEED * dt, b.az * BUMP_SPEED * dt, b.by.npc.body.collider);
  }

  private startMatch(r: Rival) {
    const p = this.suitor.player;
    const pf = p.feetAt(1, this.feet);
    const nf = r.npc.feet;
    let ax = pf.x - nf.x;
    let az = pf.z - nf.z;
    const d = Math.hypot(ax, az) || 1;
    ax /= d;
    az /= d;
    // The old male squares up with his back to the beach, the lizard above him: every exchange it wins
    // drives him down toward the bull's sand (north, -z). Both set round their middle, head to head.
    if (r.chaser) {
      const mx = (pf.x + nf.x) / 2;
      const mz = (pf.z + nf.z) / 2;
      ax = 0;
      az = 1;
      p.setFeet(this.feet.set(mx, pf.y, mz + reach(1)), Math.PI);
      nf.set(mx, nf.y, mz - reach(r.scale));
      r.npc.body.setFeet(nf, 0);
      pf.copy(this.feet);
    }
    // The pair's middle, where the lizard's snout meets his: the bigger he is, the further his feet from it.
    const d0 = Math.hypot(pf.x - nf.x, pf.z - nf.z);
    const k = reach(1) / (reach(1) + reach(r.scale));
    this.match = { rival: r, bout: new Bout(r.bout, 7919 * ++this.bouts + r.rock, startWind(this.suitor.fullness())), ax, az, mx: pf.x - ax * d0 * k, mz: pf.z - az * d0 * k, startZ: nf.z };
    r.state = 'shove';
    r.npc.locked = true;
    r.npc.displayT = -1;
    this.playerDisplayT = -1;
    this.answering = null;
    this.bump = null;
    // He squares up head to head; the lizard's facing is its own (it walked in facing him).
    if (!r.chaser) r.npc.body.setFeet(nf, Math.atan2(ax, az));
  }

  private stepMatch(dt: number) {
    const m = this.match!;
    const p = this.suitor.player;
    // Cold, it hasn't the strength.
    const b = m.bout;
    const hit = b.step(dt, this.suitor.pushing(), this.suitor.lunging(), vigour(this.suitor.warmth()), this.suitor.dodging());
    if (hit) this.onHit?.(hit);
    if (hit === 'dodge') m.side = { t: 0, dir: this.suitor.dodgeSide() };
    m.rival.npc.boutPhase = b.phase;
    // Both slide along with the push, the pair's middle moved by it; a sidestep swings the lizard
    // out to the side and back, and his lunge carries him on past where it stood.
    const mine = reach(1);
    const his = reach(m.rival.scale);
    // Winning drives him back, away from the lizard (the axis points from him to it).
    const cx = m.mx - m.ax * b.push;
    const cz = m.mz - m.az * b.push;
    let side = 0;
    if (m.side && (m.side.t += dt) < SIDESTEP_TIME) side = m.side.dir * SIDESTEP * Math.sin((Math.PI * m.side.t) / SIDESTEP_TIME);
    const lunge = b.phase === 'lunge' ? LUNGE_REACH * Math.sin((Math.PI * Math.min(b.t, 0.4)) / 0.4) : 0;
    // Carried uphill, each is lifted onto whatever ground or rock rises under it, never into it.
    const pf = p.feetAt(1, this.feet);
    const px = cx + m.ax * mine - m.az * side;
    const pz = cz + m.az * mine + m.ax * side;
    p.carry(px - pf.x, this.liftOnto(px, pz, pf.y, p.body), pz - pf.z, 0);
    const npc = m.rival.npc.body;
    const nf = npc.feetAt(1, m.rival.npc.feet);
    const nx = cx - m.ax * (his - lunge);
    const nz = cz - m.az * (his - lunge);
    npc.carry(nx - nf.x, this.liftOnto(nx, nz, nf.y, npc.body), nz - nf.z, 0);
    // Nothing holds it there: stop pushing on (backing off), or turn away, and it has given in.
    const turned = Math.abs(wrapAngle(Math.atan2(-m.ax, -m.az) - p.yaw)) > YIELD_TURN;
    const given = this.sinceForward > YIELD_TIME || turned;
    if (!this.suitor.free()) this.endMatch(false, true);
    else if (m.bout.won) this.endMatch(true);
    else if (m.bout.lost) this.endMatch(false);
    else if (given) this.endMatch(false, false, true);
  }

  /**
   * How far to raise feet at height y to stand on the ground or rock at (x, z): a bout carries the
   * pair straight across the ground, so going uphill (onto his rock, up the rubble) would bury them.
   */
  private liftOnto(x: number, z: number, y: number, self: RAPIER.RigidBody): number {
    const from = y + MATCH_LIFT;
    const hit = this.world.castRay(new RAPIER.Ray({ x, y: from, z }, { x: 0, y: -1, z: 0 }), MATCH_LIFT + 0.05, true, undefined, MATCH_GROUND, undefined, self);
    return hit ? Math.max(0, MATCH_LIFT - hit.timeOfImpact) : 0;
  }

  /** The shove over: won, lost (pushed back), called off (the lizard down), or given in (it backed off). */
  private endMatch(won: boolean, off = false, yielded = false) {
    const m = this.match!;
    const r = m.rival;
    this.match = null;
    r.npc.locked = false;
    r.npc.boutPhase = null;
    if (won) {
      this.shoveWins++;
      // Beaten head to head, the old male quits the lek for good, like a male the bull has seen off.
      if (r.chaser) {
        this.oldBeaten = true;
        this.flee(r);
        r.npc.flat = true;
        this.onEvent?.('oldBeaten', r.rock);
        return;
      }
      this.beaten(r);
      this.onEvent?.('won', r.rock);
      return;
    }
    if (!off) {
      this.shoveLosses++;
      this.sinceLost = 0;
      // Pushed back, he butts it off; given in, it just goes. Either way off his rock, if it held it.
      if (!yielded) this.bump = { ax: m.ax, az: m.az, t: BUMP_TIME * 1.5, by: r };
      if (this.owner[r.rock] === 'player') {
        this.owner[r.rock] = this.rivals.indexOf(r);
        this.onEvent?.('lostRock', r.rock);
      }
      this.onEvent?.(yielded ? 'yielded' : 'lost', r.rock);
    }
    r.challenging = false;
    r.state = 'hold';
    r.timer = 0;
  }

  /** Claiming a vacant rock by standing on it; losing it by staying away. */
  private stepClaim(dt: number, pf: THREE.Vector3) {
    const on = DISPLAY_ROCKS.findIndex((_, i) => this.onRock(i, pf));
    const held = this.held;
    if (held >= 0) {
      // Head to head with a challenger it's still holding it, wherever the bout has carried it.
      this.away = on === held || this.match ? 0 : this.away + dt;
      if (this.away > AWAY_TIME) {
        this.owner[held] = null;
        this.onEvent?.('lostRock', held);
      }
      return;
    }
    if (on < 0 || this.owner[on] !== null || !this.suitor.free()) {
      this.claiming = null;
      return;
    }
    if (this.claiming?.rock !== on) this.claiming = { rock: on, t: 0 };
    if ((this.claiming.t += dt) >= CLAIM_TIME) {
      this.owner[on] = 'player';
      this.claims++;
      this.won[on] = true;
      this.away = 0;
      this.claiming = null;
      this.onEvent?.('claimed', on);
    }
  }

  /** Whether (feet) is up on display rock i. */
  onRock(i: number, pf: THREE.Vector3) {
    const d = DISPLAY_ROCKS[i];
    return Math.hypot(pf.x - d.x, pf.z - d.z) < d.r * 0.9 && pf.y > terrainHeight(d.x, d.z) + d.top * 0.5;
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
