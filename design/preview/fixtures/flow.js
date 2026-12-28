// Onboarding, session complete and token limit. Values mirror the design's samples.
(globalThis.__fixtures ??= []).push(({ now, MIN, INTENT, history, session }) => {
  const done = (extra = {}) => ({ id: 'done-1', intent: INTENT, startTime: now - 31 * MIN, endTime: now - MIN, timeBudget: 30,
    isActive: false, activeMs: 30 * MIN, alignedActiveMs: 30 * MIN, onIntentRatio: 1, driftCount: 0, interventionCount: 0, overrideCount: 0,
    overrides: [], minutes: 'a'.repeat(30), reportViewed: false,
    topDomains: [{ hostname: 'docs.google.com', activeMs: 24 * MIN, aligned: true }, { hostname: 'linear.app', activeMs: 6 * MIN, aligned: true }], ...extra });
  const clean = (n) => done({ id: `clean-${n}`, startTime: now - (n * 24 * 60 + 40) * MIN, endTime: now - (n * 24 * 60 + 10) * MIN });
  const earlier = [{ ...history[0], startTime: now - 7 * 24 * 60 * MIN, endTime: now - 7 * 24 * 60 * MIN + 50 * MIN }, clean(4), clean(3), clean(2), clean(1)];
  const complete = (last, msg) => ({ local: { sessionHistory: [...earlier, last] }, msg });
  const long = 'Prepare the quarterly planning document with every open question, owner and deadline, and then check each figure against the finance export before the review '.repeat(2).slice(0, 250);
  const limited = { status: 'ok', engine: 'cloud', providerId: 'openai', providerLabel: 'OpenAI', model: 'gpt-4o-mini', endpoint: null,
    state: 'rate_limited', backoffUntil: now + 42 * MIN - 5000, tokensUsed: 50000 };
  const running = session({ startTime: now - 26 * MIN - 16_000 });
  const token = (engine, active = running) => ({
    local: { activeSession: active, llmBackoffUntil: limited.backoffUntil, llmProviderConfig: { providerId: 'openai', model: 'gpt-4o-mini' } },
    msg: { GET_ENGINE_STATUS: { ...limited, ...engine } },
  });
  return {
    'flow-complete': complete(done()),
    'flow-complete-long': complete(done({ intent: long, startTime: now - 91 * MIN, activeMs: 88 * MIN, alignedActiveMs: 80 * MIN, onIntentRatio: 0.91,
      timeBudget: null, minutes: `${'a'.repeat(50)}${'l'.repeat(8)}${'a'.repeat(30)}`,
      topDomains: [{ hostname: 'docs.example.com', activeMs: 60 * MIN, aligned: true },
        { hostname: 'a-very-long-subdomain-name.internal-planning-tools.department.example.com', activeMs: 20 * MIN, aligned: true },
        { hostname: 'news.example', activeMs: 8 * MIN, aligned: false }] })),
    'flow-complete-note-error': complete(done(), { SAVE_OUTCOME: { status: 'error', message: 'Unable to persist the change.' } }),
    'flow-token': token({}),
    'flow-token-unknown': token({ tokensUsed: 0, providerLabel: 'A custom provider with a long configured name' }, { ...running, intent: long }),
    'flow-token-local': token({ engine: 'local', providerId: 'ollama', providerLabel: 'Ollama', state: 'ready', backoffUntil: null }),
  };
});
