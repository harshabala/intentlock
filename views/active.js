import { announce, cloneTemplate, closeDialog, formatClock, openDialog } from '../ui.js';
import {
  CELL, RING_LENGTH, bindEndDialog, densityCells, densityScale, densityTip, isWaiting, lockedHost, onSpace, overrideCount, plural,
  renderCells, scaleCaption, screenFor, sessionNumbers, setIntent, setRingClock, showProblem,
} from './session-parts.js';

const TRACKING_OFF = 'Tracking is turned off, so drift will not lock pages. Turn it on in Settings.';

export function render(ctx, data) {
  const root = cloneTemplate('view-active');
  const find = (id) => root.querySelector(`#${id}`);
  let session = data.session;

  setIntent(find('session-intent'), session.intent);

  function problem(message) {
    showProblem(root, message);
    draw();
  }

  function setResult(message) {
    const result = find('view-result');
    result.children[1].textContent = message;
    result.hidden = !message;
  }

  function drawStatus(waiting) {
    const tracking = ctx.isTracking();
    const failed = !find('view-problem').hidden;
    let label = 'Locked in';
    if (failed) label = 'Action failed';
    else if (waiting) label = 'Waiting · Page locked';
    else if (!tracking) label = 'Tracking turned off';
    const badge = find('status-badge');
    if (badge.textContent !== label) badge.textContent = label;
    badge.classList.toggle('text-light-on-surface', waiting);
    badge.classList.toggle('text-light-on-surface-variant', !waiting);
    for (const name of ['px-sm', 'py-xs', 'bg-light-surface', 'border', 'border-signal', 'rounded-sm']) find('status-pill').classList.toggle(name, waiting);
    const dot = find('status-dot');
    const off = !tracking && !failed && !waiting;
    dot.classList.toggle('rounded-full', !waiting);
    dot.classList.toggle('bg-signal', !off);
    dot.classList.toggle('bg-light-on-surface-variant', off);
    dot.classList.toggle('signal-pulse', !off && !failed);

    find('wait-note').hidden = !waiting;
    find('next-step').hidden = waiting;
    find('test-lock-btn').hidden = waiting;
    find('session-orbit').classList.toggle('vv-orbit-spin', !waiting);
    if (!tracking) find('next-step').textContent = TRACKING_OFF;
    else if (find('next-step').textContent === TRACKING_OFF) find('next-step').textContent = nextStep;
    find('next-step').classList.toggle('border', !tracking);
    for (const name of ['w-full', 'p-sm', 'bg-light-surface-container-low', 'border-signal', 'rounded-sm']) find('next-step').classList.toggle(name, !tracking);
  }

  const nextStep = find('next-step').textContent.trim();

  function draw() {
    const { elapsed, budget, remaining } = sessionNumbers(session);
    const hasBudget = budget !== null;
    const percent = hasBudget ? Math.min(100, (elapsed / budget) * 100) : 0;
    // Without a budget there is nothing to count down: show time spent, and no arc or meter.
    const waiting = isWaiting(session);
    drawStatus(waiting);
    find('countdown-label').textContent = waiting ? 'Waiting' : hasBudget ? 'Remaining' : 'Elapsed';
    if (waiting) {
      find('wait-what').textContent = hasBudget ? 'Time budget' : 'The timer';
      find('wait-host').textContent = lockedHost(ctx.locks(), session.id) || 'a page';
    }
    setRingClock(find('countdown-readout'), hasBudget ? remaining : elapsed);
    find('session-meter').hidden = !hasBudget;
    find('elapsed-bar').style.width = `${percent.toFixed(1)}%`;
    find('remaining-bar').style.width = `${(100 - percent).toFixed(1)}%`;
    find('session-arc').setAttribute('stroke-dashoffset', (RING_LENGTH * (1 - percent / 100)).toFixed(1));
    find('elapsed-readout').textContent = hasBudget ? `${formatClock(elapsed)} elapsed` : 'Open session';
    find('budget-label').textContent = hasBudget ? `${formatClock(budget)} budget` : 'No budget';
    renderCells(find('session-density'), densityCells(session, waiting ? { current: CELL.waiting } : {}));
    const scale = densityScale(session);
    find('density-scale').textContent = scaleCaption(scale.cells, scale.minutesPerCell);
    find('density-tip').textContent = densityTip(session);
  }

  const endSummary = () => {
    const minutes = Math.floor(sessionNumbers(session).elapsed / 60000);
    return `${plural(minutes, 'minute')} elapsed · ${plural(overrideCount(session), 'override')}.`;
  };
  bindEndDialog(root, ctx, () => session, endSummary);

  // Pausing stops the timer, the budget and drift checks until resumed.
  const pauseModal = find('pause-modal');
  function askToPause() {
    const { remaining } = sessionNumbers(session);
    find('pause-summary').textContent = remaining === null
      ? 'Your timer will freeze and drift checks will stop until you resume.'
      : `${formatClock(remaining)} remaining will freeze and drift checks will stop until you resume.`;
    openDialog(pauseModal);
  }
  find('pause-btn').addEventListener('click', askToPause);
  const confirmPause = find('confirm-pause');
  confirmPause.addEventListener('click', () => {
    if (confirmPause.disabled) return;
    confirmPause.disabled = true;
    problem('');
    ctx.mutate({ type: 'PAUSE_SESSION', sessionId: session.id, paused: true }, (response) => {
      if (response.session?.isActive) ctx.route(response.session);
    }, (error) => {
      confirmPause.disabled = false;
      closeDialog(pauseModal);
      problem(`Could not pause the timer. ${error.message}`);
    });
  });

  const testLock = find('test-lock-btn');
  testLock.addEventListener('click', () => {
    if (testLock.disabled) return;
    testLock.disabled = true;
    setResult('');
    ctx.testLock((failure) => {
      testLock.disabled = false;
      if (failure) {
        ctx.show('session-empty', { session, error: failure });
        return;
      }
      const done = 'Lock shown: the test lock is showing on your web tab.';
      setResult(done);
      announce(done);
    });
  });

  const stopSpace = onSpace(askToPause);
  draw();
  const timer = setInterval(() => {
    if (screenFor(session) === 'active') draw();
    else ctx.route(session);
  }, 1000);

  return {
    el: root,
    destroy() {
      clearInterval(timer);
      stopSpace();
    },
    // True while this screen still fits the session.
    update(next) {
      if (screenFor(next) !== 'active') return false;
      if (next.intent !== session.intent) setIntent(find('session-intent'), next.intent);
      session = next;
      draw();
      return true;
    },
  };
}
