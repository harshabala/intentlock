import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { privacyChrome } from './helpers/privacy-chrome.mjs';
import { buildDefaultPolicy } from '../heuristic-policy.js';

const MIN = 60_000;
const BUDGET_ALARM = 'intentlock-budget-alarm';
const h = privacyChrome();
const alarms = new Map();
const tabs = new Map();
const seen = { messages: [], updates: [], created: [], removed: [], groups: [], icons: [] };
h.chrome.alarms = {
  onAlarm: { addListener() {} },
  create: (name, info) => alarms.set(name, info),
  clear: (name) => alarms.delete(name),
  get: (name, cb) => cb(alarms.get(name)),
};
Object.assign(h.chrome.tabs, {
  get: (id, cb) => { const tab = tabs.get(id) || null; cb?.(tab); return Promise.resolve(tab); },
  query: (q, cb) => { const list = [...tabs.values()].filter(tab => (!q.active || tab.active) && (q.windowId === undefined || tab.windowId === q.windowId)); cb?.(list); return Promise.resolve(list); },
  sendMessage: (id, message, cb) => { seen.messages.push({ id, ...message });
    if (deadTabs.has(id)) { h.chrome.runtime.lastError = { message: 'Receiving end does not exist.' }; cb?.(); h.chrome.runtime.lastError = undefined; return; }
    cb?.({ shown: overlayShows }); },
  update: (id, props, cb) => { seen.updates.push({ id, ...props }); cb?.({ id, ...props }); },
  create: (props, cb) => { seen.created.push(props.url); cb?.({ id: 99, ...props }); },
  remove: (id, cb) => { seen.removed.push(id); cb?.(); },
  group: () => Promise.resolve(5),
});
h.chrome.tabGroups = { update: (id, props) => { seen.groups.push({ id, ...props }); return Promise.resolve(); }, get: () => Promise.resolve() };
h.chrome.action = { setIcon: (details, cb) => { seen.icons.push(details.path); cb?.(); } };
let overlayShows = true;
const deadTabs = new Set();
globalThis.chrome = h.chrome;
const worker = await import('../background.js');
const queue = await import('../storage-queue.js');
const { clearDriftCache, getDriftCacheSize, setCachedDrift } = await import('../drift-cache.js');
await queue.enqueueStorageMutation(() => {});
await worker.reloadConfig();
const client = await import('../storage-client.js');
await client.initializeStorageClient();

const settle = async () => { for (let i = 0; i < 4; i++) { await new Promise(r => setTimeout(r, 5)); await queue.enqueueStorageMutation(() => {}); } };
const mutate = (message) => client.sendStorageAction(message);
const epoch = () => h.local.privacyMutationState.epoch;
const content = (id, url) => ({ id: 'privacy-test', tab: { id }, url });
const trace = () => h.local.decisionTrace || [];
const lock = (reason, tabId = 4) => worker.triggerIntervention(reason, tabId);

async function start(extra = {}) {
  await settle();
  h.local.trackingEnabled = true;
  delete h.local.interventionStates;
  tabs.clear();
  tabs.set(4, { id: 4, url: 'https://unrelated.example/private/path?q=secret', active: true });
  overlayShows = true;
  const session = { id: `s-${Math.random()}`, intent: 'write the quarterly budget memo', isActive: true, startTime: Date.now(), events: [], ...extra };
  await mutate({ type: 'SESSION_STARTED', session });
  await settle();
  h.local.decisionTrace = [];
  for (const list of Object.values(seen)) list.length = 0;
  return h.local.activeSession;
}
async function visit(url, extra = {}, id = 4) {
  tabs.set(id, { id, url, active: true });
  await h.send({ type: 'CONTENT_EVENT', payload: { actionType: 'PAGE_SIGNALS', url, pageTitle: '', pageText: '', ...extra } }, content(id, url));
  await settle();
}
async function dwell(url, ms = 30_000) {
  await h.send({ type: 'CONTENT_EVENT', payload: { actionType: 'PAGE_DWELL', url, dwellMs: ms, dwellDeltaMs: ms } }, content(4, url));
  await settle();
}

test('mutations need an extension page and a current epoch, and change nothing otherwise', async () => {
  const session = await start({ timeBudget: 30 });
  h.local.sessionHistory = [{ id: 'done', intent: 'x', startTime: Date.now() - MIN, endTime: Date.now() }];
  const before = structuredClone({ session: h.local.activeSession, history: h.local.sessionHistory });
  for (const message of [
    { type: 'EXTEND_SESSION', sessionId: session.id, minutes: 5 },
    { type: 'REFINE_INTENT', sessionId: session.id, intent: 'another task' },
    { type: 'GRANT_EXCEPTION', sessionId: session.id, host: 'a.example', minutes: 5 },
    { type: 'SAVE_OUTCOME', sessionId: 'done', outcome: 'note' },
    { type: 'CLEAR_TRACE' },
  ]) {
    assert.equal((await h.send(message)).status, 'error', `${message.type} without an epoch`);
    assert.equal((await h.send({ ...message, epoch: epoch() + 1 })).status, 'error', `${message.type} with a wrong epoch`);
    assert.equal((await h.send({ ...message, epoch: epoch() }, content(4, 'https://a.example/'))).status, 'error', `${message.type} from a web page`);
  }
  for (const type of ['GET_TRACE', 'GET_ENGINE_STATUS', 'TEST_ENGINE', 'LIST_MODELS', 'ICON_THEME']) {
    assert.equal((await h.send({ type, dark: true }, content(4, 'https://a.example/'))).status, 'error', `${type} from a web page`);
  }
  assert.deepEqual({ session: h.local.activeSession, history: h.local.sessionHistory }, before);
});

test('console.html is a trusted page and the retired analytics.html is not', async () => {
  const from = page => h.send({ type: 'GET_TRACE' }, { id: 'privacy-test', url: `chrome-extension://privacy-test/${page}` });
  assert.equal((await from('console.html')).status, 'ok');
  assert.equal((await from('analytics.html')).status, 'error');
});

test('EXTEND_SESSION adds to a running budget and moves the alarm', async () => {
  const session = await start({ timeBudget: 30 });
  const reply = await mutate({ type: 'EXTEND_SESSION', sessionId: session.id, minutes: 5 });
  assert.equal(reply.session.timeBudget, 35);
  assert.equal(alarms.get(BUDGET_ALARM).when, session.startTime + 35 * MIN);
  for (const bad of [{ minutes: 7 }, { minutes: '5' }, { minutes: 5, sessionId: 'other' }, { minutes: 5, sessionId: undefined }]) {
    await assert.rejects(mutate({ type: 'EXTEND_SESSION', sessionId: session.id, ...bad }));
  }
  assert.equal(h.local.activeSession.timeBudget, 35);
});

test('EXTEND_SESSION over budget counts from now and clears only the budget lock', async () => {
  const session = await start({ timeBudget: 30, startTime: Date.now() - 42 * MIN - 5000 });
  tabs.set(6, { id: 6, url: 'https://drift.example/', active: false });
  await lock('Time budget exceeded.');
  await lock('Your recent browsing no longer matches.', 6);
  await settle();
  const states = Object.values(h.local.interventionStates);
  assert.deepEqual(states.map(state => state.kind).sort(), ['budget', 'drift']);
  assert.equal(states.find(state => state.kind === 'budget').timeLeftMs, 0);
  seen.messages.length = 0;
  const reply = await mutate({ type: 'EXTEND_SESSION', sessionId: session.id, minutes: 10 });
  await settle();
  assert.equal(reply.session.timeBudget, 53, '42:05 rounds up to 43, plus 10');
  assert.deepEqual(Object.values(h.local.interventionStates).map(state => state.kind), ['drift']);
  assert.deepEqual(seen.messages.filter(m => m.type === 'HIDE_INTERVENTION').map(m => m.id), [4]);
  assert.ok(alarms.get(BUDGET_ALARM).when > Date.now() + 10 * MIN);
});

test('"Continue anyway" stops the budget lock everywhere until the budget is extended', async () => {
  const session = await start({ timeBudget: 30, startTime: Date.now() - 42 * MIN });
  tabs.set(6, { id: 6, url: 'https://second.example/', active: false });
  tabs.set(7, { id: 7, url: 'https://drift.example/', active: false });
  await lock('Time budget exceeded.');
  await lock('Time budget exceeded.', 6);
  await lock('Drift.', 7);
  await settle();
  const { nonce } = Object.values(h.local.interventionStates).find(state => state.originalTabId === 4);
  const reply = await h.send({ type: 'INTERVENTION_TRANSITION', transition: 'override', sessionId: session.id, nonce, reflection: 'Two more minutes to finish the memo.' }, content(4, 'https://unrelated.example/'));
  assert.equal(reply.ok, true, reply.error);
  await settle();
  assert.deepEqual(Object.values(h.local.interventionStates).map(state => state.kind), ['drift']);

  await lock('Time budget exceeded.');
  await mutate({ type: 'PAUSE_SESSION', sessionId: session.id, paused: true });
  await mutate({ type: 'PAUSE_SESSION', sessionId: session.id, paused: false });
  await settle();
  assert.deepEqual(Object.values(h.local.interventionStates).map(state => state.kind), ['drift']);

  await mutate({ type: 'EXTEND_SESSION', sessionId: session.id, minutes: 5 });
  h.local.activeSession.startTime -= 10 * MIN;
  await lock('Time budget exceeded.');
  assert.ok(Object.values(h.local.interventionStates).some(state => state.kind === 'budget'), 'the extended budget locks again');
});

test('EXTEND_SESSION gives a replaced tab its page back', async () => {
  const session = await start({ timeBudget: 1, startTime: Date.now() - 2 * MIN });
  overlayShows = false;
  await lock('Time budget exceeded.');
  await settle();
  assert.match(seen.updates.at(-1).url, /intervention\.html$/);
  await mutate({ type: 'EXTEND_SESSION', sessionId: session.id, minutes: 5 });
  assert.deepEqual(seen.updates.at(-1), { id: 4, url: 'https://unrelated.example/private/path?q=secret' });
  assert.equal(h.local.interventionStates, undefined);
});

test('EXTEND_SESSION works while paused and needs a budget', async () => {
  const session = await start({ timeBudget: 30 });
  await mutate({ type: 'PAUSE_SESSION', sessionId: session.id, paused: true });
  const reply = await mutate({ type: 'EXTEND_SESSION', sessionId: session.id, minutes: 5 });
  assert.equal(reply.session.timeBudget, 35);
  assert.equal(alarms.has(BUDGET_ALARM), false, 'a paused timer has no alarm');
  await mutate({ type: 'PAUSE_SESSION', sessionId: session.id, paused: false });
  assert.ok(alarms.get(BUDGET_ALARM).when >= session.startTime + 35 * MIN);
  const open = await start({ timeBudget: null });
  await assert.rejects(mutate({ type: 'EXTEND_SESSION', sessionId: open.id, minutes: 5 }), /no time budget/);
});

test('REFINE_INTENT rewrites the intent, drops old verdicts and renames the tab group', async () => {
  const session = await start({ heuristicPolicy: buildDefaultPolicy('deep_work', 'balanced'),
    events: [{ actionType: 'PAGE_LOAD', url: 'https://github.com', timestamp: Date.now(), intentMatch: true }] });
  h.local.activeSession.lastCheck = { host: 'github.com', score: 1, verdict: 'aligned', engine: 'rules', ms: 1, at: 1 };
  setCachedDrift('k', { isAligned: true, confidence: 1 });
  const reply = await mutate({ type: 'REFINE_INTENT', sessionId: session.id, intent: '  fix the checkout bug in the repository  ' });
  assert.equal(reply.session.intent, 'fix the checkout bug in the repository');
  assert.equal(reply.session.heuristicPolicy.intentCategoryId, 'coding');
  assert.equal('lastCheck' in h.local.activeSession, false);
  assert.equal(h.local.activeSession.events[0].intentMatch, false);
  assert.equal(getDriftCacheSize(), 0);
  assert.deepEqual(seen.groups, [{ id: 5, title: 'fix the checkout bug in ...' }]);
  await settle();
  assert.equal(JSON.stringify(trace()).includes('checkout'), false, 'the trace never repeats the intent');
  for (const intent of ['   ', 7, 'x'.repeat(4001)]) await assert.rejects(mutate({ type: 'REFINE_INTENT', sessionId: session.id, intent }));
  await assert.rejects(mutate({ type: 'REFINE_INTENT', sessionId: 'other', intent: 'valid' }));
  assert.equal(h.local.activeSession.intent, 'fix the checkout bug in the repository');
});

test('GRANT_EXCEPTION uses the override cooldown for one host and counts as an override', async () => {
  const policy = { ...buildDefaultPolicy('deep_work', 'balanced'), customBlockDomains: ['blocked.example', 'other.example'] };
  const session = await start({ heuristicPolicy: policy });
  await mutate({ type: 'GRANT_EXCEPTION', sessionId: session.id, host: 'www.Blocked.example', minutes: 5 });
  const [[host, until]] = h.local.overrideCooldowns;
  assert.equal(host, 'blocked.example');
  assert.ok(Math.abs(until - Date.now() - 5 * MIN) < 2000);
  assert.equal(h.local.activeSession.metrics.overrideCount, 1);
  await visit('https://blocked.example/a');
  assert.equal(h.local.interventionStates, undefined, 'the allowed host does not lock');
  await visit('https://other.example/a');
  assert.equal(Object.values(h.local.interventionStates).length, 1, 'other hosts still do');
  const granted = trace().find(entry => entry.type === 'user_block');
  assert.equal(granted.host, 'blocked.example');
  assert.deepEqual(granted.payload, { action: 'exception', minutes: 5 });
  for (const bad of [{ host: 'com' }, { host: 'https://a.example/path' }, { host: 'a.example/path' }, { host: 'a.example:80' }, { host: '' }, { host: 7 }, { minutes: 60 }]) {
    await assert.rejects(mutate({ type: 'GRANT_EXCEPTION', sessionId: session.id, host: 'a.example', minutes: 5, ...bad }), undefined, JSON.stringify(bad));
  }
  await assert.rejects(mutate({ type: 'GRANT_EXCEPTION', sessionId: 'other', host: 'a.example', minutes: 5 }));
  assert.equal(h.local.overrideCooldowns.length, 1);
});

test('SAVE_OUTCOME stores a bounded, redacted note on the finished session', async () => {
  const session = await start();
  await mutate({ type: 'END_ACTIVE_SESSION', sessionId: session.id });
  const entry = () => h.local.sessionHistory.find(item => item.id === session.id);
  await mutate({ type: 'SAVE_OUTCOME', sessionId: session.id, outcome: '  Sent the draft, password=hunter2 ' });
  assert.equal(entry().outcome, 'Sent the draft, password=[redacted]');
  await assert.rejects(mutate({ type: 'SAVE_OUTCOME', sessionId: session.id, outcome: 'x'.repeat(281) }));
  await assert.rejects(mutate({ type: 'SAVE_OUTCOME', sessionId: session.id, outcome: 7 }));
  await assert.rejects(mutate({ type: 'SAVE_OUTCOME', sessionId: 'missing', outcome: 'note' }));
  assert.equal(entry().outcome, 'Sent the draft, password=[redacted]');
  await mutate({ type: 'SAVE_OUTCOME', sessionId: session.id, outcome: '' });
  assert.equal('outcome' in entry(), false);
});

test('rule checks set lastCheck and trace hostnames only', async () => {
  await start();
  await visit('https://docs.example/budget/q3?token=synthetic-secret', { pageTitle: 'Synthetic private title' });
  const check = h.local.activeSession.lastCheck;
  assert.equal(check.host, 'docs.example');
  assert.equal(check.verdict, 'aligned');
  assert.equal(check.score, 1);
  assert.equal(check.engine, 'rules');
  assert.ok(Number.isFinite(check.ms) && check.ms >= 0 && Math.abs(check.at - Date.now()) < 5000);
  await visit('https://unlisted.example/other');
  assert.equal(h.local.activeSession.lastCheck.score, null, 'a page the rules cannot judge has no score');
  assert.equal(h.local.activeSession.lastCheck.verdict, 'uncertain');
  const { entries } = await h.send({ type: 'GET_TRACE' });
  assert.deepEqual(entries.map(entry => [entry.type, entry.host, entry.verdict]),
    [['ai_trace', 'unlisted.example', 'uncertain'], ['ai_trace', 'docs.example', 'aligned']]);
  assert.deepEqual(Object.keys(entries[0]).sort(), ['at', 'engine', 'host', 'id', 'message', 'model', 'ms', 'payload', 'score', 'type', 'verdict'].sort());
  const stored = JSON.stringify([entries, h.local.activeSession.lastCheck]);
  for (const text of ['synthetic-secret', 'Synthetic private title', '/budget', '/other', 'quarterly']) assert.equal(stored.includes(text), false, text);
  await dwell('https://unlisted.example/other');
  assert.equal(trace().length, 2, 'an unchanged repeat check is not traced again');
});

test('a policy lock carries kind, rule and category, and is traced once', async () => {
  const policy = { ...buildDefaultPolicy('deep_work', 'balanced'), customBlockDomains: ['blocked.example'] };
  const session = await start({ timeBudget: 30, heuristicPolicy: policy });
  await visit('https://sub.blocked.example/a?b=c');
  let [state] = Object.values(h.local.interventionStates);
  assert.equal(state.kind, 'policy');
  assert.equal(state.category, null);
  assert.deepEqual(state.rule, { source: 'custom', pattern: 'blocked.example', action: 'block' });
  assert.ok(state.timeLeftMs > 29 * MIN && state.timeLeftMs <= 30 * MIN);
  assert.equal(state.reason, 'You asked me to keep this site closed while you work.');
  assert.equal(h.local.activeSession.lastCheck.verdict, 'blocked');
  assert.equal(trace().length, 1);
  assert.equal(trace()[0].type, 'screen_block');
  assert.equal(trace()[0].score, 0.05);
  await dwell('https://sub.blocked.example/a?b=c', 60_000);
  assert.equal(h.local.activeSession.metrics.minutes, 'd');
  assert.equal(trace().length, 1);

  delete h.local.interventionStates;
  h.local.activeSession.heuristicPolicy = { ...buildDefaultPolicy('deep_work', 'balanced'), categoryPolicies: { streaming: 'block' } };
  await visit('https://www.netflix.com/browse', {}, 8);
  [state] = Object.values(h.local.interventionStates);
  assert.equal(state.sessionId, session.id);
  assert.equal(state.kind, 'policy');
  assert.equal(typeof state.category, 'string');
  assert.deepEqual(state.rule, { source: 'category', pattern: 'netflix.com', action: 'block' });
});

test('TEST_INTERVENTION is a drift lock and explains a refusal with a code', async () => {
  await start({ timeBudget: null });
  assert.deepEqual(await h.send({ type: 'TEST_INTERVENTION' }), { ok: true });
  await settle();
  const [state] = Object.values(h.local.interventionStates);
  assert.equal(state.kind, 'drift');
  assert.equal(state.timeLeftMs, null);
  assert.equal('rule' in state, false);
  tabs.clear();
  assert.equal((await h.send({ type: 'TEST_INTERVENTION' })).code, 'ERR_TAB_RESTRICTED');
  h.local.trackingEnabled = false;
  assert.equal((await h.send({ type: 'TEST_INTERVENTION' })).code, 'ERR_TRACKING_OFF');
  h.local.trackingEnabled = true;
  delete h.local.activeSession;
  assert.equal((await h.send({ type: 'TEST_INTERVENTION' })).code, 'ERR_NO_SESSION');
});

test('TEST_INTERVENTION from our own tab locks the last used website and brings it forward', async () => {
  const run = async (list, sender, dead = []) => {
    await start();
    tabs.clear();
    deadTabs.clear();
    dead.forEach(id => deadTabs.add(id));
    for (const tab of list) tabs.set(tab.id, { windowId: 1, active: false, ...tab });
    const reply = await h.send({ type: 'TEST_INTERVENTION' }, sender);
    await settle();
    deadTabs.clear();
    return { reply, locked: Object.values(h.local.interventionStates || {}).map(state => state.originalTabId), updates: [...seen.updates] };
  };
  const fromTab = (id, page) => ({ id: 'privacy-test', url: `chrome-extension://privacy-test/${page}`, tab: { id, windowId: 1 } });
  const popup = { id: 'privacy-test', url: 'chrome-extension://privacy-test/popup.html' };
  const own = { id: 1, url: 'chrome-extension://privacy-test/console.html', active: true, lastAccessed: 100 };
  const older = { id: 2, url: 'https://older.example/', lastAccessed: 10 };
  const recent = { id: 3, url: 'https://recent.example/private-path?q=1', lastAccessed: 50 };
  const refused = result => {
    assert.equal(result.reply.code, 'ERR_TAB_RESTRICTED');
    assert.deepEqual(result.locked, []);
    assert.deepEqual(result.updates, [], 'the focus stays where it was');
  };

  for (const [page, url] of [['console.html', own.url], ['options.html', 'chrome-extension://privacy-test/options.html'], ['newtab.html', 'chrome://newtab/']]) {
    const result = await run([{ ...own, url }, older, recent], fromTab(1, page));
    assert.deepEqual(result.reply, { ok: true }, page);
    assert.deepEqual(result.locked, [3]);
    assert.deepEqual(result.updates, [{ id: 3, active: true }]);
    assert.deepEqual(trace().map(entry => entry.host), ['recent.example']);
    assert.equal(JSON.stringify(trace()).includes('private-path'), false);
  }

  const skipped = [{ id: 5, url: 'https://secret.example/', incognito: true, lastAccessed: 90 },
    { id: 6, url: 'chrome://settings/', lastAccessed: 91 }, { id: 7, url: 'https://elsewhere.example/', windowId: 2, lastAccessed: 92 }];
  assert.deepEqual((await run([own, older, ...skipped], fromTab(1, 'console.html'))).locked, [2]);
  refused(await run([own, ...skipped], fromTab(1, 'console.html')));
  refused(await run([own, recent, older], fromTab(1, 'console.html'), [3]));

  refused(await run([own, recent], popup));
  const website = await run([{ ...recent, active: true }, older], popup);
  assert.deepEqual(website.reply, { ok: true });
  assert.deepEqual(website.locked, [3]);
  assert.deepEqual(website.updates, []);
});

test('lockStrength moves to a new preset in one write and keeps rules changed by hand', async () => {
  const base = buildDefaultPolicy('deep_work', 'balanced');
  h.local.heuristicPolicy = { ...base, categoryPolicies: { ...base.categoryPolicies, news: 'allow', forums: 'block' },
    customBlockDomains: ['blocked.example'], customAllowDomains: ['ok.example'] };
  const strict = await client.mutateStorage('lockStrength', { strictness: 'strict' });
  const preset = buildDefaultPolicy(null, 'strict').categoryPolicies;
  assert.equal(strict.kept, 2);
  assert.deepEqual(strict.policy, h.local.heuristicPolicy);
  assert.deepEqual(strict.policy.categoryPolicies, { ...preset, news: 'allow', forums: 'block' });
  assert.deepEqual([strict.policy.strictness, strict.policy.intentCategoryId], ['strict', 'deep_work']);
  assert.deepEqual([strict.policy.customBlockDomains, strict.policy.customAllowDomains], [['blocked.example'], ['ok.example']]);

  const mode = await client.mutateStorage('lockStrength', { intentCategoryId: 'research' });
  assert.equal(mode.policy.intentCategoryId, 'research');
  assert.equal(mode.policy.categoryPolicies.news, 'allow');
  assert.equal((await client.mutateStorage('lockStrength', { intentCategoryId: null })).policy.intentCategoryId, null);

  const before = structuredClone(h.local.heuristicPolicy);
  h.failNext(op => op.area === 'local' && op.method === 'set' && op.value.heuristicPolicy);
  await assert.rejects(client.mutateStorage('lockStrength', { intentCategoryId: 'coding', strictness: 'relaxed' }), /synthetic/);
  for (const bad of [{}, { strictness: 'extreme' }, { strictness: 'constructor' }, { strictness: null }, { intentCategoryId: 'nope' }, { strictness: 'strict', extra: 1 }]) {
    await assert.rejects(client.mutateStorage('lockStrength', bad), undefined, JSON.stringify(bad));
  }
  assert.deepEqual(h.local.heuristicPolicy, before);

  delete h.local.heuristicPolicy;
  const fresh = await client.mutateStorage('lockStrength', { strictness: 'relaxed' });
  assert.deepEqual([fresh.kept, fresh.policy.intentCategoryId, fresh.policy.strictness], [0, 'deep_work', 'relaxed']);
  delete h.local.heuristicPolicy;
});

test('an unclear rewritten intent falls back to the stored work mode', async () => {
  h.local.heuristicPolicy = buildDefaultPolicy('research', 'balanced');
  const session = await start({ heuristicPolicy: buildDefaultPolicy('coding', 'balanced') });
  const { session: refined } = await mutate({ type: 'REFINE_INTENT', sessionId: session.id, intent: 'xylophone zebra' });
  assert.equal(refined.heuristicPolicy.intentCategoryId, 'research');
  assert.equal(refined.heuristicPolicy.intentCategoryAssumed, true);
  delete h.local.heuristicPolicy;
});

test('return-to-session needs the live nonce and tab, moves only that tab and records no override', async () => {
  const session = await start();
  await lock('Drift.');
  await settle();
  const [state] = Object.values(h.local.interventionStates);
  const go = (extra, tabId = 4) => h.send({ type: 'INTERVENTION_TRANSITION', transition: 'return-to-session', sessionId: session.id, nonce: state.nonce, ...extra },
    content(tabId, 'https://unrelated.example/'));
  assert.equal((await go({ nonce: 'wrong' })).ok, false);
  assert.equal((await go({ sessionId: 'other' })).ok, false);
  assert.equal((await go({}, 5)).ok, false);
  assert.equal(seen.updates.length, 0);
  assert.equal(Object.keys(h.local.interventionStates).length, 1);
  assert.equal((await go({})).ok, true);
  assert.deepEqual(seen.updates, [{ id: 4, url: 'chrome-extension://privacy-test/newtab.html' }]);
  assert.deepEqual(seen.removed, []);
  assert.equal(h.local.interventionStates, undefined);
  assert.equal(h.local.activeSession.metrics.overrideCount, 0);
  assert.equal(h.local.overrideCooldowns, undefined);
  assert.equal((await go({})).ok, false, 'the nonce is spent');
});

test('OPEN_SITE_POLICIES opens the settings only for a tab that is locked', async () => {
  await start();
  const ask = (tabId) => h.send({ type: 'OPEN_SITE_POLICIES', url: 'https://evil.example/' }, content(tabId, 'https://unrelated.example/'));
  assert.equal((await ask(4)).status, 'error', 'no lock yet');
  await lock('Drift.');
  await settle();
  assert.equal((await ask(5)).status, 'error', 'another tab');
  assert.deepEqual(seen.created, []);
  assert.deepEqual(await ask(4), { status: 'ok' });
  assert.deepEqual(seen.created, ['chrome-extension://privacy-test/options.html#sites']);
});

test('overrides and check-in answers are traced without the reflection text', async () => {
  const session = await start();
  await lock('Drift.');
  await settle();
  const [state] = Object.values(h.local.interventionStates);
  await h.send({ type: 'INTERVENTION_TRANSITION', transition: 'override', sessionId: session.id, nonce: state.nonce, reflection: 'synthetic private reflection' },
    content(4, 'https://unrelated.example/'));
  await settle();
  assert.deepEqual(trace().map(entry => entry.type), ['user_block', 'screen_block']);
  assert.equal(trace()[0].host, 'unrelated.example');
  assert.equal(JSON.stringify(trace()).includes('synthetic private reflection'), false);
});

test('session start, pause, resume, extension and end are traced', async () => {
  const session = await start({ timeBudget: 30 });
  await mutate({ type: 'PAUSE_SESSION', sessionId: session.id, paused: true });
  await mutate({ type: 'PAUSE_SESSION', sessionId: session.id, paused: true });
  await mutate({ type: 'PAUSE_SESSION', sessionId: session.id, paused: false });
  await mutate({ type: 'EXTEND_SESSION', sessionId: session.id, minutes: 5 });
  await mutate({ type: 'END_ACTIVE_SESSION', sessionId: session.id });
  await mutate({ type: 'SESSION_STARTED', session: { ...session, id: 'next' } });
  await settle();
  assert.deepEqual(trace().map(entry => entry.payload.action), ['start', 'end', 'extend', 'resume', 'pause']);
  assert.ok(trace().every(entry => entry.type === 'session' && entry.host === null));
});

test('the trace is bounded, can be cleared, and stays empty while tracking is off', async () => {
  const session = await start({ timeBudget: 30 });
  h.local.decisionTrace = Array.from({ length: 200 }, (_, i) => ({ id: `t${i}`, at: Date.now() - i, type: 'session', message: 'x' }));
  await mutate({ type: 'PAUSE_SESSION', sessionId: session.id, paused: true });
  await settle();
  assert.equal(trace().length, 200);
  assert.equal(trace()[0].payload.action, 'pause');
  assert.deepEqual(await mutate({ type: 'CLEAR_TRACE' }), { status: 'ok' });
  assert.deepEqual(trace(), []);
  h.local.trackingEnabled = false;
  await mutate({ type: 'PAUSE_SESSION', sessionId: session.id, paused: false });
  await visit('https://docs.example/budget');
  assert.deepEqual(trace(), []);
  assert.equal('lastCheck' in h.local.activeSession, false);
});

test('active minutes accrue per class, exclude pauses and reach the history entry', async () => {
  const session = await start();
  await dwell('https://docs.example/budget', 60_000);
  await dwell('https://unlisted.example/', 45_000);
  assert.equal(h.local.activeSession.metrics.minutes, 'a');
  await mutate({ type: 'PAUSE_SESSION', sessionId: session.id, paused: true });
  await dwell('https://unlisted.example/', 60_000);
  assert.equal(h.local.activeSession.metrics.minutes, 'a');
  await mutate({ type: 'PAUSE_SESSION', sessionId: session.id, paused: false });
  await dwell('https://unlisted.example/', 15_000);
  assert.equal(h.local.activeSession.metrics.minutes, 'al');
  await mutate({ type: 'END_ACTIVE_SESSION', sessionId: session.id });
  assert.equal(h.local.sessionHistory.find(entry => entry.id === session.id).minutes, 'al');
});

test('history keeps the paused time and counts budget locks apart', async () => {
  const now = Date.now();
  const session = await start({ timeBudget: 30, startTime: now - 60 * MIN, pausedMs: 10 * MIN });
  tabs.set(6, { id: 6, url: 'https://drift.example/', active: false });
  await lock('Time budget exceeded.');
  await lock('Drift.', 6);
  await dwell('https://docs.example/budget', 1000);
  await mutate({ type: 'PAUSE_SESSION', sessionId: session.id, paused: true });
  h.local.activeSession.pausedAt -= 5 * MIN;
  await mutate({ type: 'END_ACTIVE_SESSION', sessionId: session.id });
  const entry = h.local.sessionHistory.find(item => item.id === session.id);
  assert.ok(Math.abs(entry.pausedMs - 15 * MIN) < 2000, 'the open pause is included');
  assert.equal(entry.interventionCount, 2);
  assert.equal(entry.budgetLockCount, 1);

  const older = await start({ timeBudget: 30 });
  delete h.local.activeSession.metrics.budgetLockCount;
  await lock('Time budget exceeded.');
  await mutate({ type: 'END_ACTIVE_SESSION', sessionId: older.id });
  const unknown = h.local.sessionHistory.find(item => item.id === older.id);
  assert.equal(unknown.pausedMs, 0);
  assert.equal(unknown.interventionCount, 1);
  assert.equal('budgetLockCount' in unknown, false);
});

test('ICON_THEME sets and remembers the toolbar icon', async () => {
  seen.icons.length = 0;
  assert.equal((await h.send({ type: 'ICON_THEME', dark: true })).status, 'ok');
  assert.equal((await h.send({ type: 'ICON_THEME', dark: true })).status, 'ok');
  assert.deepEqual(seen.icons, [{ 16: 'icons/dark/16.png', 32: 'icons/dark/32.png', 48: 'icons/dark/48.png', 128: 'icons/dark/128.png' }]);
  assert.equal(h.local.iconDark, true);
  assert.equal((await h.send({ type: 'ICON_THEME', dark: 'yes' })).status, 'error');
  await h.send({ type: 'ICON_THEME', dark: false });
  assert.equal(seen.icons.at(-1)[16], 'icons/light/16.png');
});

test('reduceDither is a validated preference', async () => {
  await client.mutateStorage('reduceDither', { enabled: true });
  assert.equal(h.local.reduceDither, true);
  await assert.rejects(client.mutateStorage('reduceDither', { enabled: 'yes' }));
  await assert.rejects(client.mutateStorage('reduceDither', { enabled: false, extra: 1 }));
  assert.equal(h.local.reduceDither, true);
});

test('a worker restart keeps the unfinished minute and reapplies the icon', () => {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { privacyChrome } from './tests/helpers/privacy-chrome.mjs';
    const h = privacyChrome({ iconDark: true, activeSession: { id: 'r', intent: 'quarterly budget memo', isActive: true, startTime: Date.now(), events: [],
      metrics: { activeMs: 105000, alignedActiveMs: 105000, interventionCount: 0, overrideCount: 0, domains: {}, minutes: 'a', minuteTally: { a: 45000, l: 0, d: 0 } } } });
    const icons = [];
    h.chrome.action = { setIcon: (d, cb) => { icons.push(d.path[16]); cb?.(); } };
    globalThis.chrome = h.chrome;
    const worker = await import('./background.js');
    const queue = await import('./storage-queue.js');
    const settle = async () => { for (let i = 0; i < 5; i++) { await new Promise(r => setTimeout(r, 5)); await queue.enqueueStorageMutation(() => {}); } };
    await settle();
    const url = 'https://docs.example/budget';
    await h.send({ type: 'CONTENT_EVENT', payload: { actionType: 'PAGE_DWELL', url, dwellMs: 15000, dwellDeltaMs: 15000 } }, { id: 'privacy-test', tab: { id: 4 }, url });
    await settle();
    console.log(JSON.stringify({ icons, minutes: h.local.activeSession.metrics.minutes }));
  `], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout.trim().split('\n').at(-1)), { icons: ['icons/dark/16.png'], minutes: 'aa' });
});

test('deleting all data removes the trace, and work queued before it cannot write it back', async () => {
  const session = await start({ timeBudget: 30 });
  await visit('https://docs.example/budget');
  assert.ok(trace().length > 0);
  const oldEpoch = epoch();
  const deletion = h.send({ type: 'DELETE_ALL_DATA' });
  const late = h.send({ type: 'EXTEND_SESSION', sessionId: session.id, minutes: 5, epoch: oldEpoch });
  assert.equal((await deletion).status, 'ok');
  assert.equal((await late).status, 'error');
  await settle();
  assert.equal(h.local.decisionTrace, undefined);
  assert.equal(h.local.activeSession, undefined);
  for (const message of [{ type: 'CLEAR_TRACE' }, { type: 'SAVE_OUTCOME', sessionId: session.id, outcome: 'x' }]) {
    assert.equal((await h.send({ ...message, epoch: oldEpoch })).status, 'error');
  }
  assert.deepEqual(Object.keys(h.local), ['privacyMutationState']);
  clearDriftCache();
});
