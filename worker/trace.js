// worker/trace.js — the decision trace and the live check result.
// The trace is written only while tracking is on, holds hostnames only, and is bounded like the error log.
import {
  MAX_TRACE_ENTRIES,
  TRACE_RETENTION_MS,
  pruneByRetention,
  sanitizeTraceEntry,
} from '../privacy-utils.js';
import { getStorageGeneration, isStorageDeletionActive } from '../storage-queue.js';
import { TRACE_KEY } from './constants.js';

/** An error message without the provider's own text, which can quote the request. */
export function apiMessage(message) {
  return String(message || "I couldn't get an answer from the AI.").replace(/\s*Provider says:[\s\S]*$/, '');
}

export function installTrace(s) {
  s.boundTrace = function boundTrace(entries, now = Date.now()) {
    return pruneByRetention(Array.isArray(entries) ? entries : [], {
      now, retentionMs: TRACE_RETENTION_MS, maxEntries: MAX_TRACE_ENTRIES, newestFirst: true,
    }).map(sanitizeTraceEntry).filter(Boolean);
  };

  function withEntries(stored, entries) {
    return s.boundTrace([
      ...entries.map(entry => ({ id: s.createNonce(), at: Date.now(), ...entry })).reverse(),
      ...(Array.isArray(stored) ? stored : []),
    ]);
  }

  // Safe to call from inside a mutation: the write is queued behind it and must not be awaited there.
  s.trace = function trace(entry, epoch = getStorageGeneration()) {
    if (isStorageDeletionActive()) return Promise.resolve();
    const stamped = { at: Date.now(), ...entry };
    const pending = s.enqueueSessionMutation(async () => {
      const result = await s.storageGet([TRACE_KEY, 'trackingEnabled']);
      if (result.trackingEnabled === false) return;
      await s.storageSet({ [TRACE_KEY]: withEntries(result[TRACE_KEY], [stamped]) });
      if (!result[TRACE_KEY]?.length) s.scheduleRetention(true);
    }, epoch);
    return pending.catch(() => {});
  };

  /**
   * Stores a finished check as the session's `lastCheck`, with its trace entries and provider-reported tokens.
   * `recheck` marks the 30-second dwell checks: they are traced only when the result changes.
   */
  s.recordCheck = function recordCheck({ session, check = null, startedAt = 0, recheck = false, entries = [], tokens = null }, epoch) {
    if (isStorageDeletionActive() || epoch !== getStorageGeneration()) return Promise.resolve();
    const at = Date.now();
    const pending = s.enqueueSessionMutation(async () => {
      const result = await s.storageGet(['activeSession', TRACE_KEY, 'trackingEnabled']);
      if (result.trackingEnabled === false) return;
      const current = result.activeSession;
      if (!current?.isActive || current.id !== session.id) return;
      const values = {};
      if (Number.isFinite(tokens) && tokens > 0) {
        current.tokensUsed = (Number.isFinite(current.tokensUsed) ? current.tokensUsed : 0) + tokens;
        values.activeSession = current;
      }
      // A verdict about an intent the user has since rewritten is not a result.
      const valid = current.intent === session.intent;
      const previous = current.lastCheck;
      const sameHost = previous?.host === check?.host;
      const repeated = recheck && sameHost && previous?.verdict === check?.verdict;
      // A rule that cannot judge the page does not replace an AI verdict for the same site.
      const weaker = recheck && sameHost && check?.score === null && previous?.engine !== 'rules' && previous?.score != null;
      const outdated = !sameHost && previous?.at > startedAt;
      if (check && valid && !weaker && !outdated) {
        current.lastCheck = { ...check, at };
        values.activeSession = current;
      }
      if (valid && entries.length && !repeated && !weaker) {
        values[TRACE_KEY] = withEntries(result[TRACE_KEY], entries.map(entry => ({ at, ...entry })));
      }
      if (!Object.keys(values).length) return;
      await s.storageSet(values);
      if (values.activeSession) s.currentSession = current;
      if (values[TRACE_KEY] && !result[TRACE_KEY]?.length) s.scheduleRetention(true);
    }, epoch);
    return pending.catch(() => {});
  };

  const CHECKIN_MESSAGES = {
    yes: 'You said this site is for your task.',
    quick: 'You asked for a quick look at this site.',
    drifted: 'You said this site was a drift.',
    close: 'You said this site was a drift and closed the tab.',
  };
  s.traceCheckinAnswer = function traceCheckinAnswer({ host, answer }) {
    void s.trace({ type: 'user_block', host, message: CHECKIN_MESSAGES[answer], payload: { action: 'check_in_answer', answer } });
  };

  s.readTrace = async function readTrace() {
    return s.boundTrace((await s.storageGet([TRACE_KEY]))[TRACE_KEY]);
  };

  s.clearTrace = function clearTrace(epoch) {
    return s.enqueueSessionMutation(() => s.storageSet({ [TRACE_KEY]: [] }), epoch);
  };
}
