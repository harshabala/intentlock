import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import * as errorLog from '../error-log.js';
import * as privacy from '../privacy-utils.js';
import * as metrics from '../session-metrics.js';
import { createPageDocument } from './helpers/page-dom.mjs';

const MIN = 60_000;
const read = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
const plain = (value) => JSON.parse(JSON.stringify(value));

// Runs a page script with its imports taken from the real modules (or stand-ins) and no page around it.
async function loadPage(file, { stored = {}, lastError, sendMessage = () => {}, extra = {} } = {}) {
  const listeners = [];
  const pendingReads = [];
  const chrome = {
    runtime: { lastError: undefined, onMessage: { addListener: (fn) => listeners.push(fn) }, sendMessage },
    storage: { local: { get: (_keys, callback) => {
      pendingReads.push(() => {
        chrome.runtime.lastError = lastError ? { message: lastError } : undefined;
        callback(lastError ? undefined : structuredClone(stored));
        chrome.runtime.lastError = undefined;
      });
    } } },
  };
  const context = vm.createContext({
    ...privacy, ...metrics, ...errorLog, chrome, document: { addEventListener() {} }, addEventListener() {}, setTimeout, clearTimeout, ...extra,
  });
  vm.runInContext((await read(file)).replace(/^import .*;\n/gm, ''), context, { filename: file });
  return { context, tell: (type) => listeners.forEach((fn) => fn({ type })), finishReads: () => pendingReads.splice(0).forEach((fn) => fn()) };
}

const session = (extra = {}) => {
  const endTime = extra.endTime ?? Date.now() - MIN;
  return { id: 's', intent: 'Draft the plan', startTime: endTime - 62 * MIN, endTime, timeBudget: 50, interventionCount: 3, driftCount: 1,
    overrideCount: 1, activeMs: 58 * MIN, alignedActiveMs: 37 * MIN, onIntentRatio: 37 / 58, ...extra };
};

// ── History ───────────────────────────────────────────────────────────

test('a report states only what the summary holds', async () => {
  const { context } = await loadPage('history.js');
  const facts = plain(context.describeSession(session()));
  assert.equal(facts.scoreText, '64%');
  assert.equal(facts.sub, '37 of 58 min on-intent');
  assert.equal(facts.duration, '62 min');
  assert.equal(facts.interventions, 3);
  assert.deepEqual(facts.budget, { text: '+12 min over', over: true });
  assert.deepEqual(plain(context.describeSession(session({ timeBudget: 62 })).budget), { text: 'Under budget', over: false });
  assert.deepEqual(plain(context.describeSession(session({ timeBudget: null })).budget), { text: 'No budget', over: false });
});

test('a session without activity shows a dash and a reason instead of 0%', async () => {
  const { context } = await loadPage('history.js');
  const facts = context.describeSession(session({ onIntentRatio: null, activeMs: 0, alignedActiveMs: 0 }));
  assert.equal(facts.score, null);
  assert.equal(facts.scoreText, '—');
  assert.equal(facts.sub, 'No score recorded');
  assert.match(facts.unscored, /^No pages were evaluated/);
  assert.equal(context.describeSession(session({ onIntentRatio: null })).unscored, 'An alignment score was not calculated for this session.');
  assert.equal(context.describeSession(session()).unscored, '');
  assert.equal(context.describeSession(session({ onIntentRatio: 0 })).scoreText, '0%');
});

test('the density grid needs recorded minutes and shows the last 30', async () => {
  const { context } = await loadPage('history.js');
  assert.equal(context.densityWindow(undefined), null);
  assert.equal(context.densityWindow(''), null);
  assert.equal(context.densityWindow({ length: 3 }), null);
  assert.equal(context.densityWindow(`dd${'a'.repeat(28)}ld`), `${'a'.repeat(28)}ld`);
  assert.equal(context.describeDensity('aald'), 'Last 4 active minutes: 2 aligned, 1 uncertain, 1 drift.');
});

test('the 7-day average matches the week summary and says when there is no score', async () => {
  const { context } = await loadPage('history.js');
  const now = Date.now();
  const sessions = [
    session({ onIntentRatio: 0.9, activeMs: MIN }), session({ onIntentRatio: 0.6, activeMs: 100 * MIN }),
    session({ onIntentRatio: null }), session({ onIntentRatio: 0.1, endTime: now - 8 * 24 * 60 * MIN }),
  ];
  assert.equal(Math.round(metrics.summarizeWeek(sessions, now).avgOnIntentRatio * 100), 75);
  assert.equal(context.describeWeek(sessions, now).badge, '7-day avg: 75% across 2 sessions');
  const week = context.describeWeek(sessions, now);
  assert.equal(week.meta, 'on intent, across 2 sessions');
  assert.equal(week.sessions.length, 3, 'unscored sessions are listed, older ones are not');
  const unscored = context.describeWeek([session({ onIntentRatio: null })], now);
  assert.equal(unscored.score, null);
  assert.equal(unscored.meta, '1 session this week, none with a score yet');
  assert.equal(context.describeWeek([], now).badge, '7-day avg: — (0 sessions)');
});

test('history filters by calendar day, seven days and intent text', async () => {
  const { context } = await loadPage('history.js');
  const now = new Date(2026, 11, 28, 9, 0);
  const at = (day, hour) => session({ startTime: new Date(2026, 11, day, hour).getTime() });
  const matches = (entry, filter, query = '') => context.matchesFilters(entry, { filter, query }, now);
  assert.equal(matches(at(28, 1), 'today'), true);
  assert.equal(matches(at(27, 23), 'today'), false);
  assert.equal(matches(at(21, 1), '7d'), true);
  assert.equal(matches(at(20, 23), '7d'), false);
  assert.equal(matches(at(1, 1), 'all'), true);
  assert.equal(matches(at(28, 1), 'all', 'draft'), true);
  assert.equal(matches(at(28, 1), 'all', 'figma'), false);
});

test('history is sanitized on read and sorted newest first', async () => {
  const older = session({ id: 'older', endTime: Date.now() - 100 * MIN, url: 'https://private.example/path' });
  const { context, finishReads } = await loadPage('history.js', { stored: { sessionHistory: [older, session({ id: 'newer' }), session({ id: 'expired', endTime: 1 })] } });
  const loading = context.loadSessionHistory();
  finishReads();
  const loaded = plain(await loading);
  assert.deepEqual(loaded.map((s) => s.id), ['newer', 'older']);
  assert.equal(loaded[1].url, undefined);
});

test('a history read that data deletion overtakes returns nothing', async () => {
  const stored = { sessionHistory: [session()] };
  for (const type of ['DATA_DELETION_STARTED', 'DATA_DELETED']) {
    const page = await loadPage('history.js', { stored });
    const loading = page.context.loadSessionHistory();
    page.tell(type);
    page.finishReads();
    assert.equal((await loading).length, 0, type);
  }
  const marked = await loadPage('history.js', { stored: { ...stored, privacyMutationState: { deleting: true } } });
  const loading = marked.context.loadSessionHistory();
  marked.finishReads();
  assert.equal((await loading).length, 0);
});

test('a failed history read is an error, not an empty history', async () => {
  const { context, finishReads } = await loadPage('history.js', { lastError: 'Storage is unavailable.' });
  const loading = context.loadSessionHistory();
  finishReads();
  await assert.rejects(loading, /Storage is unavailable/);
});

// ── Diagnostics ───────────────────────────────────────────────────────

const trace = (extra = {}) => ({ id: 't', at: 1000, type: 'ai_trace', host: 'video.example', score: 0.14, verdict: 'drift', engine: 'local',
  model: 'llama3.2', ms: 340, message: 'Evaluated tab.', payload: null, ...extra });

test('both logs become one list, newest first, under the right filters', async () => {
  const { context } = await loadPage('diagnostics.js');
  const merged = plain(context.mergeLogs(
    [trace(), trace({ id: 'b', at: 4000, type: 'screen_block' }), trace({ id: 'u', at: 2000, type: 'user_block' }), trace({ id: 's', at: 500, type: 'session' }), null],
    [{ id: 'e', timestamp: 3000, type: 'api', message: 'x' }, { id: 'v', timestamp: 5000, type: 'validation', message: 'y' }, { message: 'no time' }],
  ));
  assert.deepEqual(merged.map((e) => [e.key, e.category]), [
    ['error:v', 'runtime'], ['trace:b', 'screen'], ['error:e', 'api'], ['trace:u', 'user'], ['trace:t', 'ai'], ['trace:s', 'runtime'],
  ]);
  assert.equal(context.mergeLogs(undefined, null).length, 0);
});

test('a provider failure written to both logs is one event', async () => {
  const { context } = await loadPage('diagnostics.js');
  const failure = trace({ id: 'f', at: 10_000, type: 'api', score: null, verdict: null, message: 'API key is invalid.', payload: { code: 'invalid_api_key' } });
  const logged = (id, timestamp) => ({ id, timestamp, type: 'api', message: 'API key is invalid. Provider says: no', details: { providerMessage: 'no' } });
  const merged = context.mergeLogs([failure], [logged('same', 9_900), logged('earlier', 1_000)]);
  assert.deepEqual(plain(merged.map((e) => e.key)), ['trace:f', 'error:earlier']);
  assert.deepEqual(plain(merged[0].payload), { code: 'invalid_api_key', providerMessage: 'no' });
  assert.equal(context.describeBadge(merged[0]).text, 'ERROR');
});

test('a trace card names its site once, and what a person did needs no payload', async () => {
  const { context } = await loadPage('diagnostics.js');
  const [grace, check] = context.mergeLogs([
    trace({ at: 2, type: 'user_block', verdict: null, score: null, model: null, engine: null, message: 'You allowed this site for 5 minutes.', payload: { action: 'exception', minutes: 5 } }),
    trace({ at: 1, message: 'The AI check says video.example does not match your intent.', payload: { verdict: 'drift' } }),
  ], []);
  assert.equal(grace.message, 'You allowed this site for 5 minutes (video.example).');
  assert.equal(grace.source, 'exception');
  assert.equal(grace.payload, null);
  assert.equal(check.message, 'The AI check says video.example does not match your intent.');
  assert.deepEqual(plain(check.payload), { verdict: 'drift' });
});

test('scores and timings appear only when they were measured', async () => {
  const { context } = await loadPage('diagnostics.js');
  const merge = (...entries) => context.mergeLogs(entries, []);
  assert.equal(merge(trace({ score: null }))[0].score, null);
  assert.equal(context.pipelineTitle(merge(trace({ ms: 340 }), trace({ id: '2', ms: 280 }), trace({ id: '3', ms: null }))), 'Decision pipeline · 310ms avg');
  assert.equal(context.pipelineTitle(merge(trace({ ms: null }))), 'Decision pipeline');
});

test('badges describe the entry', async () => {
  const { context } = await loadPage('diagnostics.js');
  const badge = (entry) => context.describeBadge(context.mergeLogs([entry], [])[0]);
  assert.equal(badge(trace()).text, 'DRIFT · 0.14');
  assert.equal(badge(trace({ verdict: 'aligned', score: null })).text, 'ALIGNED');
  assert.equal(badge(trace({ type: 'screen_block', verdict: 'blocked' })).text, 'BLOCKED');
  assert.equal(badge(trace({ type: 'user_block', verdict: null, payload: { minutes: 5 } })).text, '+5M GRACE');
  assert.equal(badge(trace({ type: 'session', verdict: null, engine: null })), null);
  assert.equal(context.describeBadge(context.mergeLogs([], [{ timestamp: 1, type: 'ui', message: 'x' }])[0]).text, 'ERROR');
});

test('payloads on screen and in the copied log are redacted', async () => {
  const { context } = await loadPage('diagnostics.js');
  const now = Date.now();
  const merged = context.mergeLogs(
    [trace({ at: now, payload: { host: 'video.example', apiKey: 'sk-fixture-secret-1' } })],
    [{ id: 'e', timestamp: now - 1, type: 'api', source: 'llm', message: 'Bearer fixture-secret-2', details: { token: 'fixture-secret-3' } }],
  );
  assert.doesNotMatch(JSON.stringify(merged.map((e) => e.payload)), /fixture-secret/);
  const text = context.exportLog(merged);
  assert.doesNotMatch(text, /fixture-secret/);
  assert.match(text, /IntentLock Diagnostic Log/);
  assert.match(text, /Entries: 2/);
  assert.match(text, /"score": 0\.14/);
});

test('either log failing to read fails the page read', async () => {
  const reply = (response) => (_message, callback) => callback(response);
  const failing = await loadPage('diagnostics.js', { sendMessage: reply({ status: 'error', message: 'read failed' }), extra: { getErrorLog: async () => [] } });
  await assert.rejects(failing.context.readLogs(), /read failed/);
  const noErrors = await loadPage('diagnostics.js', { sendMessage: reply({ status: 'ok', entries: [] }), extra: { getErrorLog: async () => { throw new Error('errors unreadable'); } } });
  await assert.rejects(noErrors.context.readLogs(), /errors unreadable/);
});

test('clearing clears both logs under one epoch and reports a partial failure', async () => {
  const calls = [];
  const extra = {
    captureStorageEpoch: () => { calls.push('epoch'); return 7; },
    sendStorageAction: async (message, epoch) => { calls.push([message.type, epoch]); },
    clearErrorLog: async () => { calls.push('errors'); },
  };
  const { context } = await loadPage('diagnostics.js', { extra });
  await context.clearLogs();
  assert.deepEqual(calls, ['epoch', ['CLEAR_TRACE', 7], 'errors']);
  const partial = await loadPage('diagnostics.js', { extra: { ...extra, clearErrorLog: async () => { throw new Error('not cleared'); } } });
  await assert.rejects(partial.context.clearLogs(), /not cleared/);
});

test('a report is dated, with both days when it ran past midnight', async () => {
  const { context } = await loadPage('history.js');
  const at = (day, hour, minute) => new Date(2026, 11, day, hour, minute).getTime();
  assert.equal(context.sessionSpan({ startTime: at(28, 14, 20), endTime: at(28, 15, 22) }), 'Dec 28, 2026 · 14:20 – 15:22');
  assert.equal(context.sessionSpan({ startTime: at(28, 23, 50), endTime: at(29, 0, 10) }), 'Dec 28, 2026 · 23:50 – Dec 29, 2026 · 00:10');
  assert.equal(context.sessionSpan({}), '');
});

test('hold to clear needs 1.5 seconds, cancels on release, and takes two assistive clicks', async () => {
  let frame = null;
  const extra = { requestAnimationFrame: (fn) => { frame = fn; return 1; }, cancelAnimationFrame: () => { frame = null; } };
  const { context } = await loadPage('diagnostics.js', { extra });
  const handlers = {};
  const seen = { progress: 0, done: 0, confirm: false, cancelled: 0 };
  context.bindHold({ disabled: false, addEventListener: (type, fn) => { handlers[type] = fn; } }, {
    onProgress: (value) => { seen.progress = value; }, onConfirmNeeded: (value) => { seen.confirm = value; }, onDone: () => { seen.done++; }, onCancel: () => { seen.cancelled++; },
  });
  const fire = (type, event = {}) => handlers[type]({ preventDefault() {}, stopPropagation() {}, ...event });
  const tick = (time) => frame(time);

  fire('pointerdown', { button: 0, isPrimary: true, pointerId: 1 });
  tick(0); tick(750);
  assert.equal(seen.progress, 0.5);
  fire('pointerup', { pointerId: 1 });
  assert.deepEqual([seen.progress, frame, seen.done], [0, null, 0]);

  fire('keydown', { key: 'Enter' });
  tick(0); tick(1499);
  assert.equal(seen.done, 0);
  fire('keydown', { key: 'Escape' });
  assert.equal(frame, null);

  assert.equal(seen.cancelled, 2);
  fire('keydown', { key: ' ' });
  tick(0); tick(1500);
  assert.equal(seen.done, 1);
  assert.equal(seen.cancelled, 2, 'a full hold is not a cancelled one');

  fire('click', { detail: 1 });
  assert.equal(seen.confirm, false);
  fire('click', { detail: 0 });
  assert.deepEqual([seen.confirm, seen.done], [true, 1]);
  fire('click', { detail: 0 });
  assert.deepEqual([seen.confirm, seen.done], [false, 2]);
});

test('neither page ships the design canvas switchers or sample data', async () => {
  for (const file of ['history.html', 'history.js', 'diagnostics.html', 'diagnostics.js']) {
    assert.doesNotMatch(await read(file), /Restore sample|tab-nomatch|tab-error|Q3 planning|figma|llama/i, file);
  }
});

// ── The pages themselves ──────────────────────────────────────────────

// The real markup and ui.js around a page script, in the test DOM.
async function openPage(name, { search = '', stored = {}, reply = () => undefined, extra = {} } = {}) {
  const document = createPageDocument(await read(`${name}.html`));
  let onReady;
  const listen = document.addEventListener.bind(document);
  document.addEventListener = (type, fn) => { if (type === 'DOMContentLoaded') onReady = fn; else listen(type, fn); };
  const quiet = { addListener() {} };
  const chrome = {
    runtime: { onMessage: quiet, sendMessage: (message, callback) => queueMicrotask(() => callback?.(reply(message))) },
    storage: { onChanged: quiet, local: { get: (_keys, callback) => queueMicrotask(() => callback(structuredClone(stored))) } },
  };
  const context = vm.createContext({
    ...privacy, ...metrics, ...errorLog, chrome, document, location: { search, href: `chrome-extension://x/${name}.html${search}` },
    URL, URLSearchParams, addEventListener() {}, setTimeout: () => 0, clearTimeout() {}, innerHeight: 900,
    MutationObserver: class { observe() {} }, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    installShell() {}, isPageDark: () => false, initializeStorageClient: async () => {},
    IntentLock: { dither: { isReduced: () => true } }, window: { addEventListener() {} }, ...extra,
  });
  const strip = (source) => source.replace(/^import[\s\S]*?;\n/gm, '').replace(/^export /gm, '');
  vm.runInContext(strip(await read('ui.js')), context);
  vm.runInContext(strip(await read(`${name}.js`)), context);
  await onReady();
  await new Promise((resolve) => setImmediate(resolve));
  return (id) => document.getElementById(id);
}

test('a link to a missing report says it expired, not another report', async () => {
  for (const stored of [{ sessionHistory: [session()] }, {}]) {
    const at = await openPage('history', { search: '?session=gone', stored });
    assert.equal(at('panel-expired').hidden, false);
    assert.equal(at('report-view').hidden, true);
  }
  const found = await openPage('history', { search: '?session=s', stored: { sessionHistory: [session()] } });
  assert.equal(found('report-view').hidden, false);
});

test('more than five sites start folded behind Show all', async () => {
  const topDomains = Array.from({ length: 8 }, (_, i) => ({ hostname: `site${i}.example`, activeMs: (8 - i) * MIN, aligned: true }));
  const at = await openPage('history', { stored: { sessionHistory: [session({ topDomains })] } });
  assert.equal(at('domains-list').children.length, 5);
  assert.equal(at('domains-all-btn').textContent, 'Show all (8)');
  at('domains-all-btn').click();
  assert.equal(at('domains-list').children.length, 8);
  const five = await openPage('history', { stored: { sessionHistory: [session({ topDomains: topDomains.slice(0, 5) })] } });
  assert.equal(five('domains-all-btn').hidden, true);
  assert.match(five('domains-title').textContent, /· 5 sites/);
  const capped = Array.from({ length: 20 }, (_, i) => ({ hostname: `site${i}.example`, activeMs: MIN, aligned: true }));
  const full = await openPage('history', { stored: { sessionHistory: [session({ topDomains: capped })] } });
  assert.match(full('domains-title').textContent, /top 20 sites/);
});

test('the log names an empty filter, flags runtime errors and says how the clear ended', async () => {
  let fail = true;
  const at = await openPage('diagnostics', {
    reply: (message) => (message.type === 'GET_TRACE' ? { status: 'ok', entries: [] } : { status: 'ok', engine: 'rules' }),
    extra: {
      getErrorLog: async () => [{ id: 'e', timestamp: 1, type: 'storage', message: 'x' }],
      captureStorageEpoch: () => 1,
      sendStorageAction: async () => { if (fail) throw new Error('Storage is unavailable.'); },
      clearErrorLog: async () => {},
    },
  });
  assert.equal(at('runtime-badge').hidden, false);
  at('trace-filters').querySelectorAll('button').find((b) => b.getAttribute('data-filter') === 'user').click();
  assert.equal(at('nomatch-title').textContent, 'No events match “User Block”.');
  const clear = async () => {
    at('clear-log-btn').click({ detail: 0 });
    at('clear-log-btn').click({ detail: 0 });
    await new Promise((resolve) => setImmediate(resolve));
  };
  await clear();
  assert.equal(at('log-status').textContent, 'Could not clear logs. Storage is unavailable.');
  fail = false;
  await clear();
  assert.equal(at('log-status').textContent, '1 local diagnostic event cleared.');
  assert.equal(at('clear-log-label').textContent, 'Cleared');
});
