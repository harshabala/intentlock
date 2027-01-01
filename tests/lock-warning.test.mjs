import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { activeElapsedMs, budgetEndsAt } from '../session-metrics.js';

// Balanced warns for 30 seconds before a drift lock, and the time budget waits while a lock is on screen.
const MIN = 60_000;
const NUDGE = 'intentlock-lock-warning:';
const tabs = new Map();
const alarms = new Map();
const listeners = { idle: [], activated: [], updated: [], alarm: [], message: [] };
let sent = [];
let cardShows = true;
let activeTab = null;

const local = {};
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
const on = (name) => ({ addListener: fn => listeners[name].push(fn) });
globalThis.chrome = {
  idle: { setDetectionInterval() {}, onStateChanged: on('idle') },
  commands: { onCommand: event },
  runtime: { id: 'warning-test', lastError: undefined, onMessage: on('message'), sendMessage() {}, getURL: p => `chrome-extension://warning-test/${p}` },
  alarms: { create: (name, info) => alarms.set(name, info), clear: name => alarms.delete(name), get: (name, cb) => cb?.(alarms.get(name)), onAlarm: on('alarm') },
  tabs: {
    onUpdated: on('updated'), onActivated: on('activated'), onRemoved: event,
    get: (id, cb) => { const tab = tabs.get(id) || null; cb?.(tab); return Promise.resolve(tab); },
    query: (q, cb) => { const found = q?.active && activeTab ? [tabs.get(activeTab)] : []; cb?.(found); return Promise.resolve(found); },
    sendMessage: (id, message, cb) => {
      sent.push({ id, ...message });
      cb?.({ shown: message.type === 'SHOW_CHECKIN' ? cardShows : true });
    },
    update: (_id, _props, cb) => cb?.(), group: () => Promise.resolve(1),
  },
  tabGroups: { update: () => Promise.resolve(), get: () => Promise.resolve() },
  storage: { local: area(local), session: area({}), onChanged: event },
};

const { reloadConfig } = await import('../background.js');
const settle = () => new Promise(resolve => setTimeout(resolve, 30));
const of = (type) => sent.filter(message => message.type === type);
const cards = () => of('SHOW_CHECKIN');
const locks = () => of('SHOW_INTERVENTION').map(({ id }) => id);

async function begin({ strictness = 'balanced', session = {}, policy = {} } = {}) {
  Object.assign(local, {
    trackingEnabled: true,
    interventionStates: undefined,
    activeSession: { id: `s-${Math.random()}`, intent: 'write the quarterly budget memo', isActive: true, startTime: Date.now(), events: [], ...session },
    heuristicPolicy: { version: 1, intentCategoryId: 'deep_work', strictness, setupCompleted: true, categoryPolicies: {}, customBlockDomains: [], customAllowDomains: [], ...policy },
  });
  for (const key of Object.keys(local)) if (local[key] === undefined || /intervention/i.test(key)) delete local[key];
  await reloadConfig();
}

async function activate(id, url, more = {}) {
  activeTab = id;
  tabs.set(id, { id, url, active: true, ...more });
  for (const listener of listeners.activated) listener({ tabId: id });
  await settle();
}

// Coming back from idle straight to an off-intent site is a drift lock.
async function drift(id = 1, url = 'https://unlisted.example/page', more = {}) {
  for (const state of ['idle', 'active']) {
    for (const listener of listeners.idle) listener(state);
    await settle();
  }
  local.activeSession.events = [];
  await activate(id, url, more);
}

async function runOut(host = 'unlisted.example') {
  const warning = local.activeSession.lockWarnings?.[host];
  if (warning) warning.lockAt = Date.now() - 1;
  for (const listener of listeners.alarm) listener({ name: `${NUDGE}${host}` });
  await settle();
}

async function send(message, tabId) {
  const sender = { id: 'warning-test', tab: tabs.get(tabId), url: tabs.get(tabId).url, frameId: 0 };
  let reply;
  for (const listener of listeners.message) listener(message, sender, value => { reply = value; });
  await settle();
  return reply;
}

beforeEach(() => {
  sent = [];
  cardShows = true;
  activeTab = null;
  tabs.clear();
  alarms.clear();
});

test('Balanced shows a 30 second countdown first and locks when it runs out', async () => {
  await begin();
  const before = Date.now();
  await drift();
  assert.equal(cards().length, 1);
  assert.deepEqual(locks(), []);
  const { lockAt } = cards()[0];
  assert.ok(lockAt >= before + 30_000 && lockAt <= Date.now() + 30_000);
  assert.equal(alarms.get(`${NUDGE}unlisted.example`).when, lockAt);
  await runOut();
  assert.deepEqual(locks(), [1]);
  assert.deepEqual(local.activeSession.lockWarnings, {});
});

test('closing a warned tab ends it: no lock opens in a tab of its own', async () => {
  await begin();
  await drift();
  tabs.delete(1);
  let created = 0;
  chrome.tabs.create = (_props, cb) => { created += 1; cb?.({ id: 99 }); };
  await runOut();
  delete chrome.tabs.create;
  assert.equal(created, 0);
  assert.deepEqual(locks(), []);
  assert.equal(local.interventionStates, undefined);
});

test('an early alarm waits for the stored deadline', async () => {
  await begin();
  await drift();
  for (const listener of listeners.alarm) listener({ name: `${NUDGE}unlisted.example` });
  await settle();
  assert.deepEqual(locks(), []);
});

test('answering that the page fits the intent cancels the lock', async () => {
  await begin();
  await drift();
  const reply = await send({ type: 'CHECKIN_ANSWER', id: cards()[0].id, answer: 'yes', reason: 'synthetic reason' }, 1);
  assert.equal(reply.ok, true);
  await runOut();
  assert.deepEqual(locks(), []);
});

test('a tab that left the site is not locked when the countdown ends', async () => {
  await begin();
  await drift();
  tabs.set(1, { id: 1, url: 'https://elsewhere.example/', active: true });
  await runOut();
  assert.deepEqual(locks(), []);
});

test('Strict, and a page that cannot show the card, lock at once', async () => {
  await begin({ strictness: 'strict' });
  await drift();
  assert.equal(cards().length, 0);
  assert.deepEqual(locks(), [1]);

  sent = [];
  cardShows = false;
  await begin();
  await drift(2);
  assert.deepEqual(locks(), [2]);
});

test('a site on the block list locks at once in Balanced', async () => {
  await begin({ policy: { customBlockDomains: ['blocked.example'] } });
  await drift(3, 'https://blocked.example/');
  assert.equal(cards().length, 0);
  assert.deepEqual(locks(), [3]);
});

test('the budget waits while the lock is on the tab in front, and only then', async () => {
  await begin({ strictness: 'strict', session: { timeBudget: 30 } });
  await drift();
  assert.deepEqual(locks(), [1]);
  assert.ok(Number.isFinite(local.activeSession.lockedAt), 'the clock stopped');
  assert.equal(alarms.has('intentlock-budget-alarm'), false);

  // Ten minutes in front of the lock, then another tab.
  local.activeSession.lockedAt -= 10 * MIN;
  local.activeSession.startTime -= 10 * MIN;
  assert.ok(activeElapsedMs(local.activeSession) < 5000);
  await activate(9, 'chrome://newtab/');
  const session = local.activeSession;
  assert.equal(session.lockedAt ?? null, null);
  assert.ok(session.pausedMs >= 10 * MIN && session.pausedMs < 10 * MIN + 5000);
  assert.equal(alarms.get('intentlock-budget-alarm').when, budgetEndsAt(session));
});

test('a tab that is already leaving gets no warning', async () => {
  await begin();
  await drift(1, 'https://unlisted.example/page', { pendingUrl: 'https://work.example/report' });
  assert.equal(cards().length, 0);
  assert.deepEqual(locks(), []);
});
