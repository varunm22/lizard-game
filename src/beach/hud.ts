import type { BoutHit, BoutPhase } from './bout';

/** What the bout box shows. */
export interface BoutView {
  /** Who it's up against. */
  name: string;
  /** How far the lizard has driven him back: -1 beaten back, 1 won. */
  push: number;
  /** Where he is in his rhythm. */
  phase: BoutPhase;
  /** The lizard's wind and his (0 to 1). */
  wind: number;
  his: number;
  /** The last butt, if just now. */
  hit: BoutHit | null;
  dazed: boolean;
}

/**
 * The beach's own bits of screen, beside the run's (`createDunesHud`): the bout box while head to
 * head with a rival (how far each has pushed, both their wind, and a cue for his rhythm: easing,
 * gathering himself to surge, surging), and a ring filling as the lizard claims a vacant rock.
 */
export interface BeachHud {
  /** The bout under way, or null to hide it. */
  shove(view: BoutView | null): void;
  /** How far through claiming a rock (0 to 1), or null. */
  claim(t: number | null): void;
}

const CSS = `
.beach-shove{position:fixed;left:50%;top:118px;transform:translateX(-50%);width:min(320px,calc(100vw - 32px));padding:8px 12px 10px;
  border-radius:12px;background:#fffffff0;box-shadow:0 4px 16px #0003;font:600 14px system-ui,sans-serif;color:#3a3326;text-align:center;
  pointer-events:none;opacity:0;transition:opacity .2s}
.beach-shove.show{opacity:1}
.beach-shove .bar{position:relative;height:14px;margin-top:6px;border-radius:7px;background:linear-gradient(90deg,#d9826a,#eee6d6 50%,#6fb3a8)}
.beach-shove .mid{position:absolute;left:50%;top:-3px;bottom:-3px;width:2px;background:#3a3326}
.beach-shove .knob{position:absolute;top:-4px;width:12px;height:22px;margin-left:-6px;border-radius:5px;background:#3a3326}
.beach-shove .hint{margin-top:6px;font:500 13px system-ui,sans-serif;color:#6a5a40;min-height:17px}
.beach-shove .hint.gather{color:#b8462c;font-weight:800}
.beach-shove .hint.ease{color:#1d7a6a;font-weight:700}
.beach-shove .winds{display:flex;gap:10px;margin-top:7px;font:500 11px system-ui,sans-serif;color:#6a5a40}
.beach-shove .winds>div{flex:1;text-align:left}
.beach-shove .wind{height:5px;margin-top:2px;border-radius:3px;background:#0001;overflow:hidden}
.beach-shove .wind i{display:block;height:100%;background:#6fb3a8}
.beach-shove .winds>div:last-child .wind i{background:#d9826a}
.beach-shove .pop{position:absolute;left:0;right:0;top:-26px;font:800 18px system-ui,sans-serif;color:#1d7a6a;text-shadow:0 1px 3px #fff;opacity:0;transition:opacity .15s}
.beach-shove .pop.show{opacity:1}
.beach-shove .pop.clash{color:#b8462c}
.beach-claim{position:fixed;left:50%;top:40%;transform:translate(-50%,-50%);width:54px;height:54px;border-radius:50%;pointer-events:none;
  opacity:0;transition:opacity .2s}
.beach-claim.show{opacity:1}
`;

/** The cue under the bar for his rhythm (or the lizard dazed by a clash). */
const CUES: Record<BoutPhase | 'dazed', string> = {
  ease: 'He eases off: hold on (W), butt (Shift)',
  gather: 'He rears up to surge: butt (Shift) now!',
  surge: "He surges: hold on, don't butt into it",
  dazed: 'Dazed! Hold on...',
};
const POPS: Record<BoutHit, string> = { counter: 'Counter!', butt: 'Butt', clash: 'Clash!' };

export function createBeachHud(): BeachHud {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const box = document.createElement('div');
  box.className = 'beach-shove';
  box.innerHTML =
    '<div class="pop"></div><span class="title"></span><div class="bar"><div class="mid"></div><div class="knob"></div></div><div class="hint"></div>' +
    '<div class="winds"><div>Your wind<div class="wind"><i class="me"></i></div></div><div>His wind<div class="wind"><i class="him"></i></div></div></div>';
  document.body.appendChild(box);
  const knob = box.querySelector('.knob') as HTMLElement;
  const hint = box.querySelector('.hint') as HTMLElement;
  const title = box.querySelector('.title') as HTMLElement;
  const pop = box.querySelector('.pop') as HTMLElement;
  const me = box.querySelector('.me') as HTMLElement;
  const him = box.querySelector('.him') as HTMLElement;
  const ring = document.createElement('div');
  ring.className = 'beach-claim';
  document.body.appendChild(ring);
  let lastCue = '';
  let lastPop = '';
  return {
    shove(v) {
      box.classList.toggle('show', v !== null);
      if (v === null) return;
      title.textContent = `Head to head: the ${v.name} male`;
      knob.style.left = `${(50 + 50 * Math.max(-1, Math.min(1, v.push))).toFixed(1)}%`;
      me.style.width = `${Math.round(100 * v.wind)}%`;
      him.style.width = `${Math.round(100 * v.his)}%`;
      const cue = v.dazed ? 'dazed' : v.phase;
      if (cue !== lastCue) {
        lastCue = cue;
        hint.className = `hint ${cue}`;
        hint.textContent = CUES[cue];
      }
      const p = v.hit ?? '';
      if (p !== lastPop) {
        lastPop = p;
        pop.classList.toggle('show', !!p);
        pop.classList.toggle('clash', p === 'clash');
        if (p) pop.textContent = POPS[p];
      }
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
