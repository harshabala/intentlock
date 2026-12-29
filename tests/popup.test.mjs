import assert from 'node:assert/strict';
import test from 'node:test';
import { privacyChrome, until } from './helpers/privacy-chrome.mjs';
import { loadPopup } from './helpers/popup-page.mjs';
import * as client from '../storage-client.js';
import * as privacy from '../privacy-utils.js';
import * as metrics from '../session-metrics.js';

const h = privacyChrome();
globalThis.chrome = h.chrome;
await import('../background.js');
await h.send({ type: 'CONFIG_UPDATED' });
await client.initializeStorageClient();

const MIN = 60_000;
const settle = () => new Promise((resolve) => setImmediate(resolve));
let activeUrl = null;
let opened = [];
let popupOpen = false; // the worker's own tab lookups find nothing
const queryTabs = h.chrome.tabs.query;
h.chrome.tabs.query = (query, callback) => (callback ? queryTabs(query, callback)
  : Promise.resolve(popupOpen && activeUrl ? [{ id: 7, url: activeUrl }] : []));

async function open(session, local = {}) {
  popupOpen = false;
  await h.send({ type: 'DELETE_ALL_DATA' });
  opened = [];
  h.chrome.tabs.create = ({ url }) => { opened.push(url); };
  if (session) {
    await client.sendStorageAction({ type: 'SESSION_STARTED', session: {
      id: 'popup-session', intent: 'synthetic intent', isActive: true, startTime: Date.now(), events: [], ...session } });
    Object.assign(h.local.activeSession, session);
  }
  await settle();
  Object.assign(h.local, local);
  popupOpen = true;
  const page = await loadPopup({ chrome: h.chrome, modules: { ...client, ...privacy, ...metrics } });
  await until(() => !page.get('popup').hidden);
  return page;
}

test('popup shows the real countdown and leaves out readouts it has no data for', async () => {
  activeUrl = 'https://www.docs.example/private/path?token=1';
  const page = await open({ timeBudget: 30, startTime: Date.now() - 3 * MIN });
  assert.match(page.text('popup-timer'), /^(27:00|26:59)$/);
  assert.equal(page.text('popup-elapsed-pct'), '10% ELAPSED');
  assert.equal(page.text('popup-intent-title'), 'synthetic intent');
  assert.equal(page.text('popup-host-readout'), 'docs.example', 'only the host is shown, never the address');
  assert.equal(page.get('popup-align-readout').hidden, true);
  assert.equal(page.get('popup-vec-readout').hidden, true);
  assert.equal(page.text('popup-status-text'), 'Active');
});

test('popup shows a check only for the site in the active tab, and never while tracking is off', async () => {
  const lastCheck = { host: 'docs.example', score: 0.94, verdict: 'aligned', engine: 'rules', ms: 1, at: Date.now() };
  activeUrl = 'https://docs.example/';
  let page = await open({ timeBudget: 30, lastCheck });
  assert.equal(page.text('popup-align-readout'), 'Aligned · 94%');
  assert.equal(page.text('popup-vec-readout'), 'VEC +0.94');

  activeUrl = 'https://other.example/';
  page = await open({ timeBudget: 30, lastCheck });
  assert.equal(page.get('popup-align-readout').hidden, true, 'another site must not inherit the score');

  activeUrl = 'https://docs.example/';
  page = await open({ timeBudget: 30, lastCheck }, { trackingEnabled: false });
  assert.equal(page.get('popup-align-readout').hidden, true);
  assert.match(page.text('popup-notice'), /Tracking is turned off/);
});

test('popup counts up without a budget and past an exceeded one', async () => {
  activeUrl = null;
  let page = await open({ timeBudget: null, startTime: Date.now() - 65 * MIN });
  assert.equal(page.text('popup-timer-label'), 'Elapsed');
  assert.match(page.text('popup-timer'), /^1:05:0\d$/);
  page = await open({ timeBudget: 30, startTime: Date.now() - 33 * MIN });
  assert.equal(page.text('popup-timer-label'), 'Over by');
  assert.match(page.text('popup-timer'), /^03:0\d$/);
  assert.equal(page.text('popup-elapsed-pct'), '110% ELAPSED');
});

test('popup says when the AI check is rate limited', async () => {
  const page = await open({ timeBudget: 30 }, { llmBackoffUntil: Date.now() + 4 * MIN });
  assert.equal(page.text('popup-notice'), 'AI rate limit reached. Built-in rules check pages for ~4 min. Local lock still active.');
});

test('popup pauses only after confirmation and resumes at once', async () => {
  const page = await open({ timeBudget: 30 });
  page.get('popup-pause-btn').click();
  assert.equal(page.get('popup-pause-confirm-row').hidden, false);
  assert.equal(metrics.isSessionPaused(h.local.activeSession), false);
  page.get('popup-confirm-pause').click();
  await until(() => page.text('popup-status-text') === 'Paused');
  assert.equal(metrics.isSessionPaused(h.local.activeSession), true);
  assert.equal(page.text('popup-pause-label'), 'Resume');
  assert.equal(page.text('popup-align-readout'), 'PAUSED · HOLD');
  page.get('popup-pause-btn').click();
  await until(() => page.text('popup-status-text') === 'Active');
  assert.equal(metrics.isSessionPaused(h.local.activeSession), false);
});

test('popup end confirmation focuses Cancel, closes on Escape and restores focus', async () => {
  const page = await open({ timeBudget: 30 });
  const end = page.get('popup-end-btn');
  end.focus();
  end.click();
  assert.equal(end.getAttribute('aria-expanded'), 'true');
  assert.equal(page.document.activeElement, page.get('popup-cancel-end'));
  assert.equal(page.pressKey('Escape').defaultPrevented, true, 'Escape must not close the popup window');
  assert.equal(page.get('popup-confirm-row').hidden, true);
  assert.equal(end.getAttribute('aria-expanded'), 'false');
  assert.equal(page.document.activeElement, end, 'focus returns to End');
  assert.equal(h.local.activeSession?.id, 'popup-session', 'Escape cancels without ending');
  assert.equal(page.pressKey('Escape').defaultPrevented, false, 'a second Escape closes the popup as usual');

  end.click();
  page.get('popup-pause-btn').click();
  assert.equal(page.get('popup-confirm-row').hidden, true, 'only one confirmation is open at a time');
});

test('popup ends the session and opens its report', async () => {
  const page = await open({ timeBudget: 30 });
  page.get('popup-end-btn').click();
  page.get('popup-confirm-end').click();
  await until(() => opened.length > 0);
  assert.deepEqual(opened, ['chrome-extension://privacy-test/newtab.html?report=last']);
  assert.equal(page.window.closed, 1);
  assert.equal(h.local.activeSession, undefined);
  assert.equal(page.text('popup-idle-note'), 'Session ended and saved to History.');
});

test('popup ignores success accepted before deletion but rendered afterward', async () => {
  const page = await open({ timeBudget: 30 });
  h.holdNextReply((message, response) => response?.status === 'ok' && message.type === 'END_ACTIVE_SESSION');
  page.get('popup-end-btn').click();
  page.get('popup-confirm-end').click();
  await until(() => h.isReplyHeld);
  h.releaseReply();
  h.holdNext((op) => op.area === 'local' && op.method === 'remove');
  const deleting = h.send({ type: 'DELETE_ALL_DATA' });
  await until(() => h.isHeld);
  assert.equal(page.document.body.textContent.includes('synthetic intent'), false, 'the intent is gone while data is deleted');
  h.release();
  await deleting;
  await settle();
  assert.deepEqual(opened, [], 'obsolete end reply must not navigate to a report');
  assert.deepEqual(Object.keys(h.local), ['privacyMutationState']);
  assert.equal(page.document.body.textContent.includes('synthetic intent'), false);
});

test('popup shows the last session when idle, or that there is none', async () => {
  const now = Date.now();
  let page = await open(null, { sessionHistory: [
    { id: 'h-1', intent: 'earlier work', startTime: now - 90 * MIN, endTime: now - 60 * MIN, onIntentRatio: 0.82 }] });
  assert.equal(page.text('popup-intent-label'), '01 // Last session');
  assert.equal(page.text('popup-intent-title'), 'earlier work');
  assert.equal(page.text('popup-align-readout'), '82% on intent');
  assert.equal(page.text('popup-host-readout'), '30 min');
  assert.equal(page.get('popup-actions').hidden, true);
  assert.equal(page.get('popup-ended-panel').hidden, false);
  page = await open(null);
  assert.equal(page.text('popup-intent-title'), 'No active session.');
  assert.equal(page.document.body.textContent.includes('Last session'), false);
});

test('popup shows a locked page as waiting, names the site and offers the way back', async () => {
  const page = await open({ timeBudget: 30, lockedAt: Date.now() - MIN, startTime: Date.now() - 4 * MIN }, {
    interventionStates: { 3: { sessionId: 'popup-session', originalUrl: 'https://youtube.com/watch', displayed: true } },
  });
  assert.equal(page.text('popup-status-text'), 'Waiting');
  assert.equal(page.text('popup-timer-label'), 'Waiting');
  assert.equal(page.text('popup-pause-label'), 'Return');
  assert.equal(page.get('popup-explain').hidden, false);
  assert.match(page.text('popup-explain-copy'), /while youtube\.com is locked/);
});

test('popup says what a pause keeps locked', async () => {
  const page = await open({ timeBudget: 30, pausedAt: Date.now() - MIN });
  assert.equal(page.text('popup-explain-copy'), 'Timer on hold. Sites you block stay locked while paused.');
  assert.equal(page.text('popup-timer-label'), 'On hold');
});
