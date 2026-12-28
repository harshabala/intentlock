import { announce, cloneTemplate, closeDialog, formatClock, openDialog } from '../ui.js';
import {
  RING_LENGTH, bindEndDialog, densityCells, densityTip, onSpace, overrideCount, plural, renderCells,
  screenFor, sessionNumbers, setIntent, setRingClock, showProblem,
} from './session-parts.js';

const TRACKING_OFF = 'Tracking is off, so drift will not lock pages. Turn it on in Settings.';

export function render(ctx, data) {
  const root = cloneTemplate('view-active');
  const find = (id) => root.querySelector(`#${id}`);
  let session = data.session;

  setIntent(find('session-intent'), session.intent);
  if (!ctx.isTracking()) find('next-step').textContent = TRACKING_OFF;

  function draw() {
    const { elapsed, budget, remaining } = sessionNumbers(session);
    const hasBudget = budget !== null;
    const percent = hasBudget ? Math.min(100, (elapsed / budget) * 100) : 0;
    // Without a budget there is nothing to count down: show time spent, and no arc or meter.
    find('countdown-label').textContent = hasBudget ? 'Remaining' : 'Elapsed';
    setRingClock(find('countdown-readout'), hasBudget ? remaining : elapsed);
    find('session-meter').hidden = !hasBudget;
    find('elapsed-bar').style.width = `${percent.toFixed(1)}%`;
    find('remaining-bar').style.width = `${(100 - percent).toFixed(1)}%`;
    find('session-arc').setAttribute('stroke-dashoffset', (RING_LENGTH * (1 - percent / 100)).toFixed(1));
    find('elapsed-readout').textContent = hasBudget ? `${formatClock(elapsed)} elapsed` : 'Open session';
    find('budget-label').textContent = hasBudget ? `${formatClock(budget)} budget` : 'No budget';
    renderCells(find('session-density'), densityCells(session));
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
    showProblem(root, '');
    ctx.mutate({ type: 'PAUSE_SESSION', sessionId: session.id, paused: true }, (response) => {
      if (response.session?.isActive) ctx.route(response.session);
    }, (error) => {
      confirmPause.disabled = false;
      closeDialog(pauseModal);
      showProblem(root, error.message);
    });
  });

  const testLock = find('test-lock-btn');
  testLock.addEventListener('click', () => {
    if (testLock.disabled) return;
    testLock.disabled = true;
    ctx.testLock((problem) => {
      testLock.disabled = false;
      if (problem) {
        ctx.show('session-empty', { session, error: problem });
        return;
      }
      const done = 'The test lock is showing on your web tab.';
      find('next-step').textContent = done;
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
