import assert from 'node:assert/strict';
import test from 'node:test';

// Optional AI must never overrule an explicit allow or a related correction.
let fetchCalls = 0;
let lastPrompt = '';
let answer = '{"aligned": false, "confidence": 0.99}';
const warned = [];
const shown = [];
const checkinsShown = [];
const tabUpdated = [];
const messageListeners = [];
const tabs = new Map();
const storageData = {
  activeSession: { id: 'explicit', intent: 'write the quarterly budget memo', isActive: true, startTime: Date.now(), events: [] },
  trackingEnabled: true,
  heuristicPolicy: {
    version: 1, intentCategoryId: 'deep_work', strictness: 'balanced', setupCompleted: true,
    categoryPolicies: {}, customBlockDomains: [], customAllowDomains: ['allowed.example'],
  },
  relatedDomainMarks: { 'related.example': { count: 1, lastMarkedAt: Date.now() } },
  llmProviderConfig: { providerId: 'openai', model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1/chat/completions' },
};
const sessionData = { llmApiKey: 'sk-synthetic-authority' };

globalThis.fetch = async (_url, options) => {
  fetchCalls += 1;
  lastPrompt = JSON.parse(options.body).messages[0].content;
  if (answer === null) throw new TypeError('Failed to fetch');
  return { ok: true, json: async () => ({ choices: [{ message: { content: answer } }] }) };
};

const area = (data) => ({
  get: (keys, cb) => {
    const list = keys == null ? Object.keys(data) : Array.isArray(keys) ? keys : [keys];
    cb(Object.fromEntries(list.filter(k => k in data).map(k => [k, structuredClone(data[k])])));
  },
  set: (values, cb) => { Object.assign(data, structuredClone(values)); cb?.(); },
  remove: (keys, cb) => { (Array.isArray(keys) ? keys : [keys]).forEach(k => delete data[k]); cb?.(); },
  clear: (cb) => { Object.keys(data).forEach(k => delete data[k]); cb?.(); },
});
const event = { addListener() {} };
globalThis.chrome = {
  idle: { setDetectionInterval() {}, onStateChanged: event },
  commands: { onCommand: event },
  runtime: { id: 'authority-test', lastError: undefined, onMessage: { addListener: fn => messageListeners.push(fn) }, sendMessage() {}, getURL: p => `chrome-extension://authority-test/${p}` },
  alarms: { create() {}, clear() {}, onAlarm: event },
  tabs: {
    onUpdated: { addListener: fn => tabUpdated.push(fn) }, onActivated: event, onRemoved: event,
    get: (id, cb) => { const tab = tabs.get(id) || null; cb?.(tab); return Promise.resolve(tab); },
    query: (_q, cb) => { cb?.([]); return Promise.resolve([]); },
    sendMessage: (id, message, cb) => {
      if (message.type === 'SHOW_INTERVENTION') shown.push(id);
      if (message.type === 'SHOW_CHECKIN') (message.lockAt ? warned : checkinsShown).push(id);
      cb?.({ shown: true });
    },
    update: (_id, _props, cb) => cb?.(), group: () => Promise.resolve(1),
  },
  tabGroups: { update: () => Promise.resolve(), get: () => Promise.resolve() },
  storage: { local: area(storageData), session: area(sessionData), onChanged: event },
};

const { reloadConfig } = await import('../background.js');
await reloadConfig();
const settle = () => new Promise(resolve => setTimeout(resolve, 30));

async function visit(id, url, pageTitle = 'A page') {
  tabs.set(id, { id, url });
  for (const listener of tabUpdated) listener(id, { status: 'complete' }, { id, url });
  const signals = { type: 'CONTENT_EVENT', payload: { actionType: 'PAGE_SIGNALS', url, pageTitle, pageText: 'snippet text' } };
  for (const listener of messageListeners) listener(signals, { id: 'authority-test', tab: { id }, url }, () => {});
  await settle();
  await settle();
}

test('explicit allow is never sent to the AI and never locks', async () => {
  await visit(1, 'https://allowed.example/page');
  assert.equal(fetchCalls, 0);
  assert.deepEqual(shown, []);
});

test('related correction is never sent to the AI and never locks', async () => {
  await visit(2, 'https://sub.related.example/page');
  assert.equal(fetchCalls, 0);
  assert.deepEqual(shown, []);
});

const setStrictness = async (strictness) => {
  storageData.activeSession.checkins = undefined;
  storageData.activeSession.lockWarnings = undefined;
  storageData.activeSession.heuristicPolicy = { ...storageData.heuristicPolicy, strictness };
};

test('Balanced: a confident AI drift gets the 30 second warning, and the provider sees origin and title only', async () => {
  await visit(3, 'https://unlisted.example/page?q=secret', 'Cat videos');
  assert.equal(fetchCalls, 1);
  assert.deepEqual(shown, [], 'no lock before the countdown');
  assert.deepEqual(warned, [3]);
  assert.match(lastPrompt, /"current_origin":"https:\/\/unlisted\.example","page_title":"Cat videos"/);
  assert.doesNotMatch(lastPrompt, /secret|snippet text|allowed\.example/);
});

test('a page is judged once: a second tab and dwell reports reuse the verdict', async () => {
  const before = fetchCalls;
  await visit(10, 'https://same-url.example/page');
  await visit(11, 'https://same-url.example/page');
  for (const listener of messageListeners) listener({ type: 'CONTENT_EVENT', payload: { actionType: 'PAGE_DWELL', url: 'https://same-url.example/page', dwellMs: 30_000, dwellDeltaMs: 30_000 } }, { id: 'authority-test', tab: { id: 11 }, url: 'https://same-url.example/page' }, () => {});
  await settle();
  assert.equal(fetchCalls - before, 1);
  assert.ok(warned.includes(10) && warned.includes(11), 'both tabs are warned');
});

test('Strict locks at once and Relaxed only asks', async () => {
  await setStrictness('strict');
  await visit(20, 'https://strict.example/');
  assert.deepEqual(shown, [20]);
  await setStrictness('relaxed');
  await visit(21, 'https://relaxed.example/');
  assert.deepEqual(shown, [20]);
  assert.deepEqual(checkinsShown, [21]);
});

test('an aligned or unsure page is silent even where the rules would lock or ask', async () => {
  await setStrictness('strict');
  for (const [id, url, reply] of [
    [30, 'https://www.netflix.com/title/1', '{"aligned": true, "confidence": 0.95}'],
    [31, 'https://www.netflix.com/title/2', '{"aligned": false, "confidence": 0.5}'],
  ]) {
    answer = reply;
    await visit(id, url);
    assert.ok(!shown.includes(id) && !checkinsShown.includes(id) && !warned.includes(id), reply);
  }
});

test('when the AI cannot answer, the rules decide the page', async () => {
  storageData.heuristicPolicy.categoryPolicies = { streaming: 'block' };
  await setStrictness('strict');
  answer = null;
  await visit(40, 'https://www.netflix.com/title/3');
  assert.ok(shown.includes(40));
});
