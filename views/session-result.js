// The just-ended session when it was not a clean run: what it scored, and the way to its report.
import { sessionPausedMs } from '../session-metrics.js';
import { announce, cloneTemplate, setText } from '../ui.js';
import { onPlainClick, plural } from './session-parts.js';
import { summarize } from './session-complete.js';

const MIN = 60_000;

export function render(ctx, { session }) {
  const el = cloneTemplate('view-session-result');
  const { percent, drifts } = summarize(session);
  const spent = Math.max(0, (session.endTime - session.startTime - sessionPausedMs(session)) || 0);
  const budget = session.timeBudget > 0 ? session.timeBudget : null;
  const over = budget ? Math.max(0, Math.ceil(spent / MIN - budget)) : 0;
  const minutes = over ? budget + over : Math.floor(spent / MIN);

  let timing = '';
  if (budget) timing = over ? ` ${plural(over, 'minute')} over budget` : ' within budget';
  const summary = `Session finished${timing} with ${drifts ? plural(drifts, 'drift') : 'no drift'}.`;

  setText(el, '#result-badge', over ? 'Session complete · Over budget' : 'Session complete');
  setText(el, '#result-time', budget ? `${minutes}m / ${budget}m` : `${minutes}m`);
  setText(el, '#result-intent', session.intent || 'Untitled session');
  setText(el, '#result-summary', summary);
  setText(el, '#result-percent', `${percent}%`);
  setText(el, '#result-drifts', String(drifts));
  if (!over) {
    setText(el, '#result-budget-label', 'Budget');
    setText(el, '#result-budget', budget ? 'On time' : 'None');
  } else setText(el, '#result-budget', `+${over}m`);
  if (session.id) el.querySelector('#result-report-link').setAttribute('href', `history.html?session=${encodeURIComponent(session.id)}`);
  onPlainClick(el.querySelector('#result-new-link'), () => ctx.show('declare'));
  announce(`${summary} ${percent}% on intent.`);
  return { el };
}
