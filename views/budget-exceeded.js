import { announce, cloneTemplate, formatClock } from '../ui.js';
import {
  CELL, CELL_COUNT, endSession, onPlainClick, renderCells, screenFor, sessionNumbers, setIntent, showProblem,
} from './session-parts.js';

const GRACE_MINUTES = 10;

export function render(ctx, data) {
  const root = cloneTemplate('view-budget-exceeded');
  const find = (id) => root.querySelector(`#${id}`);
  let session = data.session;
  let grace = 'none'; // none | asking | active

  function draw() {
    const { elapsed, budget, remaining } = sessionNumbers(session);
    const over = remaining <= 0;
    const total = Math.max(elapsed, budget);
    const share = (over ? budget : elapsed) / total;
    find('overrun-tag').textContent = over ? 'Budget exceeded' : 'Grace active';
    find('overrun-timer').textContent = over ? `+${formatClock(-remaining)}` : formatClock(remaining);
    find('budget-bar').style.width = `${(share * 100).toFixed(1)}%`;
    find('overrun-bar').style.width = `${((1 - share) * 100).toFixed(1)}%`;
    find('overrun-budget').textContent = `${formatClock(budget)} budget`;
    find('overrun-total').textContent = `${formatClock(elapsed)} total`;
    // Each cell is a thirtieth of the time shown; red is time past the budget.
    const split = over ? Math.min(CELL_COUNT - 1, Math.round(share * CELL_COUNT)) : Math.floor(share * CELL_COUNT);
    renderCells(find('overrun-density'), Array.from({ length: CELL_COUNT }, (_, i) => {
      if (i < split) return CELL.focused;
      return over ? CELL.drift : CELL.remaining;
    }));
    find('overrun-msg').textContent = over
      ? `You gave yourself ${session.timeBudget} minutes and they're up. Take a little more, or wrap up and see how it went.`
      : `${GRACE_MINUTES}-minute grace window armed. Return to your active session.`;
    find('grace-btn').hidden = !over;
    find('grace-return-link').hidden = over;
    find('grace-return-link').children[0].textContent = `${formatClock(Math.max(0, remaining))} grace active · Return to session →`;
    ctx.setBadge(over ? 'Overrun' : null);
  }

  const graceBtn = find('grace-btn');
  graceBtn.addEventListener('click', () => {
    if (graceBtn.disabled) return;
    graceBtn.disabled = true;
    grace = 'asking'; // the storage event can arrive before the reply
    showProblem(root, '');
    ctx.mutate({ type: 'EXTEND_SESSION', sessionId: session.id, minutes: GRACE_MINUTES }, (response) => {
      graceBtn.disabled = false;
      grace = 'active';
      if (response.session?.isActive) ctx.route(response.session);
      find('grace-return-link').focus();
      announce(find('overrun-msg').textContent);
    }, (error) => {
      graceBtn.disabled = false;
      grace = 'none';
      showProblem(root, `Could not extend the budget. ${error.message}`);
    });
  });
  onPlainClick(find('grace-return-link'), () => ctx.openSession());
  const wrapUp = find('wrap-up-btn');
  wrapUp.addEventListener('click', () => endSession(root, ctx, session, wrapUp));

  setIntent(find('session-intent'), session.intent);
  draw();
  const timer = setInterval(draw, 1000);

  return {
    el: root,
    destroy() { clearInterval(timer); },
    update(next) {
      const screen = screenFor(next);
      // Extended somewhere else: go straight back. Extended here: show the grace window first.
      if (screen === 'paused' || (screen === 'active' && grace === 'none')) return false;
      if (screen === 'budget-exceeded' && grace === 'active') grace = 'none';
      if (next.intent !== session.intent) setIntent(find('session-intent'), next.intent);
      session = next;
      draw();
      return true;
    },
  };
}
