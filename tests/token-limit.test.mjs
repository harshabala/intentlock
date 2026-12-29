import assert from 'node:assert/strict';
import test from 'node:test';
import { privacyChrome } from './helpers/privacy-chrome.mjs';
import { installViewGlobals } from './helpers/view-dom.mjs';

const MIN = 60_000;
const h = privacyChrome();
await installViewGlobals(h.chrome, 'token-limit');
const { initializeStorageClient } = await import('../storage-client.js');
await initializeStorageClient();
const { render, resetLabel, sessionStatus } = await import('../views/token-limit.js');

const NOW = Date.now();
const session = { id: 's', isActive: true, startTime: NOW - 10 * MIN, timeBudget: 30 };
const engine = { status: 'ok', engine: 'cloud', providerLabel: 'OpenAI', state: 'rate_limited', backoffUntil: NOW + 42 * MIN, tokensUsed: 12480 };

function show(data) {
  const view = render({}, data);
  view.destroy();
  return { $: (id) => view.el.querySelector(`#${id}`), text: (id) => view.el.querySelector(`#${id}`).textContent };
}

test('the reset window counts down', () => {
  assert.equal(resetLabel(NOW + 42 * MIN, NOW), 'In 42 min');
  assert.equal(resetLabel(NOW + 30_000, NOW), 'In 30 sec');
  assert.equal(resetLabel(NOW + 90 * MIN, NOW), 'In 1 h 30 min');
  assert.equal(resetLabel(NOW - 1, NOW), 'Now');
  assert.equal(resetLabel(null, NOW), 'Unknown');
});

test('the session status follows budget, overrun and pause', () => {
  assert.equal(sessionStatus(session, NOW), 'Active · 20:00 left');
  assert.equal(sessionStatus({ ...session, timeBudget: 5 }, NOW), 'Active · 05:00 over');
  assert.equal(sessionStatus({ ...session, timeBudget: null, pausedAt: NOW - 5 * MIN }, NOW), 'Paused · 05:00');
  assert.equal(sessionStatus(null, NOW), 'No session');
});

test('usage shows only what is known, never a quota', () => {
  const known = show({ session, engine });
  assert.equal(known.text('token-provider'), 'OpenAI');
  assert.equal(known.text('token-usage'), '12,480');
  assert.doesNotMatch(known.text('token-usage'), /\/|%/);
  const unknown = show({ session, engine: { ...engine, tokensUsed: 0 } });
  assert.equal(unknown.$('token-usage-row').hidden, true);
  assert.equal(known.$('token-usage-row').hidden, false);
  assert.equal(unknown.$('token-unknown').hidden, false);
});

test('the actions lead to Settings and back to the session', () => {
  let continued = 0;
  const { $ } = show({ session, engine, onContinue: () => { continued += 1; } });
  assert.equal($('switch-local-btn').getAttribute('href'), 'options.html#ai');
  $('token-continue').click();
  assert.equal(continued, 1);
});

test('a switch to a local engine clears the warning', () => {
  const { $, text } = show({ session, engine: { ...engine, engine: 'local', state: 'ready', backoffUntil: null } });
  assert.equal(text('token-status-text'), 'Local mode active');
  assert.equal($('local-switch-banner').hidden, false);
});
