/**
 * The beach's own bit of screen, beside the run's (`createDunesHud`): a ring that fills while the
 * lizard is up on a rock's top with its male off it, and empties the moment it isn't. Nothing else:
 * a face-off is bodies, read from the bodies (the user's ask 2026-12-21).
 */
export interface BeachHud {
  /** How far through winning (or holding) a rock (0 to 1), or null. */
  claim(t: number | null): void;
  /** It lunged hungry, so weakly: a small tag over the lizard that drifts up and fades. */
  hungry(): void;
}

const CSS = `
.beach-claim{position:fixed;left:50%;top:40%;transform:translate(-50%,-50%);width:54px;height:54px;border-radius:50%;pointer-events:none;
  opacity:0;transition:opacity .2s}
.beach-claim.show{opacity:1}
.beach-hungry{position:fixed;left:50%;top:44%;display:flex;align-items:center;gap:7px;padding:5px 12px 5px 8px;border-radius:99px;
  background:#2f3a2acc;color:#fff;font:600 14px system-ui,sans-serif;pointer-events:none;opacity:0;transform:translate(-50%,-50%)}
.beach-hungry.show{animation:beach-hungry 1.3s ease-out}
.beach-hungry svg{width:18px;height:18px;display:block}
@keyframes beach-hungry{0%{opacity:0;transform:translate(-50%,-20%) scale(.85)}12%{opacity:1;transform:translate(-50%,-50%) scale(1)}
  65%{opacity:1}100%{opacity:0;transform:translate(-50%,-130%)}}
`;

export function createBeachHud(): BeachHud {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const ring = document.createElement('div');
  ring.className = 'beach-claim';
  document.body.appendChild(ring);
  // A sprig of algae, in the food bar's green.
  const hungry = document.createElement('div');
  hungry.className = 'beach-hungry';
  hungry.innerHTML =
    '<svg viewBox="0 0 20 20" fill="none" stroke="#8fd06a" stroke-width="2.4" stroke-linecap="round">' +
    '<path d="M10 18C10 13 9 9 10 3M10 14C7 13 5 11 4.500 7M10 12C13 11 15 9 15.500 5"/></svg>Hungry';
  document.body.appendChild(hungry);
  hungry.addEventListener('animationend', () => hungry.classList.remove('show'));
  return {
    hungry() {
      hungry.classList.remove('show');
      void hungry.offsetWidth;
      hungry.classList.add('show');
    },
    claim(t) {
      ring.classList.toggle('show', t !== null);
      if (t === null) return;
      const deg = Math.round(360 * Math.min(1, t));
      ring.style.background = `conic-gradient(#e8b84a ${deg}deg, #fff8 ${deg}deg)`;
      ring.style.mask = ring.style.webkitMask = 'radial-gradient(circle, transparent 18px, #000 19px)';
    },
  };
}
