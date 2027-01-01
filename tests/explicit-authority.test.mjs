import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';

// Chrome always has crypto; Node 18 has no global one.
globalThis.crypto ??= webcrypto;

// Optional AI must never overrule an explicit allow or a related correction.
let fetchCalls = 0;
let lastPrompt = '';
let answer = '{"aligned": false, "confidence": 0.99}';
const warned = [];
const shown = [];
const hidden = [];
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
      if (message.type === 'HIDE_CHECKIN') hidden.push(id);
      if (message.type === 'SHOW_CHECKIN') (message.lockAt ? warned : checkinsShown).push(id);
      cb?.({ shown: true });
    },
    update: (_id, _props, cb) => cb?.(), group: () => Promise.resolve(1),
  },
  tabGroups: { update: () => Promise.resolve(), get: () => Promise.resolve() },
  storage: { local: area(storageData), session: area(sessionData), onChanged: event },
};

const { reloadConfig } = await import('../background.js');
const { LATE_TITLE_WAIT_MS } = await import('../worker/constants.js');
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

test('a warning goes away when the page turns out to fit', async () => {
  await setStrictness('balanced');
  answer = '{"aligned": false, "confidence": 0.95}';
  await visit(50, 'https://late.example/watch', 'Loading the video');
  assert.ok(warned.includes(50));
  assert.ok(storageData.activeSession.lockWarnings['late.example']);
  answer = '{"aligned": true, "confidence": 0.95}';
  await visit(50, 'https://late.example/watch', 'How to write a budget memo');
  assert.deepEqual(storageData.activeSession.lockWarnings, {});
  assert.equal(storageData.activeSession.checkins.pending[50], undefined);
  assert.deepEqual(hidden, [50]);
});

test('a page that only shows the site name is judged once it has had time to set its title', async (t) => {
  await setStrictness('strict');
  answer = '{"aligned": false, "confidence": 0.95}';
  const before = fetchCalls;
  const later = [];
  const real = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...rest) => (ms === LATE_TITLE_WAIT_MS ? later.push(fn) : real(fn, ms, ...rest)));
  await visit(51, 'https://www.videos.example/watch', 'Videos');
  assert.equal(fetchCalls, before);
  assert.ok(!shown.includes(51));
  assert.ok(later.length);
  for (const fn of later) fn();
  await settle();
  await settle();
  assert.equal(fetchCalls, before + 1, 'a page that keeps the bare title is still judged');
  assert.ok(shown.includes(51));
});

test('when the AI cannot answer, the rules decide the page', async () => {
  storageData.heuristicPolicy.categoryPolicies = { streaming: 'block' };
  await setStrictness('strict');
  answer = null;
  await visit(40, 'https://www.netflix.com/title/3');
  assert.ok(shown.includes(40));
});
