import type { BoutHit, BoutPhase } from './bout';

/** What the bout box shows. */
export interface BoutView {
  /** Who it's up against. */
  name: string;
  /** The bar: how far the lizard has driven him (0 to 1 of what wins, or of the way to the bull's sand), and where it loses (the same scale). */
  push: number;
  lose: number;
  /** The old male's bar runs to the bull's sand rather than to a win. */
  toSand: boolean;
  /** Where he is in his rhythm. */
  phase: BoutPhase;
  /** The lizard's wind and his (0 to 1). */
  wind: number;
  his: number;
  /** The last butt or lunge, if just now. */
  hit: BoutHit | null;
  dazed: boolean;
  /** Where his head is on screen (px), for the cue over it; null off screen. */
  at: { x: number; y: number } | null;
}

/**
 * The beach's own bits of screen, beside the run's (`createDunesHud`): a small bout box while head
 * to head with a rival (the push bar, both winds and the keys), a cue word over his head when he
 * gives a tell (BUTT! as he rears up, DODGE! as he crouches) or a hit lands, and a ring filling as
 * the lizard claims a vacant rock. The user's ask (2026-12-19): glanceable, not instructions to read.
 */
export interface BeachHud {
  /** The bout under way, or null to hide it. */
  shove(view: BoutView | null): void;
  /** How far through claiming a rock (0 to 1), or null. */
  claim(t: number | null): void;
}

const CSS = `
.beach-shove{position:fixed;left:50%;top:118px;transform:translateX(-50%);width:min(260px,calc(100vw - 32px));padding:6px 10px 8px;
  border-radius:12px;background:#fffffff0;box-shadow:0 4px 16px #0003;font:600 13px system-ui,sans-serif;color:#3a3326;text-align:center;
  pointer-events:none;opacity:0;transition:opacity .2s}
.beach-shove.show{opacity:1}
.beach-shove .bar{position:relative;height:12px;margin-top:5px;border-radius:6px;background:linear-gradient(90deg,#d9826a,#eee6d6 50%,#6fb3a8)}
.beach-shove .bar.sand{background:linear-gradient(90deg,#eee6d6,#e9d9a8 80%,#d9c07a)}
.beach-shove .mid{position:absolute;left:50%;top:-3px;bottom:-3px;width:2px;background:#3a3326}
.beach-shove .lose{position:absolute;top:-3px;bottom:-3px;width:2px;background:#b8462c}
.beach-shove .knob{position:absolute;top:-4px;width:10px;height:20px;margin-left:-5px;border-radius:4px;background:#3a3326}
.beach-shove .keys{margin-top:5px;font:500 11px system-ui,sans-serif;color:#6a5a40}
.beach-shove .keys b{color:#3a3326}
.beach-shove .winds{display:flex;gap:10px;margin-top:5px;font:500 10px system-ui,sans-serif;color:#6a5a40}
.beach-shove .winds>div{flex:1;text-align:left}
.beach-shove .wind{height:4px;margin-top:2px;border-radius:2px;background:#0001;overflow:hidden}
.beach-shove .wind i{display:block;height:100%;background:#6fb3a8}
.beach-shove .winds>div:last-child .wind i{background:#d9826a}
.beach-cue{position:fixed;transform:translate(-50%,-100%);pointer-events:none;font:900 30px system-ui,sans-serif;letter-spacing:.02em;
  color:#fff;-webkit-text-stroke:2px #3a3326;paint-order:stroke;text-shadow:0 3px 8px #0006;opacity:0;transition:opacity .08s}
.beach-cue.show{opacity:1}
.beach-cue.gather{color:#ffcf4a}
.beach-cue.crouch{color:#7fd6ff}
.beach-cue.good{color:#8be08b;font-size:24px}
.beach-cue.bad{color:#ff8a6a;font-size:24px}
.beach-claim{position:fixed;left:50%;top:40%;transform:translate(-50%,-50%);width:54px;height:54px;border-radius:50%;pointer-events:none;
  opacity:0;transition:opacity .2s}
.beach-claim.show{opacity:1}
`;

/** The word over his head: a tell to answer, or what a hit did. */
const TELLS: Partial<Record<BoutPhase, string>> = { gather: 'BUTT!', crouch: 'DODGE!' };
const HITS: Record<BoutHit, [string, 'good' | 'bad']> = {
  counter: ['Counter!', 'good'],
  butt: ['Butt', 'good'],
  dodge: ['Dodged!', 'good'],
  clash: ['Clash!', 'bad'],
  slam: ['Slammed!', 'bad'],
};

export function createBeachHud(): BeachHud {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const box = document.createElement('div');
  box.className = 'beach-shove';
  box.innerHTML =
    '<span class="title"></span><div class="bar"><div class="mid"></div><div class="lose"></div><div class="knob"></div></div>' +
    '<div class="winds"><div>You<div class="wind"><i class="me"></i></div></div><div>Him<div class="wind"><i class="him"></i></div></div></div>' +
    '<div class="keys"><b>W</b> push · <b>Shift</b> butt · <b>A/D</b> dodge</div>';
  document.body.appendChild(box);
  const bar = box.querySelector('.bar') as HTMLElement;
  const mid = box.querySelector('.mid') as HTMLElement;
  const lose = box.querySelector('.lose') as HTMLElement;
  const knob = box.querySelector('.knob') as HTMLElement;
  const title = box.querySelector('.title') as HTMLElement;
  const me = box.querySelector('.me') as HTMLElement;
  const him = box.querySelector('.him') as HTMLElement;
  const cue = document.createElement('div');
  cue.className = 'beach-cue';
  document.body.appendChild(cue);
  const ring = document.createElement('div');
  ring.className = 'beach-claim';
  document.body.appendChild(ring);
  let lastCue = '';
  const pct = (v: number) => `${(100 * Math.max(0, Math.min(1, v))).toFixed(1)}%`;
  return {
    shove(v) {
      box.classList.toggle('show', v !== null);
      const hit = v?.hit ? HITS[v.hit] : null;
      const tell = v && !v.dazed ? TELLS[v.phase] : undefined;
      const word = !v || !v.at ? '' : hit ? hit[0] : v.dazed ? 'Dazed' : (tell ?? '');
      const kind = hit ? hit[1] : v?.dazed ? 'bad' : (v?.phase ?? '');
      if (`${word}|${kind}` !== lastCue) {
        lastCue = `${word}|${kind}`;
        cue.className = `beach-cue ${kind}${word ? ' show' : ''}`;
        if (word) cue.textContent = word;
      }
      if (v?.at) {
        cue.style.left = `${v.at.x.toFixed(0)}px`;
        cue.style.top = `${(v.at.y - 12).toFixed(0)}px`;
      }
      if (v === null) return;
      title.textContent = v.toSand ? 'Drive the old male onto the sand' : `vs the ${v.name} male`;
      bar.classList.toggle('sand', v.toSand);
      mid.style.display = v.toSand ? 'none' : '';
      // The sand bar runs from his rock (left) to the bull's sand (right); the other runs from lost (left) to won (right).
      knob.style.left = v.toSand ? pct(v.push) : pct(0.5 + 0.5 * v.push);
      lose.style.left = v.toSand ? pct(v.lose) : pct(0.5 + 0.5 * v.lose);
      me.style.width = `${Math.round(100 * v.wind)}%`;
      him.style.width = `${Math.round(100 * v.his)}%`;
    },
    claim(t) {
      ring.classList.toggle('show', t !== null);
      if (t === null) return;
      const deg = Math.round(360 * t);
      ring.style.background = `conic-gradient(#6fb3a8 ${deg}deg, #fff8 ${deg}deg)`;
      ring.style.mask = ring.style.webkitMask = 'radial-gradient(circle, transparent 18px, #000 19px)';
    },
  };
}
