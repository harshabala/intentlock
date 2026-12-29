// Console fixtures. The values mirror the design's sample deck, so a comparison shows real differences only.
(globalThis.__fixtures ??= []).push(({ now, MIN, INTENT, session }) => {
  const at = (h, m, s, cs = 0) => new Date(now).setHours(h, m, s, cs * 10);
  const day = (h, m, s, cs) => { const t = at(h, m, s, cs); return t > now ? t - 24 * 60 * MIN : t; };
  const LONG = 'Prepare the third-quarter planning document with a full budget table, hiring assumptions, open risks and the questions finance raised last week, then turn the summary into a two-page brief that the leadership group can read before the review on Thursday';
  const policy = (extra = {}) => ({ version: 1, intentCategoryId: 'deep_work', strictness: 'strict', categoryPolicies: {}, customBlockDomains: ['x.com'], customAllowDomains: [], ...extra });
  const domains = {
    'docs.google.com': { activeMs: 38 * MIN, alignedMs: 38 * MIN }, 'sheets.google.com': { activeMs: 11 * MIN, alignedMs: 11 * MIN },
    'youtube.com': { activeMs: 2 * MIN, alignedMs: 0 }, 'x.com': { activeMs: 0, alignedMs: 0 },
  };
  const entry = (id, time, type, host, score, verdict, message) => ({ id, at: time, type, host, score, verdict, engine: 'local', model: 'llama3.2', ms: 14, message, payload: null });
  const trace = [
    entry('t-4', day(19, 41, 8, 14), 'ai_trace', 'docs.google.com', 0.96, 'aligned', 'docs.google.com verified against Q3 planning intent.'),
    entry('t-3', day(19, 40, 22, 9), 'screen_block', 'youtube.com', 0.14, 'drift', 'youtube.com blocked by Short Video policy.'),
    entry('t-2', day(19, 35, 10, 42), 'ai_trace', 'sheets.google.com', 0.89, 'aligned', 'sheets.google.com budget table aligned.'),
    entry('t-1', day(19, 23, 0, 0), 'session', null, null, null, '30:00 budget armed · Strict guardrails.'),
  ].map((e) => (e.type === 'session' ? { ...e, payload: { action: 'start' } } : e));
  const engine = (extra = {}) => ({ status: 'ok', engine: 'local', providerId: 'ollama', providerLabel: 'Ollama (local)', model: 'llama3.2', endpoint: '127.0.0.1:11434', state: 'ready', backoffUntil: null, tokensUsed: 0, ...extra });
  const check = { host: 'docs.google.com', score: 0.942, verdict: 'aligned', engine: 'local', ms: 14, at: now - 5000 };
  const running = (extra = {}) => session({
    id: '4f2a9c10-6d1e-4f7b-9a55-0c2f7be01a11', intent: INTENT, timeBudget: 30, startTime: now - 678_000, heuristicPolicy: policy(),
    metrics: { activeMs: 51 * MIN, alignedActiveMs: 49 * MIN, interventionCount: 1, overrideCount: 0, domains, minutes: 'aalaaadlaaa' }, lastCheck: check, ...extra,
  });
  // The sample log is older than the sample session, so the rows are dated from its start.
  const shifted = (s) => trace.map((t, i) => ({ ...t, at: Math.max(t.at, s.startTime + (3 - i)) }));
  const make = (s, extra = {}) => ({
    ...extra,
    local: { ...(s ? { activeSession: s } : {}), ...extra.local },
    msg: {
      GET_TRACE: { status: 'ok', entries: s ? shifted(s) : trace },
      GET_ENGINE_STATUS: engine(),
      EXTEND_SESSION: (m, local) => ({ status: 'ok', session: (local.activeSession = { ...local.activeSession, timeBudget: Math.ceil((Date.now() - local.activeSession.startTime) / MIN) + m.minutes }) }),
      REFINE_INTENT: (m, local) => ({ status: 'ok', session: (local.activeSession = { ...local.activeSession, intent: m.intent }) }),
      GRANT_EXCEPTION: { status: 'ok' },
      TEST_ENGINE: { status: 'ok', ok: false, ms: 0, message: '' },
      ...extra.msg,
    },
  });
  const drifting = { host: 'youtube.com', score: 0.14, verdict: 'drift', engine: 'local', ms: 11, at: now - 2000 };
  const unreachable = { GET_ENGINE_STATUS: engine({ state: 'unreachable', endpoint: 'localhost:11434' }) };
  return {
    'console-active': make(running()),
    'console-standby': make(null),
    'console-waiting': make(running({ lockedAt: now - 60_000, lastCheck: drifting }), { local: { interventionStates: { 7: { sessionId: '4f2a9c10-6d1e-4f7b-9a55-0c2f7be01a11', originalUrl: 'https://youtube.com/watch', displayed: true, timestamp: now } } } }),
    'console-fallback': make(running(), { local: { llmProviderConfig: { providerId: 'openai' } }, msg: { GET_ENGINE_STATUS: engine({ engine: 'rules', providerId: 'openai', providerLabel: 'OpenAI', state: 'unconfigured' }) } }),
    'console-hour': make(running({ timeBudget: null, startTime: now - 4360_000 })),
    'console-first': make(running({ startTime: now - 9000, lastCheck: undefined, metrics: undefined }), { msg: { GET_TRACE: { status: 'ok', entries: [] } } }),
    'console-intercept': make(running({ lastCheck: drifting })),
    'console-expired': make(running({ startTime: now - 32 * MIN - 14_000, metrics: { domains, minutes: 'aalaaadlaaaalaaalaadaaalaaaaaalaa' } })),
    'console-hold': make(running({ pausedAt: now, startTime: now - 678_000 })),
    'console-nobudget': make(running({ timeBudget: null })),
    'console-long': make(running({ timeBudget: 480, intent: LONG, lastCheck: { ...drifting, host: 'a-very-long-subdomain-for-testing.of-a-very-long-company-name.example.com' },
      metrics: { domains: { ...domains, 'a-very-long-subdomain-for-testing.of-a-very-long-company-name.example.com': { activeMs: 3 * MIN, alignedMs: 0 } }, minutes: 'aalaaadlaaa' } })),
    'console-cloud': make(running({ lastCheck: { ...check, engine: 'cloud', ms: 412 } }), { msg: { GET_ENGINE_STATUS: engine({ engine: 'cloud', providerId: 'openai', providerLabel: 'OpenAI', endpoint: 'api.openai.com' }) } }),
    'console-tracking-off': make(running(), { local: { trackingEnabled: false } }),
    'console-offline': make(running(), { msg: unreachable }),
    'console-offline-cloud': make(null, { msg: { GET_ENGINE_STATUS: engine({ engine: 'cloud', providerLabel: 'OpenAI', endpoint: 'api.openai.com', state: 'unreachable' }) } }),
    'console-reconnect': make(running(), { msg: { ...unreachable, TEST_ENGINE: { status: 'ok', ok: true, ms: 38, message: 'ok' } } }),
    'console-deleting': { local: { privacyMutationState: { epoch: 1, deleting: true } } },
  };
});
