import './theme.js';
import { summarizeWeek, PRIVACY_COPY } from './session-metrics.js';
import { sanitizeSessionHistory } from './privacy-utils.js';
import { createLine, sessionLine } from './ui.js';

let privacyRevision = 0;
chrome.runtime.onMessage.addListener(message => {
  if (message?.type === 'DATA_DELETION_STARTED' || message?.type === 'DATA_DELETED') {
    privacyRevision++;
    const summary = document.getElementById('week-summary');
    if (summary) summary.textContent = '';
  }
});

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function createSessionRow(session) {
  const row = document.createElement('div');
  row.className = 'site-row';
  const name = document.createElement('span');
  name.className = 'history-intent';
  name.textContent = session.intent;
  const value = document.createElement('span');
  value.className = 'site-time';
  value.textContent = typeof session.onIntentRatio === 'number'
    ? `${Math.round(session.onIntentRatio * 100)}%`
    : 'Not scored';
  row.append(name, value, sessionLine(session));
  return row;
}

document.addEventListener('DOMContentLoaded', () => {
  const weekGlance = document.getElementById('week-summary');
  if (!weekGlance) return;

  const revision = privacyRevision;
  chrome.storage.local.get(['sessionHistory', 'privacyMutationState'], (result) => {
    if (revision !== privacyRevision || result.privacyMutationState?.deleting) return;
    weekGlance.textContent = '';

    if (chrome.runtime.lastError) {
      const errP = document.createElement('p');
      errP.className = 'no-session';
      errP.setAttribute('role', 'alert');
      errP.textContent = chrome.runtime.lastError.message
        ? `Could not load stats. ${chrome.runtime.lastError.message}`
        : 'Could not load stats.';
      weekGlance.appendChild(errP);
      return;
    }

    const rawHistory = Array.isArray(result.sessionHistory) ? result.sessionHistory : [];
    const sanitizedHistory = sanitizeSessionHistory(rawHistory);
    const summary = summarizeWeek(sanitizedHistory, Date.now());

    if (summary.sessionCount === 0) {
      const emptyP = document.createElement('p');
      emptyP.className = 'no-session';
      emptyP.textContent = 'No sessions this week yet.';
      weekGlance.appendChild(emptyP);
    } else {
      const average = summary.avgOnIntentRatio;
      const score = document.createElement('div');
      score.className = 'report-score';
      const value = document.createElement('span');
      value.className = 'timer-value';
      value.textContent = average == null ? '—' : `${Math.round(average * 100)}%`;
      const label = document.createElement('span');
      label.className = 'timer-label';
      label.textContent = `on intent, across ${summary.sessionCount} session${summary.sessionCount === 1 ? '' : 's'}`;
      score.append(value, label);
      weekGlance.append(score, average == null ? createLine() : createLine({ fill: average, hatch: 1 - average }));

      const list = document.createElement('section');
      list.className = 'week-sessions';
      const heading = document.createElement('h2');
      heading.className = 'visually-hidden';
      heading.textContent = 'Sessions this week';
      list.appendChild(heading);
      sanitizedHistory
        .filter((session) => (session.endTime || session.startTime || 0) >= Date.now() - WEEK_MS)
        .reverse()
        .forEach((session) => list.appendChild(createSessionRow(session)));
      weekGlance.appendChild(list);
    }

    const caveatP = document.createElement('p');
    caveatP.className = 'method-caveat';
    caveatP.textContent = 'Averages cover sessions ended in the last 7 days; unscored sessions are excluded.';
    weekGlance.appendChild(caveatP);

    const privacyP = document.createElement('p');
    privacyP.className = 'privacy-copy';
    privacyP.textContent = PRIVACY_COPY;
    weekGlance.appendChild(privacyP);
  });
});
