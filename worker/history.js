import {
  computeOnIntentRatio,
  ensureMetrics,
  qualifiesForActivation,
  sessionPausedMs,
  MAX_HISTORY_DOMAINS,
  topDomains,
} from '../session-metrics.js';
import {
  MAX_OUTCOME_LENGTH,
  MAX_SESSION_HISTORY,
  SESSION_RETENTION_MS,
  redactSecrets,
  sanitizeSessionHistory,
} from '../privacy-utils.js';

export function installHistory(s) {
  s.createHistoryEntry = function createHistoryEntry(session) {
    const events = s.sessionEvents(session);
    const metrics = ensureMetrics(session);
    const overrides = events
      .filter(e => e.actionType === 'OVERRIDE')
      // Summaries outlive the session; free-text reflections do not.
      .map(e => ({
        timestamp: e.timestamp || 0,
        hostname: e.hostname || s.extractDomain(e.url) || null,
      }));
    return {
      id: session.id,
      intent: session.intent,
      startTime: session.startTime,
      endTime: session.endTime,
      timeBudget: session.timeBudget,
      driftCount: overrides.length,
      totalEvents: events.length,
      overrides,
      pausedMs: sessionPausedMs(session),
      activeMs: metrics.activeMs || 0,
      alignedActiveMs: metrics.alignedActiveMs || 0,
      onIntentRatio: computeOnIntentRatio(metrics),
      interventionCount: metrics.interventionCount || 0,
      ...(Number.isFinite(metrics.budgetLockCount) ? { budgetLockCount: metrics.budgetLockCount } : {}),
      overrideCount: metrics.overrideCount || overrides.length,
      topDomains: topDomains(metrics, MAX_HISTORY_DOMAINS),
      minutes: metrics.minutes,
      reportViewed: false,
    };
  };

  s.handleReportViewed = function handleReportViewed(sessionId, sendResponse) {
    const operation = s.enqueueSessionMutation(async () => {
      const result = await s.storageGet(['sessionHistory', 'activationState']);
      const history = sanitizeSessionHistory(result.sessionHistory || [], {
        retentionMs: SESSION_RETENTION_MS,
        maxEntries: MAX_SESSION_HISTORY,
      });
      let updated = false;
      let activationState = result.activationState || { activatedAt: null, sessionId: null };

      for (const entry of history) {
        if (entry.id === sessionId) {
          entry.reportViewed = true;
          updated = true;
          if (qualifiesForActivation(entry) && !activationState.activatedAt) {
            activationState = { activatedAt: Date.now(), sessionId: entry.id };
          }
          break;
        }
      }

      if (!updated) {
        return { status: 'ok', found: false };
      }

      await s.storageSet({ sessionHistory: history, activationState });
      return { status: 'ok', found: true, activationState };
    });
    operation.then((response) => sendResponse?.(response), () => {
      sendResponse?.({ status: 'error', message: 'Unable to update the session report.' });
    });
  };

  s.saveOutcome = function saveOutcome({ sessionId, outcome }, epoch) {
    if (typeof sessionId !== 'string' || !sessionId || typeof outcome !== 'string' || outcome.trim().length > MAX_OUTCOME_LENGTH) {
      return Promise.reject(new Error(`The note must be at most ${MAX_OUTCOME_LENGTH} characters.`));
    }
    return s.enqueueSessionMutation(async () => {
      const { sessionHistory } = await s.storageGet(['sessionHistory']);
      const history = sanitizeSessionHistory(Array.isArray(sessionHistory) ? sessionHistory : []);
      const entry = history.find(candidate => candidate.id === sessionId);
      if (!entry) throw new Error('This session is no longer in your history.');
      const note = redactSecrets(outcome.trim());
      if (note) entry.outcome = note;
      else delete entry.outcome;
      await s.storageSet({ sessionHistory: history });
    }, epoch);
  };

  s.openSessionReportTab = function openSessionReportTab() {
    chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html?report=last') });
  };
}
