/**
 * A head-butting bout between the lizard and a rival male, the way marine iguana males really fight:
 * head to head, pushing, each butting the other until one gives up. Pure logic (no scene, no
 * physics), stepped by the lek (`Rivals`) with the lizard's input; `push` is how far the lizard has
 * driven him back (m).
 *
 * He works in a cycle: eases off (a varying while), gathers himself (the tell: head jerked up, chest
 * lifted, `tell` s), then surges. Holding on (walking into him) braces against a surge and pushes
 * while he eases. A butt (Shift) lands differently by when it comes:
 * - as he gathers (or in the first instant of the surge, `LATE`): a counter. It blunts the surge
 *   that follows (`BLUNT`), drives him back `COUNTER` and costs him wind;
 * - while he eases: a butt, `BUTT`, and a little of his wind;
 * - into his surge: a clash. He throws the lizard back `CLASH` and it's dazed (`DAZE` s: no push).
 * Pushing against a surge and butting spend the lizard's wind (`stamina`), which comes back while he
 * eases; its push is its strength (warmth, from `vigour`) times its wind. A fed lizard starts with
 * its wind full (`startWind`). His surge weakens as his wind goes.
 *
 * The three males teach it in turn: the young one can be out-pushed just holding on, the seasoned one
 * needs butts as he eases, and the old male, strong and quick, only by countering his surges.
 */

/** How a male fights. */
export interface BoutProfile {
  /** His push surging, fresh (the lizard's own is 1, warm and fresh). */
  surge: number;
  /** His push easing off. */
  ease: number;
  /** How long he eases (s), and how long he surges (s): min and max. */
  easeTime: readonly [number, number];
  surgeTime: readonly [number, number];
  /** How long he gathers himself before a surge (s): the window for a counter. */
  tell: number;
  /** The push that beats him (m). */
  win: number;
  /** How much a counter and a butt take out of his wind (0 to 1). */
  counterCost: number;
  buttCost: number;
}

export const BOUT_PROFILES = {
  young: { win: 0.22, surge: 1.0, ease: 0.45, easeTime: [0.6, 0.6], surgeTime: [0.7, 0.7], tell: 0.55, counterCost: 0.35, buttCost: 0.12 },
  seasoned: { win: 0.25, surge: 1.8, ease: 0.5, easeTime: [0.45, 0.75], surgeTime: [0.6, 0.9], tell: 0.42, counterCost: 0.25, buttCost: 0.12 },
  old: { win: 0.32, surge: 2.2, ease: 0.6, easeTime: [0.35, 0.8], surgeTime: [0.6, 1.1], tell: 0.32, counterCost: 0.25, buttCost: 0.03 },
} as const satisfies Record<string, BoutProfile>;

/** How far a lost bout has pushed the lizard back (m), and how fast the pair moves per unit of push in hand (m/s). */
export const LOSE = 0.2;
export const SHOVE_RATE = 0.12;
/** The lizard's push (fresh and warm). */
export const PLAYER_PUSH = 1;
/** A butt as he eases, a counter as he gathers, and a clash into his surge (m). */
export const BUTT = 0.02;
export const COUNTER = 0.03;
export const CLASH = 0.06;
/** A counter still lands this far into his surge (s). */
export const LATE = 0.08;
/** How soon the lizard can butt again (s), and how long a clash dazes it (s). */
export const BUTT_GAP = 0.45;
export const DAZE = 0.7;
/** The lizard's wind: spent bracing against a surge (/s) and per butt, got back while he eases (/s). */
const BRACE_COST = 0.16;
const BUTT_WIND = 0.06;
const CLASH_WIND = 0.15;
const RECOVER = 0.12;
/** His wind left, his surge is at least this much of its fresh push. */
const SPENT_SURGE = 0.35;
/** A countered surge comes on at this much of its strength. */
const BLUNT = 0.4;

/** The lizard's wind at the start of a bout: full fed, less hungry (from fullness 0 to 1). */
export function startWind(fullness: number): number {
  return Math.min(1, 0.35 + fullness);
}

export type BoutPhase = 'ease' | 'gather' | 'surge';
export type BoutHit = 'counter' | 'butt' | 'clash';

/** A tiny seeded random stream of the bout's own (nothing else's draws move). */
function stream(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class Bout {
  push = 0;
  phase: BoutPhase = 'ease';
  /** Into the current phase (s), and how long it lasts. */
  t = 0;
  length: number;
  /** His wind and the lizard's (0 to 1). */
  his = 1;
  wind: number;
  /** Dazed by a clash for this much longer (s). */
  dazed = 0;
  sinceButt = BUTT_GAP;
  /** This surge was countered: it comes on at `BLUNT` of its strength. */
  blunted = false;
  /** Counts of each kind of butt, for the HUD and tests. */
  readonly hits = { counter: 0, butt: 0, clash: 0 };
  /** The last butt and how long ago (s), for the HUD. */
  last: { hit: BoutHit; t: number } | null = null;
  private rnd: () => number;

  constructor(
    readonly profile: BoutProfile,
    seed: number,
    wind = 1,
  ) {
    this.rnd = stream(seed);
    this.wind = wind;
    this.length = this.draw(profile.easeTime);
  }

  private draw(r: readonly [number, number]) {
    return r[0] + (r[1] - r[0]) * this.rnd();
  }

  /** His push now. */
  get hisPush(): number {
    const p = this.profile;
    if (this.phase !== 'surge') return p.ease;
    return p.surge * (SPENT_SURGE + (1 - SPENT_SURGE) * this.his) * (this.blunted ? BLUNT : 1);
  }

  /**
   * One step: `pushing` is walking on into him, `butt` a lunge just pressed, `strength` the lizard's
   * vigour (0.4 cold to 1 warm). Returns what a butt did, if one landed.
   */
  step(dt: number, pushing: boolean, butt: boolean, strength: number): BoutHit | null {
    const p = this.profile;
    this.t += dt;
    this.sinceButt += dt;
    if (this.last) this.last.t += dt;
    if (this.t >= this.length) this.next();
    this.dazed = Math.max(0, this.dazed - dt);
    const surging = this.phase === 'surge';
    // Bracing against a surge spends wind; he eases, it gets it back.
    if (pushing && surging) this.wind = Math.max(0, this.wind - BRACE_COST * dt);
    else if (!surging) this.wind = Math.min(1, this.wind + RECOVER * dt);
    const mine = pushing && this.dazed <= 0 ? PLAYER_PUSH * strength * (0.4 + 0.6 * this.wind) : 0;
    this.push += (mine - this.hisPush) * SHOVE_RATE * dt;
    let hit: BoutHit | null = null;
    if (butt && this.sinceButt >= BUTT_GAP && this.dazed <= 0) {
      this.sinceButt = 0;
      this.wind = Math.max(0, this.wind - BUTT_WIND);
      const hard = strength * (0.5 + 0.5 * this.wind);
      if (this.phase === 'gather' || (surging && this.t < LATE)) {
        hit = 'counter';
        this.push += COUNTER * hard;
        this.his = Math.max(0, this.his - p.counterCost * hard);
        // Caught as he gathers, his surge comes on blunted.
        this.blunted = true;
      } else if (this.phase === 'ease') {
        hit = 'butt';
        this.push += BUTT * hard;
        this.his = Math.max(0, this.his - p.buttCost * hard);
      } else {
        hit = 'clash';
        this.push -= CLASH;
        this.dazed = DAZE;
        this.wind = Math.max(0, this.wind - CLASH_WIND);
      }
      this.hits[hit]++;
      this.last = { hit, t: 0 };
    }
    return hit;
  }

  private next() {
    const p = this.profile;
    this.t = 0;
    if (this.phase === 'ease') {
      this.phase = 'gather';
      this.length = p.tell;
    } else if (this.phase === 'gather') {
      this.phase = 'surge';
      this.length = this.draw(p.surgeTime);
    } else {
      this.phase = 'ease';
      this.blunted = false;
      this.length = this.draw(p.easeTime);
    }
  }

  get won() {
    return this.push >= this.profile.win;
  }
  get lost() {
    return this.push <= -LOSE;
  }
}
