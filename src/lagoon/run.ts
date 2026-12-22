import * as THREE from 'three';
import { Goals, type GoalSpec } from '../goals';
import type { ObjectiveView } from '../objective';
import type { PlayerController } from '../player/controller';
import { VITALS, type DownCause, type Vitals } from '../player/vitals';
import type { Wounds } from '../player/wounds';
import { terrainHeight } from '../world/terrain';
import type { DriftLog } from './driftLog';
import type { Wrack } from './wrack';
import type { HeronPrey, Herons } from './herons';
import { FINISH, SAFE_POINTS, START } from './layout';
import type { Swimmers } from './swimmers';

export type RunState = 'ready' | 'running' | 'caught' | 'home';

/** Down (in a heron's bill, or out of health any other way) this long (s) before the lizard is put back. */
export const CAUGHT_TIME = 2.5;
/** Riding the log while it drifts this long (s) counts for the ride goal. */
const RIDE = 1;
/** Shoving the log this long (s) while its dammed pool holds it turns the hint to the dam. */
const HELD_HINT = 0.6;

/** The safe point (x, z) is in, by index, or -1. */
export function safePointAt(x: number, z: number): number {
  return SAFE_POINTS.findIndex((p) => Math.hypot(x - p.x, z - p.z) < p.r);
}

/**
 * One go at the lagoon: from the lava coast to the lava field across the channel. The clock starts
 * as the lizard first moves. A heron's stab or a shark pup's bite takes health (the island's bars:
 * health, warmth, food and air, `Vitals`), and so do the cold, hunger and running out of air; at
 * none the lizard is down. Halfway is a safe point among old mangrove roots: once the lizard has
 * reached it, going down puts it back there (the clock still running); down before that, it's back
 * at the start. Its bars are full again either way. Reaching the field wins it. R starts over at any
 * time, the log back in its pool. Also keeps the lagoon's goals, ticked off for good the first time
 * each is met.
 */
export class LagoonRun {
  state: RunState = 'ready';
  time = 0;
  best: number | null = null;
  attempts = 1;
  catches = 0;
  finishes = 0;
  checkpoint = -1;
  readonly prey: HeronPrey;
  readonly goals: Goals;
  /** Things the goals wait on, set by the herons' callbacks. */
  private hid = false;
  /** Bitten by a shark pup and still going. */
  private survivedBite = false;
  private feet = new THREE.Vector3();
  onReset: (() => void) | null = null;
  /** Down, and what took the last of its health; and a blow that only hurt it. */
  onCaught: ((by: DownCause) => void) | null = null;
  onHurt: ((by: 'heron' | 'shark') => void) | null = null;
  onHome: (() => void) | null = null;
  onSafe: ((index: number) => void) | null = null;
  onRespawn: ((index: number) => void) | null = null;

  constructor(
    private player: PlayerController,
    private wounds: Wounds,
    private vitals: Vitals,
    private herons: Herons,
    private log: DriftLog,
    private wrack: Wrack,
    private swimmers: Swimmers,
  ) {
    const free = () => this.state === 'ready' || this.state === 'running';
    this.prey = {
      feet: (out) => player.feetAt(1, out),
      facing: () => player.yaw,
      speed: () => player.horizontalSpeed,
      swimming: () => player.swimming,
      huntable: () => {
        if (!free() || wounds.down) return false;
        player.feetAt(1, this.feet);
        return safePointAt(this.feet.x, this.feet.z) < 0;
      },
      struck: (by, dx, dz) => {
        if (!free() || !wounds.strike(dx, dz, by === 'heron' ? VITALS.heronHit : VITALS.sharkBite, by)) return null;
        if (wounds.down) return 'down';
        if (by === 'shark') this.survivedBite = true;
        this.onHurt?.(by);
        return 'hurt';
      },
    };
    herons.onLose = (_h, why) => {
      if (why === 'tangle') this.hid = true;
    };
    // Side quests only: the crossing is the objective, and the steps it needs anyway (the wrack, the
    // log, the bridge) aren't goals.
    const specs: GoalSpec[] = [
      { id: 'hide', label: 'Hide in the roots from a stalking heron', met: () => this.hid },
      { id: 'ride', label: 'Ride the drifting log', met: () => log.ridden >= RIDE },
      { id: 'shark', label: 'Survive a shark bite', met: () => this.survivedBite },
      { id: 'rays', label: 'Swim with the golden rays', met: () => swimmers.nearRay },
    ];
    this.goals = new Goals(specs);
  }

  /** The stage's objective (across the channel) and a hint toward it, for the box over the goals. */
  get objective(): ObjectiveView {
    const text = 'Cross the channel to the lava field';
    if (this.state === 'home') return { text, done: true, hint: 'Across the channel.' };
    if (this.log.state === 'jammed') return { text, done: false, hint: 'The log caught across the channel. Walk over it!' };
    if (this.log.state === 'float') return { text, done: false, hint: 'The ebb carries the log down the channel.' };
    if (this.wrack.cleared) return { text, done: false, hint: 'The pool is draining. Shove the log loose.' };
    if (this.wrack.pieces.some((p) => p.state !== 'dam')) return { text, done: false, hint: 'The dam is giving. Keep ramming the wrack, or jump on it.' };
    if (this.log.heldShoves > HELD_HINT) return { text, done: false, hint: 'Its pool is dammed, too still to float it. Jump on the wrack at the creek mouth, or ram it.' };
    return { text, done: false, hint: 'A stuck log could bridge the channel.' };
  }

  get danger(): 'none' | 'watched' | 'chased' {
    if (this.state !== 'running' && this.state !== 'ready') return 'none';
    // A shark pup tensing to bite, or darting in, is as bad as a heron about to strike.
    if (this.swimmers.list.some((s) => s.state === 'tense' || s.state === 'bite')) return 'chased';
    return this.herons.danger;
  }

  get held() {
    return this.wounds.down;
  }

  get safe() {
    this.player.feetAt(1, this.feet);
    return safePointAt(this.feet.x, this.feet.z) >= 0;
  }

  /** Back on its feet after going down (the wounds' countdown ran out, its bars full again): at the safe point if reached, else from the start. */
  afterDown() {
    if (this.checkpoint >= 0) this.respawn();
    else this.restart();
  }

  private respawn() {
    const p = SAFE_POINTS[this.checkpoint];
    this.state = 'running';
    this.player.setFeet(this.feet.set(p.x, terrainHeight(p.x, p.z), p.z), p.yaw);
    this.herons.callOff();
    this.onRespawn?.(this.checkpoint);
  }

  /** Back at the start, the clock reset, the log back in its pool, the herons back at their spots. */
  restart() {
    this.state = 'ready';
    this.time = 0;
    this.attempts++;
    this.checkpoint = -1;
    this.wounds.reset();
    this.vitals.reset();
    this.player.setFeet(this.feet.set(START.x, terrainHeight(START.x, START.z), START.z), START.yaw);
    this.log.reset();
    this.wrack.reset();
    this.herons.reset();
    this.swimmers.calm();
    this.onReset?.();
  }

  step(dt: number, moving: boolean) {
    if (this.state === 'ready' && moving) this.state = 'running';
    if (this.state === 'running') {
      this.time += dt;
      this.player.feetAt(1, this.feet);
      const safe = safePointAt(this.feet.x, this.feet.z);
      if (safe > this.checkpoint) {
        this.checkpoint = safe;
        this.herons.callOff();
        this.onSafe?.(safe);
      }
      if (Math.hypot(this.feet.x - FINISH.x, this.feet.z - FINISH.z) < FINISH.r) {
        this.state = 'home';
        this.finishes++;
        if (this.best === null || this.time < this.best) this.best = this.time;
        this.herons.callOff();
        this.onHome?.();
      }
    }
    // Out of health, whatever took the last of it: down until the wounds' countdown brings it back (`afterDown`).
    if ((this.state === 'running' || this.state === 'ready') && this.wounds.down) {
      this.state = 'caught';
      this.catches++;
      this.herons.callOff();
      this.onCaught?.(this.wounds.downBy ?? 'heron');
    }
    this.goals.step(dt);
  }
}
