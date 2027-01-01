import assert from 'node:assert/strict';
import test from 'node:test';
import { privacyChrome, until } from './helpers/privacy-chrome.mjs';
import { installViewGlobals } from './helpers/view-dom.mjs';

const MIN = 60_000;
const NOW = Date.now();
const h = privacyChrome();
const document = await installViewGlobals(h.chrome, 'session-complete');
const { initializeStorageClient } = await import('../storage-client.js');
await initializeStorageClient();
const { cleanStreak, densityCells, driftsOf, render, summarize } = await import('../views/session-complete.js');

const sent = [];
let respond = () => ({ status: 'ok' });
h.chrome.runtime.sendMessage = (message, callback) => { sent.push(message); const reply = respond(message); if (reply) callback?.(reply); };

const session = (extra = {}) => ({ id: 's 1', intent: 'write <b>the</b> plan', startTime: NOW - 30 * MIN, endTime: NOW, timeBudget: 30,
  activeMs: 30 * MIN, alignedActiveMs: 30 * MIN, onIntentRatio: 1, driftCount: 0, interventionCount: 0, overrideCount: 0, minutes: 'a'.repeat(30),
  topDomains: [{ hostname: 'docs.example', activeMs: 24 * MIN, aligned: true }, { hostname: 'news.example', activeMs: 6 * MIN, aligned: false }], ...extra });
const past = (n, extra) => session({ id: `p${n}`, startTime: NOW - (n + 1) * 1000 * MIN, endTime: NOW - n * 1000 * MIN, ...extra });

function show(data) {
  sent.length = 0;
  document.body.children = [];
  const view = render({}, data);
  document.body.appendChild(view.el);
  return { ...view, text: (id) => view.el.querySelector(`#${id}`).textContent, $: (id) => view.el.querySelector(`#${id}`) };
}

test('the streak counts back from the newest session and stops at the first drift', () => {
  const history = [past(1), past(4), past(3, { overrideCount: 1, driftCount: 1 }), past(2)];
  assert.equal(cleanStreak([...history, session()], session()), 3);
  assert.equal(cleanStreak([], session()), 1);
  assert.equal(cleanStreak(history, session({ minutes: 'aadda' })), 0);
});

test('running over budget is not counted as a drift', () => {
  assert.equal(driftsOf(session({ timeBudget: 20, interventionCount: 1 })), 0);
  assert.equal(driftsOf(session({ interventionCount: 1 })), 1);
  assert.equal(driftsOf(session({ minutes: 'addaad' })), 2);
});

test('the numbers come from the session and never round up to perfect', () => {
  assert.equal(summarize(session({ onIntentRatio: 0.999 })).percent, 99);
  assert.equal(summarize(session({ onIntentRatio: null })).percent, null);
  assert.equal(summarize(session({ timeBudget: 20 })).budget, '10 min over');
  assert.equal(summarize(session({ timeBudget: 20, pausedMs: 10 * MIN })).budget, 'On time');
  assert.equal(summarize(session({ timeBudget: null })).budget, 'None set');
  assert.deepEqual(summarize(session({ minutes: 'aald' })).aligned, [2, 4]);
  assert.deepEqual(summarize(session({ minutes: undefined, metrics: { minutes: 'aa' } })).aligned, [2, 2]);
});

test('density never exceeds 30 cells and keeps drift visible in long sessions', () => {
  assert.equal(densityCells('aaa').length, 3);
  const cells = densityCells(`${'a'.repeat(100)}d${'a'.repeat(99)}`);
  assert.equal(cells.length, 30);
  assert.equal(cells.filter((c) => c === 'd').length, 1);
});

test('the screen shows real values, text only, and reports itself as viewed', () => {
  const { text, $, destroy } = show({ session: session(), history: [past(1), session()] });
  assert.equal(text('complete-heading'), 'You stayed with it the whole way.');
  assert.equal(text('complete-intent'), '“write <b>the</b> plan”');
  assert.equal(text('seal-score-value'), '100%');
  assert.equal(text('stat-aligned'), '30/30 min');
  assert.equal(text('stat-streak'), '2 sessions');
  assert.equal(text('density-status'), '30/30 locked');
  assert.equal(text('domains-label'), 'Domain breakdown · 1 of 2 sites aligned');
  assert.equal($('view-report-link').getAttribute('href'), 'history.html?session=s%201');
  assert.deepEqual(sent, [{ type: 'REPORT_VIEWED', sessionId: 's 1' }]);
  const listeners = document.keydownCount();
  destroy();
  assert.equal(document.keydownCount(), listeners - 1);
});

test('a session with less than full alignment does not claim the whole session', () => {
  const { text } = show({ session: session({ onIntentRatio: 0.91 }), history: [] });
  assert.equal(text('complete-badge'), 'Session complete');
  assert.doesNotMatch(text('complete-heading'), /zero drift/);
  assert.doesNotMatch(text('complete-lead'), /entire|100%/);
});

test('the outcome note shows saving, then error, then saved', async () => {
  const { text, $ } = show({ session: session(), history: [] });
  const submit = () => $('completion-note-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  const saves = () => sent.filter((m) => m.type === 'SAVE_OUTCOME');
  submit();
  assert.equal(saves().length, 0, 'an empty note is not sent');
  $('completion-note').value = '  Sent the draft  ';
  respond = () => ({ status: 'error', message: 'Unable to persist the change.' });
  submit();
  assert.equal(text('save-note-label'), 'Saving…');
  await until(() => !$('note-error-msg').hidden);
  assert.equal(text('note-error-msg'), 'Unable to persist the change.');
  assert.equal($('note-saved-msg').hidden, true);
  respond = () => ({ status: 'ok' });
  submit();
  await until(() => !$('note-saved-msg').hidden);
  assert.equal($('note-error-msg').hidden, true);
  assert.deepEqual(saves().at(-1), { type: 'SAVE_OUTCOME', sessionId: 's 1', outcome: 'Sent the draft', epoch: 0 });
});
