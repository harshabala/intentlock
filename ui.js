// ui.js — small DOM helpers shared by the extension pages.

export function icon(name) {
  const el = document.createElement('i');
  el.className = `ph ph-${name}`;
  el.setAttribute('aria-hidden', 'true');
  return el;
}

// The label sits in its own element, so a button can change its words without losing its icon.
export function iconButton(label, iconName, className = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  const text = document.createElement('span');
  text.className = 'btn-label';
  text.textContent = label;
  button.append(icon(iconName), text);
  return button;
}

export function setLabel(button, label) {
  const text = button.querySelector('.btn-label');
  if (text) text.textContent = label;
  else button.textContent = label;
}

// A short statement is set large; a long one steps down so it still fits above the line.
export function statementSize(text) {
  const length = String(text || '').trim().length;
  if (length <= 44) return 'l';
  return length <= 110 ? 'm' : 's';
}

export function statement(text, className = '') {
  const el = document.createElement('p');
  el.className = `intent-statement ${className}`.trim();
  el.setAttribute('data-size', statementSize(text));
  el.textContent = text || '—';
  return el;
}

// The signature: one line. `fill` (0–1) is the solid part, `hatch` the part spent off the intent.
export function drawLine(line, { fill = 0, hatch = 0, state = '' } = {}) {
  const clamp = (value) => Math.min(1, Math.max(0, value || 0));
  line.style.setProperty('--fill', String(clamp(fill)));
  line.style.setProperty('--hatch-size', String(clamp(hatch)));
  line.setAttribute('data-state', state);
}

export function createLine(options) {
  const line = document.createElement('div');
  line.className = 'line';
  line.setAttribute('aria-hidden', 'true');
  for (const part of ['line-fill', 'line-hatch']) {
    const el = document.createElement('span');
    el.className = part;
    line.appendChild(el);
  }
  drawLine(line, options);
  return line;
}

// Swap one screen for the next. Elements that share a view-transition-name (the statement, the line)
// travel between the two; everything else cross-fades. A newer screen always wins over a pending one.
let screenToken = 0;

export function cancelPendingScreen() {
  screenToken += 1;
}

export function showScreen(render, { morph = true } = {}) {
  const token = ++screenToken;
  const still = !morph
    || typeof document.startViewTransition !== 'function'
    || document.visibilityState === 'hidden'
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still) {
    render();
    return;
  }
  const transition = document.startViewTransition(() => {
    if (token === screenToken) render();
  });
  // A skipped transition still renders; only its animation is dropped.
  transition.ready.catch(() => {});
}

// One session as one line, for lists of sessions.
export function sessionLine(session) {
  const ratio = session.onIntentRatio;
  return typeof ratio === 'number' ? createLine({ fill: ratio, hatch: 1 - ratio }) : createLine();
}
