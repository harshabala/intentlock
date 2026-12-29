// The session screens. 'session-*' names without a suffix mirror the design's sample values.
(globalThis.__fixtures ??= []).push(({ now, MIN, history, session }) => {
  const at = (elapsedSec, extra = {}) => session({ startTime: now - elapsedSec * 1000, timeBudget: 30, overrideCount: 0, ...extra });
  const LONG = 'Compare the three vendor proposals for the data warehouse migration and write a recommendation '.repeat(3).slice(0, 250);
  const extend = (message, local) => {
    const s = local.activeSession;
    const spent = Math.ceil(((s.pausedAt || Date.now()) - s.startTime) / MIN);
    const next = { ...s, timeBudget: (spent > s.timeBudget ? spent : s.timeBudget) + message.minutes };
    local.activeSession = next;
    return { status: 'ok', session: next };
  };
  const msg = { EXTEND_SESSION: extend };
  const running = at(189);
  return {
    'session-declare': { local: {} },
    'session-waiting': { local: { activeSession: at(1080, { timeBudget: 45, lockedAt: now - 4 * MIN, metrics: { minutes: 'aaaaaaaaalladd' } }), interventionStates: { 7: { sessionId: 's-1', originalUrl: 'https://youtube.com/watch', displayed: true, timestamp: now } } }, msg },
    'session-hour': { local: { activeSession: at(4360, { timeBudget: null, metrics: { minutes: 'aaaaaalldd'.repeat(7) } }) }, msg },
    'session-paused-over': { local: { activeSession: at(2221, { pausedAt: now, metrics: { minutes: 'aaaaaaaaalladdaaaaaaaaaaaaaaaaaaaaaaa' } }) }, msg },
    'session-action-failed': { local: { activeSession: running }, msg: { PAUSE_SESSION: { status: 'error', message: 'Unable to change the session timer.' } } },
    'session-load-error': { local: {}, lastErrorOnGet: 'Storage did not respond.' },
    'session-result': { local: { activeSession: running }, msg: { END_ACTIVE_SESSION: { status: 'ok', session: { id: 's-1', intent: 'Draft the Q3 planning doc', startTime: now - 72 * MIN, endTime: now, timeBudget: 60, onIntentRatio: 0.64, driftCount: 3, activeMs: 70 * MIN, isActive: false } } } },
    'session-declare-recent': { local: { sessionHistory: [...history, { ...history[1], id: 'h-4', intent: LONG }] } },
    'session-start-error': { local: {}, msg: { SESSION_STARTED: { status: 'error', message: 'Unable to persist the change.' } } },
    'session-active': { local: { activeSession: running }, msg },
    'session-active-minutes': { local: { activeSession: at(14 * 60, { metrics: { minutes: 'aaaalladdaaaaa', overrideCount: 1 } }) }, msg },
    'session-active-long': { local: { activeSession: at(4000, { timeBudget: 240, intent: LONG }) }, msg },
    'session-active-open': { local: { activeSession: at(189, { timeBudget: null }) }, msg },
    'session-active-off': { local: { activeSession: running, trackingEnabled: false }, msg },
    'session-paused': { local: { activeSession: at(189, { pausedAt: now }) }, msg },
    'session-paused-open': { local: { activeSession: at(189, { pausedAt: now, timeBudget: null }) }, msg },
    'session-paused-long': { local: { activeSession: at(4000, { pausedAt: now, timeBudget: 240, intent: LONG }) }, msg },
    'session-over': { local: { activeSession: at(2538) }, msg },
    'session-over-long': { local: { activeSession: at(2538, { intent: LONG }) }, msg },
    'session-ends-soon': { local: { activeSession: at(1798) }, msg },
    'session-lock-error': { local: { activeSession: running }, msg: { TEST_INTERVENTION: { ok: false, code: 'ERR_TAB_RESTRICTED', error: 'Open a website first, then try the lock.' } } },
    'session-lock-off': { local: { activeSession: running }, msg: { TEST_INTERVENTION: { ok: false, code: 'ERR_TRACKING_OFF', error: 'Tracking is disabled.' } } },
    'session-rate-limited': { local: { activeSession: running }, msg: { GET_ENGINE_STATUS: { status: 'ok', engine: 'cloud', providerId: 'openai', providerLabel: 'OpenAI', model: 'gpt-4o-mini', endpoint: null, state: 'rate_limited', backoffUntil: now + 4 * MIN, tokensUsed: 0 } } },
  };
});
