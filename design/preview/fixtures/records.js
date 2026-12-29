// Fixtures for history.html and diagnostics.html. The first of each mirrors the design's sample values.
(globalThis.__fixtures ??= []).push(({ now, MIN, INTENT }) => {
  const DAY = 24 * 60 * MIN;
  const entry = (id, intent, ago, duration, extra) => ({
    id, intent, startTime: now - ago - duration * MIN, endTime: now - ago, overrides: [], reportViewed: false, ...extra,
  });
  const latest = entry('r-3', INTENT, 5000, 62, {
    timeBudget: 50, activeMs: 58 * MIN, alignedActiveMs: 37 * MIN, onIntentRatio: 0.64, driftCount: 1, interventionCount: 3, overrideCount: 1,
    minutes: 'a'.repeat(19) + 'ddd',
    topDomains: [
      { hostname: 'docs.google.com', activeMs: 38 * MIN, aligned: true },
      { hostname: 'sheets.google.com', activeMs: 11 * MIN, aligned: true },
      { hostname: 'youtube.com', activeMs: 9 * MIN, aligned: false },
    ],
  });
  const signUp = entry('r-2', 'Fix sign-up form validation', DAY, 30, {
    timeBudget: 30, activeMs: 30 * MIN, alignedActiveMs: 27 * MIN, onIntentRatio: 0.91, driftCount: 0, interventionCount: 0, overrideCount: 0,
  });
  const outline = entry('r-1', 'Outline the onboarding guide', 2 * DAY, 48, {
    timeBudget: 45, activeMs: 48 * MIN, alignedActiveMs: 39 * MIN, onIntentRatio: 0.82, driftCount: 0, interventionCount: 2, overrideCount: 0,
  });
  const quiet = entry('r-quiet', 'Think away from the screen', 9 * DAY, 25, {
    timeBudget: null, activeMs: 0, alignedActiveMs: 0, onIntentRatio: null, driftCount: 0, interventionCount: 0, overrideCount: 0,
  });
  const long = entry('r-long', 'Compare the three vendor proposals and write up a recommendation for the leadership group, including pricing, migration risk and support terms, plus '.padEnd(200, 'x').padEnd(250, ' notes'), 60 * MIN, 95, {
    timeBudget: 90, activeMs: 90 * MIN, alignedActiveMs: 61 * MIN, onIntentRatio: 0.68, driftCount: 2, interventionCount: 4, overrideCount: 2,
    minutes: 'aaaaallaaddaaaaaaallldddaaaaaaaaaaaallaaaaddddaaaa', outcome: 'Sent the comparison to the group and booked the follow-up.',
    topDomains: [
      { hostname: 'a-very-long-subdomain-for-the-procurement-team.internal-documents.example-company.com', activeMs: 60 * MIN, aligned: true },
      { hostname: 'video.example', activeMs: 20 * MIN, aligned: false },
      { hostname: 'mail.example', activeMs: 9 * MIN, aligned: true },
      { hostname: 'search.example', activeMs: MIN, aligned: true },
      { hostname: 'news.example', activeMs: 9000, aligned: false },
    ],
  });

  const at = (clock) => new Date(`2026-12-27T${clock}`).getTime();
  const trace = [
    { id: 't-1', at: at('12:38:04'), type: 'ai_trace', host: 'youtube.com', score: 0.14, verdict: 'drift', engine: 'local', model: 'llama3.2:3b', ms: 340,
      message: `Evaluated tab against “${INTENT}” → triggered Lock Intervention.`,
      payload: { host: 'youtube.com', intentMatch: 0.14, verdict: 'drift', action: 'screen_block' } },
    { id: 't-2', at: at('12:35:19'), type: 'screen_block', host: 'x.com', score: null, verdict: null, engine: null, model: null, ms: null,
      message: 'Hard screen block enforced for Social Media category.', payload: { action: 'screen_block', kind: 'policy', category: 'Social Media' } },
    { id: 't-3', at: at('12:22:50'), type: 'user_block', host: null, score: null, verdict: null, engine: null, model: null, ms: null,
      message: 'User submitted reflection: “Checking Q3 benchmark thread for planning doc.”', payload: { action: 'reflection', minutes: 5 } },
    { id: 't-4', at: at('12:10:12'), type: 'api', host: null, score: null, verdict: null, engine: 'rules', model: null, ms: null,
      message: 'Ollama daemon unreachable (127.0.0.1:11434). Domain rules active.', payload: null },
  ];
  const errors = [
    { id: 'e-3', timestamp: at('12:36:00'), type: 'storage', source: 'options', message: 'Unable to persist the change.' },
    { id: 'e-2', timestamp: at('12:12:00'), type: 'validation', source: 'session_start', message: 'Time budget must be whole minutes between 1 and 480, or blank.', details: { value: '90m' } },
    { id: 'e-1', timestamp: at('12:09:00'), type: 'api', source: 'drift_check', message: 'Provider returned 429: rate limited.', details: { providerId: 'openai', status: 429, apiKey: 'fixture' } },
  ];
  const aligned = { id: 't-5', at: at('12:40:00'), type: 'ai_trace', host: 'docs.google.com', score: 0.92, verdict: 'aligned', engine: 'cloud', model: 'a-long-model-name-with-a-date-suffix-2026-12-01', ms: 280,
    message: 'Evaluated a-very-long-subdomain-for-the-procurement-team.internal-documents.example-company.com against the intent.', payload: null };
  const messages = (entries, engine = 'local') => ({
    GET_TRACE: (_message, local) => ({ status: 'ok', entries: local.decisionTrace || entries }),
    CLEAR_TRACE: (_message, local) => { local.decisionTrace = []; return { status: 'ok' }; },
    GET_ENGINE_STATUS: { status: 'ok', engine },
  });
  const many = { ...latest, id: 'r-many', outcome: 'Sent the draft for review and logged the open timeline questions.', topDomains: [
    ['docs.google.com', 31], ['sheets.google.com', 11], ['github.com', 8], ['figma.com', 6], ['youtube.com', 4], ['news.ycombinator.com', 1], ['slack.com', 1], ['linear.app', 0.5],
  ].map(([hostname, m]) => ({ hostname, activeMs: m * MIN, aligned: hostname !== 'youtube.com' })) };
  return {
    'records-eight': { local: { sessionHistory: [quiet, many] } },
    'trace-runtime': { local: { errorLog: errors.slice(0, 2) }, msg: messages([]) },
    'records-report': { local: { sessionHistory: [outline, signUp, latest] } },
    // The design's three sessions, all inside the last seven days, then the week's other states.
    'week-design': { msg: { STORAGE_MUTATION: ({ payload }) => { chrome.storage.local.set({ theme: payload.theme }); return { status: 'ok', value: {} }; } }, local: { sessionHistory: [outline, signUp, latest]
      .map((session, i) => ({ ...session, id: `w-${i}`, intent: ['Outline the onboarding guide', 'Fix the sign-up form validation', INTENT][i] })) } },
    'week-empty': { local: { sessionHistory: [quiet] } },
    'week-unscored': { local: { sessionHistory: [1, 2, 3].map((i) => ({ ...quiet, id: `u-${i}`, startTime: now - i * DAY - 25 * MIN, endTime: now - i * DAY })) } },
    'week-long': { local: { sessionHistory: [outline, signUp, long] } },
    'week-twelve': { local: { sessionHistory: Array.from({ length: 12 }, (_, i) => ({ ...signUp, id: `m-${i}`, onIntentRatio: 0.95 - i * 0.04, startTime: now - (i + 1) * 12 * 60 * MIN - 30 * MIN, endTime: now - (i + 1) * 12 * 60 * MIN })) } },
    'records-many': { local: { sessionHistory: [quiet, outline, signUp, latest, long] } },
    'records-quiet': { local: { sessionHistory: [quiet] } },
    'records-error': { local: {}, lastErrorOnGet: 'Storage is unavailable.' },
    'trace-design': { local: {}, msg: messages(trace) },
    'trace-mixed': { local: { errorLog: errors }, msg: messages([aligned, ...trace], 'cloud') },
    'trace-none': { local: {}, msg: messages([], 'rules') },
    'trace-error': { local: {}, msg: { GET_TRACE: { status: 'error', message: 'Storage is unavailable.' } } },
    'trace-clear-error': { local: {}, msg: { ...messages(trace), CLEAR_TRACE: { status: 'error', message: 'Unable to persist the change.' } } },
  };
});
