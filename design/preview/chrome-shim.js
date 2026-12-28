// design/preview/chrome-shim.js — a fixture-only stand-in for the chrome.* APIs, for design previews.
// Injected by design/preview/serve.py into every page. Not shipped: the manifest never loads it.
// Query string:  fx=<fixture name>  theme=light|dark|auto  do=<actions>  (actions run in order after load)
//   actions: click:<css>  type:<css>=<text>  focus:<css>  class:<css>=<class>  style:<css>=<decl|decl>
//            wait:<ms>  key:<Key>  msg:<TYPE>
//   separated by ';'.  latency=<ms> delays every reply; latency=-1 never replies (keeps busy states on screen).
// All data below is invented. No real intents, sites or keys.
(() => {
  const q = new URLSearchParams(location.search);
  const fxName = q.get('fx') || 'idle';
  const theme = q.get('theme') || 'light';
  const now = Date.now();
  const MIN = 60_000;
  const INTENT = 'Draft the Q3 planning doc';

  const history = [
    { id: 'h-1', intent: 'Outline the onboarding guide', startTime: now - 49 * 60 * MIN, endTime: now - 48 * 60 * MIN - 12 * MIN,
      timeBudget: 45, onIntentRatio: 0.82, driftCount: 2, interventionCount: 2, overrideCount: 1, activeMs: 44 * MIN,
      alignedActiveMs: 36 * MIN, overrides: [{ timestamp: now - 49 * 60 * MIN + 20 * MIN, hostname: 'video.example' }] },
    { id: 'h-2', intent: 'Fix the sign-up form validation', startTime: now - 26 * 60 * MIN, endTime: now - 26 * 60 * MIN + 30 * MIN,
      timeBudget: 30, onIntentRatio: 0.91, driftCount: 0, interventionCount: 0, overrideCount: 0, activeMs: 29 * MIN, alignedActiveMs: 26 * MIN },
    { id: 'h-3', intent: INTENT, startTime: now - 3 * 60 * MIN, endTime: now - 3 * 60 * MIN + 62 * MIN, timeBudget: 50,
      onIntentRatio: 0.64, driftCount: 3, interventionCount: 3, overrideCount: 1, activeMs: 58 * MIN, alignedActiveMs: 37 * MIN,
      topDomains: [
        { hostname: 'docs.example.com', activeMs: 38 * MIN, aligned: true },
        { hostname: 'sheets.example.com', activeMs: 11 * MIN, aligned: true },
        { hostname: 'video.example', activeMs: 9 * MIN, aligned: false },
      ] },
  ];
  const session = (extra = {}) => ({ id: 's-1', intent: INTENT, startTime: now - 18 * MIN, timeBudget: 45, isActive: true,
    events: [], plan: [], overrideCount: 1, ...extra });
  const errors = [
    { id: 'e-1', timestamp: now - 40 * MIN, type: 'api', source: 'drift_check', message: 'Provider returned 429: rate limited. Local rules still apply.',
      details: { providerId: 'openai', status: 429 } },
    { id: 'e-2', timestamp: now - 22 * MIN, type: 'validation', source: 'session_start', message: 'Time budget must be whole minutes between 1 and 480, or blank.',
      details: { value: '90m' } },
    { id: 'e-3', timestamp: now - 5 * MIN, type: 'storage', source: 'options', message: 'Unable to persist the change.' },
  ];
  const drift = { sessionId: 's-1', nonce: 'n-1', intent: INTENT, reason: 'This looks like Short video during Deep Work.',
    originalUrl: 'http://video.example/watch' };

  const F = {
    'first-run': { local: { hasSeenOnboarding: false } },
    idle: { local: {} },
    'idle-history': { local: { sessionHistory: history } },
    report: { local: { sessionHistory: history } },
    active: { local: { activeSession: session() } },
    'active-nobudget': { local: { activeSession: session({ timeBudget: null }) } },
    paused: { local: { activeSession: session({ pausedAt: now - 2 * MIN }) } },
    exceeded: { local: { activeSession: session({ startTime: now - 52 * MIN }) } },
    backoff: { local: { activeSession: session(), llmBackoffUntil: now + 4 * MIN } },
    'try-lock-error': { local: { activeSession: session() }, msg: { TEST_INTERVENTION: { ok: false, error: 'Open a web page first: the lock cannot run on browser pages.' } } },
    'start-error': { local: {}, msg: { SESSION_STARTED: { status: 'error', message: 'Unable to persist the change.' } } },
    'onboarding-error': { local: { hasSeenOnboarding: false }, msg: { STORAGE_MUTATION: { status: 'error', message: 'Unable to persist the change.' } } },
    history: { local: { sessionHistory: history } },
    errors: { local: { errorLog: errors } },
    deleting: { local: { privacyMutationState: { epoch: 1, deleting: true } } },
    'stats-error': { local: {}, lastErrorOnGet: 'Storage is unavailable.' },
    'custom-provider': { local: { llmProviderConfig: { providerId: 'custom', customLabel: 'Local test provider', apiStyle: 'openai',
      authType: 'bearer', model: 'test-model', baseUrl: 'http://localhost:8080/v1/chat/completions' } } },
    'local-provider': { local: { llmProviderConfig: { providerId: 'ollama', model: 'llama3.2', baseUrl: 'http://localhost:11434/api/chat' } } },
    'tracking-off': { local: { trackingEnabled: false } },
    'delete-error': { local: {}, msg: { DELETE_ALL_DATA: { status: 'error', message: 'Could not delete all data.' } } },
    drift: { local: { activeSession: session() }, state: drift },
    budget: { local: { activeSession: session({ startTime: now - 52 * MIN }) }, state: { ...drift, reason: 'Time budget exceeded.' } },
    'drift-error': { local: { activeSession: session() }, state: drift, msg: { INTERVENTION_TRANSITION: { ok: false, error: 'Unable to update the lock.' } } },
    'lookup-failed': { local: { activeSession: session() }, stateError: 'The lock lookup failed.' },
    expired: { local: {}, state: null },
    'ended-tab-open': { local: { activeSession: session() }, state: drift, msg: { INTERVENTION_TRANSITION: { ok: true, closeTab: true } }, removeFails: 'Tabs cannot be edited right now.' },
    'ended': { local: { activeSession: session() }, state: drift, msg: { INTERVENTION_TRANSITION: { ok: true, closeTab: false } } },
    'override-ok': { local: { activeSession: session() }, state: { ...drift, originalUrl: '' } },
  };
  // Areas add their own: design/preview/fixtures/*.js push (helpers) => ({ name: fixture }).
  for (const add of globalThis.__fixtures || []) Object.assign(F, add({ now, MIN, INTENT, history, session, errors, drift }));
  const fx = F[fxName] || F.idle;
  const local = { theme, hasSeenOnboarding: true, trackingEnabled: true, privacyMutationState: { epoch: 1 }, ...fx.local };
  const sessionStore = { ...fx.session };
  const listeners = { message: [], changed: [] };
  let lastError;

  const pick = (store, keys) => {
    if (keys == null) return { ...store };
    if (typeof keys === 'string') keys = [keys];
    if (Array.isArray(keys)) return Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]]));
    return Object.fromEntries(Object.entries(keys).map(([k, d]) => [k, k in store ? store[k] : d]));
  };
  const later = (fn) => setTimeout(fn, 0);
  const withError = (message, fn) => { lastError = message ? { message } : undefined; try { fn(); } finally { lastError = undefined; } };
  const area = (store, getError) => ({
    get(keys, cb) {
      const value = pick(store, keys);
      if (!cb) return Promise.resolve(value);
      later(() => withError(getError, () => cb(value)));
    },
    set(items, cb) {
      const changes = {};
      for (const [k, v] of Object.entries(items)) { changes[k] = { oldValue: store[k], newValue: v }; store[k] = v; }
      later(() => { listeners.changed.forEach((l) => l(changes, 'local')); cb?.(); });
      return Promise.resolve();
    },
    remove(keys, cb) { [].concat(keys).forEach((k) => delete store[k]); later(() => cb?.()); return Promise.resolve(); },
  });

  function reply(message) {
    const override = fx.msg?.[message.type];
    if (override) return typeof override === 'function' ? override(message, local) : override;
    switch (message.type) {
      case 'GET_SESSION': return { session: local.activeSession || null };
      case 'GET_INTERVENTION_STATE':
        if (fx.stateError) return { ok: false, error: fx.stateError };
        return { ok: true, state: fx.state === undefined ? null : fx.state };
      case 'STORAGE_MUTATION':
        if (message.command === 'readErrors') return { status: 'ok', value: local.errorLog || [] };
        if (message.command === 'clearErrors') { local.errorLog = []; return { status: 'ok', value: true }; }
        return { status: 'ok', value: {} };
      case 'PAUSE_SESSION': {
        const s = local.activeSession;
        const paused = message.paused ? { ...s, pausedAt: Date.now() } : { ...s, pausedAt: undefined };
        local.activeSession = paused;
        return { status: 'ok', session: paused };
      }
      case 'END_ACTIVE_SESSION':
        return { status: 'ok', session: { ...history[2], isActive: false } };
      case 'TEST_INTERVENTION': return { ok: true };
      case 'INTERVENTION_TRANSITION': return { ok: true };
      case 'DELETE_ALL_DATA': return { status: 'ok' };
      default: return { status: 'ok' };
    }
  }

  const delay = Number(q.get('latency') || 0);
  globalThis.chrome = {
    runtime: {
      id: 'intentlock-preview',
      get lastError() { return lastError; },
      getURL: (p) => `${location.origin}/${String(p).replace(/^\//, '')}`,
      sendMessage(message, cb) {
        const response = reply(message || {});
        if (delay < 0) return; // latency=-1 never answers: busy states stay on screen
        if (!cb) return new Promise((r) => { setTimeout(() => r(response), delay); });
        setTimeout(() => cb(response), delay);
      },
      onMessage: { addListener: (l) => listeners.message.push(l), removeListener() {} },
      openOptionsPage() { location.href = '/options.html'; },
    },
    storage: {
      local: area(local, fx.lastErrorOnGet),
      session: area(sessionStore),
      onChanged: { addListener: (l) => listeners.changed.push(l), removeListener() {} },
    },
    action: { openPopup: async () => {}, setIcon: async () => {} },
    tabs: {
      create() {},
      query: (_q, cb) => { const tabs = [{ id: 7, url: 'https://docs.google.com/document', active: true }]; if (cb) later(() => cb(tabs)); return Promise.resolve(tabs); },
      getCurrent: (cb) => later(() => cb({ id: 7 })),
      remove: (_id, cb) => later(() => withError(fx.removeFails, () => cb?.())),
    },
  };

  // ---- scripted interaction, so states that need a click can be rendered headless ----
  const steps = (q.get('do') || '').split(';').map((s) => s.trim()).filter(Boolean);
  const deep = (sel) => document.querySelector(sel)
    || globalThis.__previewShadow?.querySelector(sel) || null;
  // A page module that fails to load leaves the static HTML on screen: never mark such a render as finished.
  let scriptFailed = false;
  addEventListener('error', (e) => { if (e.target?.tagName === 'SCRIPT') scriptFailed = true; }, true);
  async function run() {
    await new Promise((r) => setTimeout(r, 400));
    if (scriptFailed) return;
    for (const step of steps) {
      const i = step.indexOf(':');
      const verb = step.slice(0, i), arg = step.slice(i + 1);
      if (verb === 'wait') { await new Promise((r) => setTimeout(r, Number(arg))); continue; }
      if (verb === 'click') deep(arg)?.click();
      if (verb === 'type') {
        const [sel, text] = arg.split('=');
        const el = deep(sel);
        if (el) { el.value = text; el.dispatchEvent(new Event('input', { bubbles: true })); }
      }
      if (verb === 'focus') deep(arg)?.focus();
      if (verb === 'class') { const [sel, cls] = arg.split('='); deep(sel)?.classList.add(cls); }
      if (verb === 'style') { const [sel, css] = arg.split('='); const el = deep(sel); if (el) el.style.cssText += css.replaceAll('|', ';'); }
      if (verb === 'key') document.dispatchEvent(new KeyboardEvent('keydown', { key: arg, bubbles: true }));
      if (verb === 'msg') listeners.message.forEach((l) => l({ type: arg }, {}, () => {}));
      await new Promise((r) => setTimeout(r, 250));
    }
    document.documentElement.dataset.previewDone = '1';
    // A 1px magenta mark at (0,0) tells render_previews.py the scripted state is on screen; it paints it out.
    const mark = document.createElement('div');
    mark.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;background:#ff00ff;z-index:2147483647;pointer-events:none';
    document.documentElement.appendChild(mark);
  }
  document.addEventListener('DOMContentLoaded', run);
})();
