import assert from 'node:assert/strict';
import test from 'node:test';
import { loadClassicScript, runClassicScript } from './helpers/load-classic-script.mjs';
import { createOverlayDocument } from './helpers/overlay-dom.mjs';

const chrome = {
  runtime: {
    getURL: (path) => `chrome-extension://mock/${path}`,
  },
};

const overlayRuntime = await loadClassicScript(new URL('../overlay-design.js', import.meta.url), {
  chrome,
});
await runClassicScript(new URL('../intervention-overlay.js', import.meta.url), overlayRuntime);
const { buildOverlayStyles, createInterventionOverlay, registerOverlayFonts } = overlayRuntime.IntentLock.interventionOverlay;

test('the lock covers the page and its host cannot be restyled by it', () => {
  const css = buildOverlayStyles();
  const host = css.match(/:host \{ all: initial !important;([^}]+)\}/);
  assert.ok(host, 'the host resets everything the page could set');
  for (const rule of [/position: fixed !important/, /inset: 0 !important/, /z-index: 2147483647 !important/]) assert.match(host[1], rule);
});

test('overlay styles use only the IntentLock-registered font family', () => {
  const css = buildOverlayStyles();
  // @font-face inside a shadow root is ignored by Chrome; fonts are registered on the document instead.
  assert.doesNotMatch(css, /@font-face/);
  assert.match(css, /"IntentLock Plex Mono", ui-monospace/);
  assert.doesNotMatch(css, /"IBM Plex Mono"/, 'the host page may have its own font of that name');
  assert.doesNotMatch(css, /Source Serif/);
});

test('registerOverlayFonts adds the packaged fonts to the document once', () => {
  const added = [];
  class FakeFontFace {
    constructor(family, source, descriptors) { Object.assign(this, { family, source, descriptors }); }
    load() { return Promise.reject(new Error('blocked by page CSP')); }
  }
  const doc = { defaultView: { FontFace: FakeFontFace }, fonts: { add: face => added.push(face) } };
  assert.equal(registerOverlayFonts(doc), true);
  assert.equal(registerOverlayFonts(doc), false);
  assert.deepEqual(added.map(face => [face.family, face.descriptors.weight]), [
    ['IntentLock Plex Mono', '400'], ['IntentLock Plex Mono', '500'], ['IntentLock Plex Mono', '600'],
  ]);
  assert.deepEqual(added.map(face => face.source.match(/mock\/(fonts\/[^"]+)/)[1]),
    ['fonts/IBMPlexMono-Regular.woff2', 'fonts/IBMPlexMono-Medium.woff2', 'fonts/IBMPlexMono-SemiBold.woff2']);
});

test('overlay styles carry the design motion, its reduced-motion rule and safe mode', () => {
  const css = buildOverlayStyles();
  assert.match(css, /\.spring-enter/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /\[data-reduce-dither="true"\] \*/);
  assert.doesNotMatch(css, /\d\s*rem\b/, 'the host page font size must not resize the lock');
});

test('classic overlay script exposes its factory through the narrow global API', () => {
  assert.equal(typeof createInterventionOverlay, 'function');
});

test('createInterventionOverlay accepts onEndSession callback', () => {
  // The factory function signature should accept onEndSession without throwing
  assert.doesNotThrow(() => {
    createInterventionOverlay({ onEndSession: () => {} });
  });
});

test('creating overlay does not throw', () => {
  assert.doesNotThrow(() => createInterventionOverlay({
    onOverride() {},
    onCloseTab() {},
    onEndSession() {},
  }));
});

async function mount(handlers = {}) {
  const { document, MutationObserver, matchMedia } = createOverlayDocument();
  const runtime = await loadClassicScript(new URL('../intervention-overlay.js', import.meta.url), {
    chrome, document, MutationObserver, matchMedia, setInterval: () => 1, clearInterval() {}, setTimeout, clearTimeout,
  });
  const overlay = runtime.IntentLock.interventionOverlay.createInterventionOverlay({
    onOverride() {}, onCloseTab() {}, onEndSession() {}, ...handlers,
  });
  const shadow = () => document.getElementById('intentlock-intervention-host')?.__shadow;
  const find = selector => shadow().querySelector(selector);
  const type = (text) => {
    find('#intentlock-reflection').value = text;
    find('#intentlock-reflection').dispatchEvent({ type: 'input' });
  };
  const submit = () => find('#lock-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  return { document, overlay, find, type, submit, api: runtime.IntentLock.interventionOverlay };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('Continue needs a reason: disabled while empty, and an empty submit never overrides', async () => {
  const calls = [];
  const { document, overlay, find, type, submit } = await mount({ onOverride: call => { calls.push(call); } });
  overlay.show({ reason: 'This feels like a drift from your goal.', intent: 'Write the tests', state: { sessionId: 's', nonce: 'n' } });
  assert.equal(document.activeElement, find('#intentlock-reflection'));
  assert.equal(find('#intentlock-reflection').getAttribute('maxlength'), '2000');
  assert.equal(find('.override-btn').disabled, true);
  submit();
  type('   ');
  assert.equal(find('.override-btn').disabled, true);
  submit();
  assert.deepEqual(calls, []);
  type(' It has the numbers ');
  assert.equal(find('.override-btn').disabled, false);
  find('#intentlock-mark-related').checked = true;
  find('#intentlock-mark-related').dispatchEvent({ type: 'change' });
  assert.equal(find('[data-role="continue-label"]').textContent, 'Allow for session');
  submit();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].reflection, 'It has the numbers');
  assert.equal(calls[0].markRelated, true);
  assert.equal(calls[0].state.nonce, 'n');
});

test('a running action disables the controls; a failed one is shown and gives them back', async () => {
  let fail;
  const { overlay, find, type, submit } = await mount({ onOverride: () => new Promise((_, reject) => { fail = reject; }) });
  overlay.show({ intent: 'Write the tests' });
  type('needed');
  submit();
  for (const selector of ['.close-tab-btn', '.override-btn', '.end-session-btn', '#intentlock-reflection']) assert.equal(find(selector).disabled, true, selector);
  fail(new Error('This intervention is stale.'));
  await settle();
  assert.equal(find('#transition-error').textContent, 'This intervention is stale.');
  assert.equal(find('.override-btn').disabled, false);
  assert.equal(find('#intentlock-reflection').value, 'needed');
});

test('End session asks for confirmation and can be cancelled', async () => {
  let ended = 0;
  const { overlay, find } = await mount({ onEndSession: () => { ended += 1; } });
  overlay.show({ intent: 'Write the tests' });
  assert.equal(find('.cancel-end-btn').hidden, true);
  find('.end-session-btn').click();
  assert.equal(find('[data-role="end-label"]').textContent, 'Confirm end session');
  find('.cancel-end-btn').click();
  assert.equal(find('[data-role="end-label"]').textContent, 'End session');
  assert.equal(ended, 0);
  find('.end-session-btn').click();
  find('.end-session-btn').click();
  assert.equal(ended, 1);
});

test('a site policy block names the host, category and rule, and offers no override', async () => {
  const calls = [];
  const { overlay, find } = await mount({ onReturn: () => { calls.push('return'); }, onEditPolicies: () => { calls.push('edit'); } });
  const state = { kind: 'policy', category: 'Social Media', originalUrl: 'https://www.x.com/home', rule: { source: 'category', pattern: 'x.com', action: 'block' } };
  overlay.show({ reason: 'You visited a site your session has blocked.', intent: 'Write the tests', state });
  assert.equal(find('#intentlock-intervention-title').textContent, 'I keep x.com closed while you work.');
  assert.equal(find('[data-role="reason"]').textContent, 'Your rule for Social Media tells me to block it while you work.');
  assert.equal(find('#intentlock-policy-details').hidden, true);
  find('.policy-toggle-btn').click();
  assert.equal(find('.policy-toggle-btn').getAttribute('aria-expanded'), 'true');
  assert.equal(find('#intentlock-policy-details').hidden, false);
  assert.equal(find('[data-role="rule-detail"]').textContent, 'Pattern: x.com · Action: Block');
  assert.equal(find('.override-btn'), null);
  find('.edit-policies-btn').click();
  await settle();
  find('.return-btn').click();
  assert.deepEqual(calls, ['edit', 'return']);

  overlay.show({ intent: 'Write the tests', state: { kind: 'policy', originalUrl: 'https://games.example/' } });
  assert.match(find('[data-role="reason"]').textContent, /your block list/, 'without a category it claims none');
});

test('the clock shows the real budget, or nothing when there is none', async () => {
  const { overlay, find, api } = await mount();
  const now = 10_000_000;
  const session = { startTime: now - 20 * 60_000, timeBudget: 45, pausedMs: 5 * 60_000 };
  assert.equal(api.budgetLeftMs(session, now), 30 * 60_000);
  assert.equal(api.budgetLeftMs({ ...session, pausedAt: now - 60_000 }, now), 31 * 60_000);
  assert.equal(api.budgetLeftMs({ ...session, timeBudget: null }, now), null);
  assert.equal(api.formatClock(3_723_000), '1:02:03');
  overlay.show({ intent: 'Write the tests', session: { startTime: Date.now(), timeBudget: null } });
  assert.equal(find('[data-role="timer"]').textContent, '00:00 elapsed', 'no budget: no time left to claim');
  overlay.show({ intent: 'Write the tests', session: { startTime: Date.now() - 120_000, timeBudget: 1 } });
  assert.match(find('[data-role="timer"]').textContent, /over$/);
  overlay.show({ intent: 'Write the tests' });
  assert.equal(find('[data-role="timer"]').hidden, true);
});

test('showing the same lock again keeps what the user typed; hiding removes it from the page', async () => {
  const { document, overlay, find, type } = await mount();
  const lock = { intent: 'Write the tests', state: { sessionId: 's', nonce: 'n' } };
  overlay.show(lock);
  type('half a thou');
  overlay.show(lock);
  assert.equal(find('#intentlock-reflection').value, 'half a thou');
  overlay.show({ ...lock, state: { sessionId: 's', nonce: 'other' } });
  assert.equal(find('#intentlock-reflection').value, '');
  overlay.hide();
  assert.equal(overlay.isVisible(), false);
  assert.equal(document.getElementById('intentlock-intervention-host'), null);
});

test('classic overlay refuses a pre-existing global API property', async () => {
  await assert.rejects(
    loadClassicScript(new URL('../intervention-overlay.js', import.meta.url), {
      IntentLock: { interventionOverlay: { occupied: true } },
    }),
    /IntentLock\.interventionOverlay is already defined/,
  );
});

test('the lock explains what each way out does, including budget expiry', async () => {
  const { overlay, find } = await mount();
  overlay.show({ reason: "You've spent a long time on an unrelated site.", intent: 'Write the tests' });
  assert.equal(find('[data-role="reason"]').textContent, "You've spent a long time on an unrelated site.");
  assert.match(find('[data-role="explanation"]').textContent, /5 minutes here/);
  assert.match(find('[data-role="explanation"]').textContent, /all session/);
  overlay.show({ reason: 'Time budget exceeded.', intent: 'Write the tests' });
  assert.equal(find('#intentlock-intervention-title').textContent, 'Time budget exceeded.');
  assert.match(find('[data-role="reason"]').textContent, /used the time you gave yourself/);
  assert.match(find('[data-role="explanation"]').textContent, /does not add time/);
});

test('the lock never says the same thing twice', async () => {
  const { overlay, find } = await mount();
  for (const reason of ['This page feels like a drift from your goal.', 'This feels like a drift from your goal.']) {
    overlay.show({ reason, intent: 'Write the tests' });
    assert.equal(find('#intentlock-intervention-title').textContent, 'This feels like a drift from your goal.');
    assert.equal(find('[data-role="reason"]').textContent, "I can't see how this page helps with what you set out to do.");
  }
});

test('the lock goes back on top when the page opens a dialog or popover over it', async () => {
  const { document, MutationObserver, matchMedia } = createOverlayDocument();
  const windowListeners = new Map();
  const createElement = document.createElement.bind(document);
  let opened = 0;
  document.createElement = (tag) => {
    const el = createElement(tag);
    if (tag === 'dialog') Object.assign(el, { open: false, showModal() { el.open = true; opened += 1; }, close() { el.open = false; } });
    return el;
  };
  const runtime = await loadClassicScript(new URL('../intervention-overlay.js', import.meta.url), {
    chrome, document, MutationObserver, matchMedia, setInterval: () => 1, clearInterval() {}, setTimeout, clearTimeout,
    addEventListener: (type, handler) => windowListeners.set(type, handler), removeEventListener: type => windowListeners.delete(type),
  });
  const overlay = runtime.IntentLock.interventionOverlay.createInterventionOverlay({});
  overlay.show({ intent: 'Write the tests' });
  assert.equal(opened, 1);
  windowListeners.get('toggle')({ type: 'toggle', newState: 'closed' });
  assert.equal(opened, 1);
  windowListeners.get('toggle')({ type: 'toggle', newState: 'open' });
  assert.equal(opened, 2);
  overlay.hide();
  assert.equal(windowListeners.has('toggle'), false, 'nothing is left on the page');
});

test('the budget waits on every lock but its own, and a session without one counts up', async () => {
  const { overlay, find } = await mount();
  const running = { startTime: Date.now() - 18 * 60_000, timeBudget: 45 };
  overlay.show({ session: running, state: { nonce: 'a' } });
  assert.match(find('[data-role="waiting-text"]').textContent, /^Budget waiting · 2[67]:\d\d left$/);
  assert.equal(find('[data-role="timer"]').hidden, true);

  overlay.show({ session: { ...running, timeBudget: 1 }, state: { nonce: 'b', kind: 'budget' }, reason: 'Time budget exceeded.' });
  assert.equal(find('[data-role="waiting"]').hidden, true);
  assert.match(find('[data-role="timer"]').textContent, /over$/);

  overlay.show({ session: { ...running, pausedAt: Date.now() }, state: { nonce: 'c', kind: 'policy', originalUrl: 'https://x.example/' } });
  assert.equal(find('[data-role="waiting"]').hidden, true, 'a pause the person chose is not the lock waiting');
  assert.equal(find('[data-role="badge"]').textContent, 'Site blocked · Your list');

  overlay.show({ session: { startTime: Date.now() - 4_360_000, timeBudget: null }, state: { nonce: 'd' } });
  assert.equal(find('[data-role="badge"]').textContent, 'Drift detected · No budget');
  assert.equal(find('[data-role="timer"]').textContent, '1:12:40 elapsed');
  assert.match(find('[data-role="reason"]').textContent, /^Open session with no time limit\./);
});

test('the budget lock never promises a session-long allow', async () => {
  const { overlay, find } = await mount();
  overlay.show({ state: { nonce: 'n', kind: 'budget' } });
  find('#intentlock-mark-related').checked = true;
  find('#intentlock-mark-related').dispatchEvent({ type: 'change' });
  assert.equal(find('[data-role="continue-label"]').textContent, 'Continue anyway');
});
