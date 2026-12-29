// The popup's states. 'popup' mirrors the design's sample values.
(globalThis.__fixtures ??= []).push(({ now, MIN, history, session }) => {
  const lastCheck = { host: 'docs.google.com', score: 0.94, verdict: 'aligned', engine: 'local', ms: 42, at: now };
  const running = (extra) => session({ startTime: now - 3 * MIN - 9000, timeBudget: 30, lastCheck, ...extra });
  return {
    popup: { local: { activeSession: running() } },
    'popup-unchecked': { local: { activeSession: running({ lastCheck: undefined }) } },
    'popup-paused': { local: { activeSession: running({ pausedAt: now }) } },
    'popup-waiting': { local: { activeSession: running({ lockedAt: now - MIN }), interventionStates: { 7: { sessionId: 's-1', originalUrl: 'https://youtube.com/watch', displayed: true, timestamp: now } } } },
    'popup-over-paused': { local: { activeSession: running({ startTime: now - 37 * MIN, pausedAt: now }) } },
    'popup-hour': { local: { activeSession: running({ timeBudget: null, startTime: now - 4360_000 }), trackingEnabled: false } },
    'popup-idle-limited': { local: { sessionHistory: history, llmBackoffUntil: now + 4 * MIN } },
    'popup-nobudget': { local: { activeSession: running({ timeBudget: null }) } },
    'popup-over': { local: { activeSession: running({ startTime: now - 37 * MIN }) } },
    'popup-long': { local: {
      activeSession: running({ timeBudget: 240, intent: 'Compare the three vendor proposals for the data warehouse migration and write a recommendation '.repeat(3).slice(0, 250) }),
      llmBackoffUntil: now + 4 * MIN,
    } },
    'popup-tracking-off': { local: { activeSession: running(), trackingEnabled: false } },
    'popup-idle': { local: { sessionHistory: history } },
    'popup-error': { local: { activeSession: running() }, msg: { PAUSE_SESSION: { status: 'error', message: 'Unable to change the session timer.' } } },
  };
});
