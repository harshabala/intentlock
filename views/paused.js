import { isSessionPaused } from '../session-metrics.js';
import { announce, cloneTemplate, formatClock } from '../ui.js';
import {
  CELL, RING_LENGTH, bindEndDialog, densityCells, densityScale, onPlainClick, onSpace, plural, renderCells, scaleCaption, screenFor,
  sessionNumbers, setIntent, setRingClock, showProblem,
} from './session-parts.js';

const SIGNAL = '#FF2A00';

// Resuming here keeps the screen, as in the design: it shows the running timer and a way to the active screen.
export function render(ctx, data) {
  const root = cloneTemplate('view-paused');
  const find = (id) => root.querySelector(`#${id}`);
  let session = data.session;
  let shownPaused = null;

  function drawState(paused) {
    if (paused === shownPaused) return;
    if (shownPaused !== null) announce(paused ? 'Session paused.' : 'Session resumed. Timer is running.');
    shownPaused = paused;
    find('resume-banner').hidden = paused;
    find('hold-note').hidden = !paused;
    find('paused-headline').textContent = paused ? 'Session paused.' : 'Session resumed.';
    find('paused-badge').textContent = paused ? 'Session paused // Hold' : 'Locked in // Running';
    find('paused-state-label').textContent = paused ? 'Hold' : 'Active';
    find('paused-bars').hidden = !paused;
    find('paused-dot').hidden = paused;
    find('paused-state-pill').classList.toggle('border-signal', paused);
    find('paused-state-pill').classList.toggle('border-light-outline', !paused);
    find('paused-hold-tick').setAttribute('stroke', paused ? SIGNAL : 'currentColor');
    find('paused-hold-cursor').hidden = !paused;
    find('paused-orbit').setAttribute('stroke', paused ? 'currentColor' : SIGNAL);
    find('paused-orbit').setAttribute('opacity', paused ? '0.4' : '1');
    find('resume-icon').classList.toggle('ph-play', paused);
    find('resume-icon').classList.toggle('ph-pause', !paused);
    find('resume-btn').children[1].textContent = paused ? 'Resume session' : 'Pause session';
    find('end-paused-title').textContent = paused ? 'End paused session?' : 'End session?';
  }

  function draw() {
    const { elapsed, budget, remaining } = sessionNumbers(session);
    const hasBudget = budget !== null;
    const percent = hasBudget ? Math.min(100, (elapsed / budget) * 100) : 0;
    const paused = isSessionPaused(session);
    const over = hasBudget && remaining < 0;
    drawState(paused);
    if (paused) {
      let badge = 'Session paused // Hold';
      if (over) badge = 'Paused · Over budget';
      else if (!hasBudget) badge = 'Paused · No budget';
      find('paused-badge').textContent = badge;
    }
    find('paused-state-label').textContent = over ? 'Over by' : paused ? 'Hold' : 'Active';
    setRingClock(find('paused-readout'), hasBudget ? Math.abs(remaining) : elapsed);
    find('paused-meter').hidden = !hasBudget;
    find('paused-elapsed-bar').style.width = `${percent.toFixed(1)}%`;
    find('paused-remaining-bar').style.width = `${(100 - percent).toFixed(1)}%`;
    find('paused-arc').setAttribute('stroke-dashoffset', (RING_LENGTH * (1 - percent / 100)).toFixed(1));
    find('paused-elapsed-readout').textContent = over ? `${formatClock(budget)} budget` : hasBudget ? `${formatClock(elapsed)} elapsed` : 'Open session';
    find('paused-budget-readout').textContent = over ? `Over by ${formatClock(-remaining)}` : hasBudget ? `${formatClock(budget)} budget` : 'No budget';
    renderCells(find('paused-density'), densityCells(session, {
      current: shownPaused ? CELL.held : CELL.current,
      remaining: CELL.open,
    }));
    const scale = densityScale(session);
    find('paused-scale').textContent = scaleCaption(scale.cells, scale.minutesPerCell);
    // Only a budget can be extended.
    find('extend-btn').hidden = !hasBudget;
    find('end-btn').classList.toggle('sm:col-span-2', !hasBudget);
  }

  bindEndDialog(root, ctx, () => session, () => {
    const { elapsed, remaining } = sessionNumbers(session);
    const spent = `${plural(Math.floor(elapsed / 60000), 'minute')} elapsed`;
    if (remaining === null) return `${spent} · no time budget.`;
    return `${spent} · ${formatClock(Math.abs(remaining))} ${remaining < 0 ? 'over budget' : 'unused'}.`;
  });

  function act(button, message) {
    if (button.disabled) return;
    button.disabled = true;
    showProblem(root, '');
    ctx.mutate({ ...message, sessionId: session.id }, (response) => {
      button.disabled = false;
      if (response.session?.isActive) ctx.route(response.session);
    }, (error) => {
      button.disabled = false;
      showProblem(root, `${message.type === 'EXTEND_SESSION' ? 'Could not extend the budget.' : 'Could not resume the timer.'} ${error.message}`);
    });
  }

  const resume = find('resume-btn');
  const toggle = () => act(resume, { type: 'PAUSE_SESSION', paused: !isSessionPaused(session) });
  resume.addEventListener('click', toggle);
  const extend = find('extend-btn');
  extend.addEventListener('click', () => act(extend, { type: 'EXTEND_SESSION', minutes: 5 }));
  onPlainClick(find('open-active'), () => ctx.openSession());

  setIntent(find('paused-intent'), session.intent);
  const stopSpace = onSpace(toggle);
  draw();
  const timer = setInterval(() => {
    if (isSessionPaused(session)) return;
    if (screenFor(session) === 'budget-exceeded') ctx.route(session);
    else draw();
  }, 1000);

  return {
    el: root,
    destroy() {
      clearInterval(timer);
      stopSpace();
    },
    update(next) {
      if (screenFor(next) === 'budget-exceeded') return false;
      if (next.intent !== session.intent) setIntent(find('paused-intent'), next.intent);
      session = next;
      draw();
      return true;
    },
  };
}
