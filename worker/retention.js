import { minimizeSessionEvent } from '../heuristic-policy.js';
import {
  ERROR_LOG_RETENTION_MS,
  MAX_ERROR_LOG_ENTRIES,
  MAX_SESSION_HISTORY,
  SESSION_RETENTION_MS,
  ACTIVE_SESSION_MAX_MS,
  pruneByRetention,
  redactSecrets,
  sanitizeSessionHistory,
} from '../privacy-utils.js';
import { RETENTION_ALARM, TRACE_KEY } from './constants.js';

export function installRetention(s) {
  function sameJson(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  s.isSessionExpired = function isSessionExpired(session, now = Date.now()) {
    return Boolean(session?.isActive) &&
      (!Number.isFinite(session.startTime) || now - session.startTime >= ACTIVE_SESSION_MAX_MS);
  };

  s.scheduleRetention = function scheduleRetention(needed) {
    if (!needed) {
      chrome.alarms.clear(RETENTION_ALARM);
      return;
    }
    const create = () => chrome.alarms.create(RETENTION_ALARM, { periodInMinutes: 60 });
    // Recreating on every worker start would keep resetting the period.
    if (typeof chrome.alarms.get === 'function') {
      chrome.alarms.get(RETENTION_ALARM, (alarm) => { if (!alarm) create(); });
    } else {
      create();
    }
  };

  // Must run inside a storage mutation. Ends an abandoned session, then prunes
  // summaries and diagnostics to their stated bounds in storage.
  s.applyRetention = async function applyRetention(now = Date.now()) {
    const session = (await s.storageGet(['activeSession'])).activeSession;
    if (s.isSessionExpired(session, now)) {
      await s.finalizeActiveSession(null, session.id || null);
    } else if (session?.isActive && Array.isArray(session.events)) {
      // Older versions stored full URLs (paths, queries) in live events.
      const events = s.sessionEvents(session).map(event => minimizeSessionEvent(event, session.intent)).filter(Boolean);
      if (!sameJson(events, session.events)) {
        session.events = events;
        await s.storageSet({ activeSession: session });
        s.currentSession = session;
      }
    }

    const data = await s.storageGet(['activeSession', 'sessionHistory', 'errorLog', TRACE_KEY]);
    const values = {};
    if (data.sessionHistory !== undefined) {
      const history = sanitizeSessionHistory(Array.isArray(data.sessionHistory) ? data.sessionHistory : [], {
        now, retentionMs: SESSION_RETENTION_MS, maxEntries: MAX_SESSION_HISTORY,
      });
      if (!sameJson(history, data.sessionHistory)) values.sessionHistory = history;
    }
    if (data.errorLog !== undefined) {
      const log = pruneByRetention(Array.isArray(data.errorLog) ? data.errorLog : [], {
        now, retentionMs: ERROR_LOG_RETENTION_MS, maxEntries: MAX_ERROR_LOG_ENTRIES, newestFirst: true,
      }).map(entry => redactSecrets(entry));
      if (!sameJson(log, data.errorLog)) values.errorLog = log;
    }
    if (data[TRACE_KEY] !== undefined) {
      const trace = s.boundTrace(data[TRACE_KEY], now);
      if (!sameJson(trace, data[TRACE_KEY])) values[TRACE_KEY] = trace;
    }
    if (Object.keys(values).length) await s.storageSet(values);

    const retained = data.activeSession?.isActive ||
      (values.sessionHistory || data.sessionHistory || []).length > 0 ||
      (values.errorLog || data.errorLog || []).length > 0 ||
      (values[TRACE_KEY] || data[TRACE_KEY] || []).length > 0;
    s.scheduleRetention(Boolean(retained));
  };
}
