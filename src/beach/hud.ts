/**
 * The beach's own bit of screen, beside the run's (`createDunesHud`): a ring that fills while the
 * lizard is up on a rock's top with its male off it, and empties the moment it isn't. Nothing else:
 * a face-off is bodies, read from the bodies (the user's ask 2026-12-21).
 */
export interface BeachHud {
  /** How far through winning (or holding) a rock (0 to 1), or null. */
  claim(t: number | null): void;
}

const CSS = `
.beach-claim{position:fixed;left:50%;top:40%;transform:translate(-50%,-50%);width:54px;height:54px;border-radius:50%;pointer-events:none;
  opacity:0;transition:opacity .2s}
.beach-claim.show{opacity:1}
`;

export function createBeachHud(): BeachHud {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const ring = document.createElement('div');
  ring.className = 'beach-claim';
  document.body.appendChild(ring);
  return {
    claim(t) {
      ring.classList.toggle('show', t !== null);
      if (t === null) return;
      const deg = Math.round(360 * Math.min(1, t));
      ring.style.background = `conic-gradient(#e8b84a ${deg}deg, #fff8 ${deg}deg)`;
      ring.style.mask = ring.style.webkitMask = 'radial-gradient(circle, transparent 18px, #000 19px)';
    },
  };
}
