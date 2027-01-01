import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { createOverlayDocument } from './helpers/overlay-dom.mjs';

// Load the real fallback page script against a synthetic DOM.
async function loadFallback(stateReply, {
  session = { id: 's', intent: 'synthetic intent', isActive: true }, transition, stored = { activeSession: session },
} = {}) {
  const { document, matchMedia } = createOverlayDocument();
  const main = document.createElement('main');
  main.id = 'lock-root';
  document.body.appendChild(main);
  let ready;
  let onMessage;
  document.addEventListener = (type, handler) => { if (type === 'DOMContentLoaded') ready = handler; };
  const location = { href: 'chrome-extension://x/intervention.html', reloads: 0, reload() { this.reloads += 1; } };
  const removed = [];
  const created = [];
  const transitions = [];
  const chrome = {
    storage: { local: { get: (keys, cb) => cb(stored) }, onChanged: { addListener() {} } },
    runtime: {
      lastError: undefined,
      getURL: path => `chrome-extension://x/${path}`,
      onMessage: { addListener(fn) { onMessage = fn; } },
      sendMessage(message, callback) {
        if (message.type === 'GET_SESSION') return callback({ session });
        if (message.type === 'GET_INTERVENTION_STATE') {
          if (stateReply === 'runtime-error') {
            chrome.runtime.lastError = { message: 'Could not establish connection.' };
            callback(undefined);
            chrome.runtime.lastError = undefined;
            return;
          }
          return callback(stateReply);
        }
        if (message.type === 'INTERVENTION_TRANSITION') {
          transitions.push(message);
          return callback(transition?.(message) || { ok: true });
        }
        callback({});
      },
    },
    tabs: {
      getCurrent: cb => cb({ id: 12 }), remove: (id, cb) => { removed.push(id); cb?.(); },
      create: (options, cb) => { created.push(options.url); cb?.(); },
    },
  };
  const context = vm.createContext({ document, chrome, location, console, matchMedia, URL, setInterval: () => 1, clearInterval() {}, setTimeout });
  for (const file of ['intervention-overlay.js', 'intervention.js']) {
    vm.runInContext(await readFile(new URL('../' + file, import.meta.url), 'utf8'), context);
  }
  await ready();
  const find = selector => main.__shadow.querySelector(selector);
  const actions = () => find('[data-role="actions"]').querySelectorAll('button');
  return {
    find, location, removed, created, transitions,
    message: type => onMessage({ type }, {}, () => {}),
    buttons: () => actions().map(b => b.textContent),
    click: label => actions().find(b => b.textContent === label).click(),
    title: () => find('#intentlock-intervention-title')?.textContent,
  };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('a failed lock lookup offers a retry instead of a dead lock', async () => {
  for (const reply of ['runtime-error', { ok: false, error: 'Data changed' }]) {
    const page = await loadFallback(reply);
    assert.equal(page.title(), 'Lock details could not load.');
    assert.deepEqual(page.buttons(), ['Reload this tab', 'Return to session']);
    assert.equal(page.find('[data-role="error-row"]').hidden, false);
    page.click('Reload this tab');
    assert.equal(page.location.reloads, 1);
  }
});

test('an expired lock offers independent close and new-session actions', async () => {
  const page = await loadFallback({ ok: true, state: null }, { session: null });
  assert.equal(page.title(), 'This lock is no longer active.');
  assert.deepEqual(page.buttons(), ['Close this tab', 'Start a new session']);
  page.click('Start a new session');
  await settle();
  assert.equal(page.location.href, 'chrome-extension://x/newtab.html');
  page.click('Close this tab');
  await settle();
  assert.deepEqual(page.removed, [12]);
});

test('a live lock keeps its reflection controls and requires a reason', async () => {
  const page = await loadFallback({ ok: true, state: { sessionId: 's', nonce: 'n', reason: 'Time budget exceeded.' } });
  assert.equal(page.title(), 'Time budget exceeded.');
  assert.equal(page.find('[data-role="intent"]').textContent, 'synthetic intent');
  assert.match(page.find('[data-role="reason"]').textContent, /used the time you gave yourself/);
  assert.equal(page.find('.override-btn').disabled, true);
});

test('the lock state carries the intent when the session read has none', async () => {
  const page = await loadFallback({ ok: true, state: { sessionId: 's', nonce: 'n', intent: 'from the lock' } }, { session: null });
  assert.equal(page.find('[data-role="intent"]').textContent, 'from the lock');
});

test('close tab sends the nonce-bound transition, and a refusal is shown', async () => {
  const page = await loadFallback({ ok: true, state: { sessionId: 's', nonce: 'n' } }, { transition: () => ({ ok: false, error: 'This intervention is stale.' }) });
  page.find('.close-tab-btn').click();
  await settle();
  const { transition, sessionId, nonce, tabId } = page.transitions[0];
  assert.deepEqual({ transition, sessionId, nonce, tabId }, { transition: 'close-tab', sessionId: 's', nonce: 'n', tabId: 12 });
  assert.equal(page.find('#transition-error').textContent, 'This intervention is stale.');
});

test('a policy block returns to the session and opens the site policies', async () => {
  const state = { sessionId: 's', nonce: 'n', kind: 'policy', category: 'Gaming', originalUrl: 'https://games.example/' };
  const page = await loadFallback({ ok: true, state });
  page.find('.edit-policies-btn').click();
  await settle();
  assert.deepEqual(page.created, ['chrome-extension://x/options.html#sites']);
  page.find('.return-btn').click();
  await settle();
  assert.equal(page.transitions[0].transition, 'return-to-session');
  assert.equal(page.location.href, 'chrome-extension://x/newtab.html');
});

test('deleting the data replaces the lock and closes the tab', async () => {
  const page = await loadFallback({ ok: true, state: { sessionId: 's', nonce: 'n' } });
  page.message('DATA_DELETION_STARTED');
  assert.equal(page.title(), 'Locking is turned off.');
  assert.deepEqual(page.buttons(), ['Close this tab']);
  assert.equal(page.find('#intentlock-reflection'), null);
  await settle();
  assert.deepEqual(page.removed, [12]);
});

test('a dismissed lock says why, and offers only what works', async () => {
  const state = { sessionId: 's', nonce: 'n', originalUrl: 'https://video.example/watch' };
  const off = await loadFallback({ ok: true, state }, { stored: { trackingEnabled: false, activeSession: { isActive: true } } });
  off.message('HIDE_INTERVENTION');
  assert.equal(off.title(), 'Locking is turned off.');
  assert.deepEqual(off.buttons(), ['Open page now', 'Return to session']);
  off.click('Open page now');
  assert.equal(off.location.href, state.originalUrl);

  const ended = await loadFallback({ ok: true, state }, { stored: {} });
  ended.message('HIDE_INTERVENTION');
  assert.equal(ended.title(), 'This session has ended.');
  assert.deepEqual(ended.buttons(), ['Close this tab', 'Start a new session']);
});
