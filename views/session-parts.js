// Shared by the session screens: the numbers, the density strip, the end dialog and the problem line.
import { activeElapsedMs, isSessionPaused } from '../session-metrics.js';
import { closeDialog, formatClock, isModalOpen, isTyping, openDialog } from '../ui.js';

export const CELL_COUNT = 30;
export const RING_LENGTH = 465;

export const CELL = {
  focused: 'bg-light-primary',
  unsure: 'cell-unsure border border-light-outline-variant',
  drift: 'bg-signal',
  current: 'bg-light-surface-container border border-light-outline signal-pulse',
  held: 'bg-light-surface-container border border-light-outline pause-hold-blink',
  waiting: 'bg-light-surface-container border border-light-outline',
  remaining: 'bg-light-surface-container border border-light-outline-variant',
  open: 'bg-light-surface border border-light-outline-variant',
};

// Whole seconds, so elapsed and remaining always add up to the budget on screen.
export function sessionNumbers(session) {
  const elapsed = Math.floor(activeElapsedMs(session) / 1000) * 1000;
  const budget = Number.isFinite(session.timeBudget) && session.timeBudget > 0 ? session.timeBudget * 60000 : null;
  return { elapsed, budget, remaining: budget === null ? null : budget - elapsed };
}

// A lock on the tab in front stops the clock. A pause the person chose is not waiting.
export function isWaiting(session) {
  return Number.isFinite(session?.lockedAt) && !isSessionPaused(session);
}

export function lockedHost(states, sessionId) {
  const [lock] = Object.values(states || {})
    .filter((state) => state && state.sessionId === sessionId && state.kind !== 'budget')
    .sort((a, b) => Number(b.displayed === true) - Number(a.displayed === true) || (b.timestamp || 0) - (a.timestamp || 0));
  try {
    const { protocol, hostname } = new URL(lock.originalUrl);
    return /^https?:$/.test(protocol) ? hostname.replace(/^www\./, '').toLowerCase() : null;
  } catch {
    return null;
  }
}

// The most common kind among the recorded minutes a cell covers; a tie goes to drift, then unsure.
export function focusLetter(minutes, from, to) {
  const start = Math.floor(from);
  const slice = String(minutes || '').slice(start, Math.max(start + 1, Math.floor(to)));
  const count = (letter) => slice.split(letter).length - 1;
  const best = ['d', 'l', 'a'].reduce((a, b) => (count(b) > count(a) ? b : a));
  return count(best) > 0 ? best : null;
}

export function scaleCaption(cells, perCell) {
  const size = Number.isInteger(perCell) ? perCell : perCell.toFixed(1);
  return `${cells} cells · 1 cell = ${size}m${perCell > 1 ? ' (scaled)' : ''}`;
}

export function screenFor(session) {
  if (isSessionPaused(session)) return 'paused';
  const { remaining } = sessionNumbers(session);
  return remaining !== null && remaining <= 0 ? 'budget-exceeded' : 'active';
}

export function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export function overrideCount(session) {
  if (Number.isFinite(session.metrics?.overrideCount)) return session.metrics.overrideCount;
  if (Number.isFinite(session.overrideCount)) return session.overrideCount;
  if (Array.isArray(session.overrides)) return session.overrides.length;
  return (Array.isArray(session.events) ? session.events : []).filter((e) => e?.actionType === 'OVERRIDE').length;
}

// A long intent steps down one size so the timer stays on screen.
export function setIntent(el, intent) {
  const text = String(intent ?? '');
  el.textContent = text;
  el.classList.add('[overflow-wrap:anywhere]');
  if (text.length > 80 && el.classList.contains('text-headline-lg')) {
    el.classList.remove('text-headline-lg');
    el.classList.add('text-headline-md');
  }
}

// Clocks with hours are too wide for the ring at display size.
export function setRingClock(el, ms, prefix = '') {
  const text = prefix + formatClock(ms);
  el.textContent = text;
  el.classList.toggle('text-display-lg', text.length <= 5);
  el.classList.toggle('text-headline-lg', text.length > 5);
}

// Repaint in place, so a cell that has not changed keeps its animation.
export function renderCells(host, classes) {
  while (host.children.length > classes.length) host.children[host.children.length - 1].remove();
  while (host.children.length < classes.length) host.appendChild(document.createElement('span'));
  classes.forEach((name, i) => {
    const className = `h-2.5 rounded-[1px] ${name}`;
    if (host.children[i].className !== className) host.children[i].className = className;
  });
}

// One cell per minute up to 30 minutes. Longer sessions share 30 cells evenly.
export function densityScale(session) {
  const { elapsed, budget } = sessionNumbers(session);
  if (budget === null) return { cells: CELL_COUNT, minutesPerCell: Math.ceil((Math.floor(elapsed / 60000) + 1) / CELL_COUNT) };
  const minutes = Math.max(budget, elapsed) / 60000;
  return minutes <= CELL_COUNT ? { cells: Math.ceil(minutes), minutesPerCell: 1 } : { cells: CELL_COUNT, minutesPerCell: minutes / CELL_COUNT };
}

const LETTER_CELLS = { a: CELL.focused, l: CELL.unsure, d: CELL.drift };

export function densityCells(session, { current = CELL.current, remaining = CELL.remaining } = {}) {
  const { cells, minutesPerCell } = densityScale(session);
  const now = Math.floor(sessionNumbers(session).elapsed / 60000 / minutesPerCell);
  const minutes = typeof session.metrics?.minutes === 'string' ? session.metrics.minutes : '';
  return Array.from({ length: cells }, (_, i) => {
    if (i === now) return current;
    if (i > now) return remaining;
    // A minute with nothing recorded is left empty rather than called aligned.
    return LETTER_CELLS[focusLetter(minutes, i * minutesPerCell, (i + 1) * minutesPerCell)] || remaining;
  });
}

export function densityTip(session) {
  const { minutesPerCell } = densityScale(session);
  const size = Number.isInteger(minutesPerCell) ? plural(minutesPerCell, 'minute') : `about ${minutesPerCell.toFixed(1)} minutes`;
  return `Each cell represents ${size} of your ${session.timeBudget > 0 ? 'budget' : 'session'}: solid is aligned, dotted is unsure, red is drift, outlined is now.`;
}

export function showProblem(root, message) {
  const el = root.querySelector('#view-problem');
  el.children[1].textContent = message || '';
  el.hidden = !message;
}

// Plain clicks stay in this page; a modified click still opens the link's address.
export function onPlainClick(link, action) {
  link.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    action();
  });
}

// Space acts on the timer unless a control or a dialog has the key. Returns the clean-up.
export function onSpace(action) {
  const listener = (e) => {
    if ((e.code !== 'Space' && e.key !== ' ') || e.repeat || isModalOpen() || isTyping(e.target)) return;
    e.preventDefault();
    action();
  };
  document.addEventListener('keydown', listener);
  return () => document.removeEventListener('keydown', listener);
}

export function endSession(root, ctx, session, button) {
  if (button.disabled) return;
  button.disabled = true;
  showProblem(root, '');
  ctx.mutate({ type: 'END_ACTIVE_SESSION', sessionId: session.id }, (response) => {
    if (!response.session) throw new Error('The session could not be ended.');
    ctx.sessionEnded(response.session);
  }, (error) => {
    button.disabled = false;
    const modal = root.querySelector('#end-modal');
    if (modal) closeDialog(modal);
    showProblem(root, `Could not end the session. ${error.message}`);
  });
}

export function bindEndDialog(root, ctx, getSession, summary) {
  const modal = root.querySelector('#end-modal');
  root.querySelector('#end-btn').addEventListener('click', () => {
    root.querySelector('#end-summary').textContent = summary();
    openDialog(modal);
  });
  const confirm = root.querySelector('#confirm-end');
  confirm.addEventListener('click', () => endSession(root, ctx, getSession(), confirm));
}
