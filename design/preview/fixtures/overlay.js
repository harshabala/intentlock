// Fixtures for intervention.html (the lock as a page). The in-page overlay and the check-in use page.html.
(globalThis.__fixtures ??= []).push(({ now, MIN, drift }) => {
  const MIRROR = { startTime: now - 18 * MIN - 9_000, timeBudget: 45 };
  const session = (extra = {}) => ({ id: 's-1', intent: 'Draft the Q3 planning doc', isActive: true, events: [], ...MIRROR, ...extra });
  const policy = {
    ...drift, kind: 'policy', category: 'Social Media', reason: 'You visited a site your session has blocked.',
    originalUrl: 'https://x.com/home', rule: { source: 'category', pattern: 'x.com', action: 'block' },
  };
  const LONG = 'Write the quarterly planning document for the platform team, covering hiring, the migration off the old billing system, the reliability targets agreed in June, open questions from finance, and a one-page summary that leadership can read in five minutes flat';
  return {
    'lock-drift': { local: { activeSession: session() }, state: drift },
    'lock-nobudget': { local: { activeSession: session({ timeBudget: null, startTime: now - 72 * MIN - 40_000, lockedAt: now }) }, state: drift },
    'lock-waiting': { local: { activeSession: session({ lockedAt: now }) }, state: drift },
    'lock-long': { local: { activeSession: session({ intent: LONG }) }, state: { ...drift, intent: LONG } },
    'lock-budget': { local: { activeSession: session({ startTime: now - 52 * MIN - 18_000 }) }, state: { ...drift, kind: 'budget', reason: 'Time budget exceeded.' } },
    'lock-policy': { local: { activeSession: session() }, state: policy },
    'lock-policy-custom': { local: { activeSession: session({ timeBudget: null }) }, state: {
      ...policy, category: null, rule: { source: 'custom', pattern: 'a-very-long-subdomain.of-some-distracting-site.example.com', action: 'block' },
      originalUrl: 'https://a-very-long-subdomain.of-some-distracting-site.example.com/feed',
    } },
  };
});
