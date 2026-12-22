/**
 * Passing notes (a goal ticked, a safe point reached, "Ashore", "A bridge!"): small cards stacked in
 * the top-right corner that fade after a few seconds, so the middle of the screen stays clear for
 * the warnings (Freeze!, Charge!) and what they warn of. The end screens keep the middle.
 */
const CSS = `
.notes{position:fixed;right:16px;top:52px;display:flex;flex-direction:column;align-items:flex-end;gap:6px;pointer-events:none;z-index:5}
.note{max-width:280px;padding:7px 12px;border-radius:10px;background:#fffe;box-shadow:0 3px 12px #0002;
  font:600 15px system-ui,sans-serif;color:#2f3a2a;text-align:right;animation:note 3.2s ease-out forwards}
.note small{display:block;margin-top:1px;font:500 12.5px/1.3 system-ui,sans-serif;color:#5a6a50}
.note .kicker{margin:0 0 1px;font:600 11px system-ui,sans-serif;text-transform:uppercase;letter-spacing:.08em;color:#3a8a3a}
@keyframes note{0%{opacity:0;transform:translateX(12px)}8%{opacity:1;transform:none}82%{opacity:1}100%{opacity:0}}
`;

let column: HTMLElement | null = null;

function notes(): HTMLElement {
  if (column) return column;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  column = document.createElement('div');
  column.className = 'notes';
  document.body.appendChild(column);
  return column;
}

/** Show a passing note: a title, an optional line of detail and an optional kicker over it; `cls` adds classes. */
export function note(title: string, detail = '', { kicker = '', cls = '' } = {}): HTMLElement {
  const el = document.createElement('div');
  el.className = `note${cls ? ` ${cls}` : ''}`;
  if (kicker) el.append(Object.assign(document.createElement('div'), { className: 'kicker', textContent: kicker }));
  el.append(title);
  if (detail) el.append(Object.assign(document.createElement('small'), { textContent: detail }));
  const list = notes();
  list.appendChild(el);
  // Never more than three at once: the oldest goes.
  while (list.children.length > 3) list.firstElementChild!.remove();
  el.addEventListener('animationend', () => el.remove());
  return el;
}
