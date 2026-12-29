import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { privacyChrome, until } from './helpers/privacy-chrome.mjs';
import { installViewGlobals } from './helpers/view-dom.mjs';
import { buildDefaultPolicy } from '../heuristic-policy.js';

const h = privacyChrome();
const document = await installViewGlobals(h.chrome, 'onboarding');
await import('../background.js');
await h.send({ type: 'CONFIG_UPDATED' });
const { initializeStorageClient } = await import('../storage-client.js');
await initializeStorageClient();
const { showOnboardingWizard } = await import('../onboarding.js');

async function open({ deleting = false } = {}) {
  await h.send({ type: 'DELETE_ALL_DATA' });
  const container = document.createElement('div');
  document.body.children = [];
  document.body.appendChild(container);
  const forms = [];
  showOnboardingWizard(container, {
    showNewSessionForm: (host, answers) => { forms.push(answers); host.textContent = ''; },
    isDeletionInProgress: () => deleting,
  });
  const $ = (id) => container.querySelector(`#${id}`);
  return { container, forms, $, step: () => $('setup-step-label').textContent, hidden: (id) => $(id).classList.contains('hidden') };
}

function type(el, value) {
  el.value = value;
  el.dispatchEvent({ type: 'input', target: el });
}

test('the five steps store the policy before showing Ready, then hand the answers to the form', async () => {
  const { $, step, forms, container, hidden } = await open();
  assert.equal(step(), 'Setup · 1 of 5');
  $('step-next-btn').click();
  assert.equal(step(), 'Setup · 2 of 5');
  type($('onboard-intent-input'), 'fix the login bug in our react app');
  container.querySelectorAll('.budget-pill').find((el) => el.getAttribute('data-budget') === '25').click();
  $('step-next-btn').click();
  assert.equal(step(), 'Setup · 3 of 5');
  const modes = () => $('work-modes').children;
  assert.equal(modes().length, 12);
  assert.equal(modes().find((el) => el.getAttribute('aria-pressed') === 'true').textContent, 'Coding', 'the mode read from the intent is preselected');
  $('step-next-btn').click();
  const strict = container.querySelectorAll('input').find((el) => el.value === 'strict');
  strict.dispatchEvent({ type: 'change', target: strict });
  h.holdNext((op) => op.method === 'set' && op.value?.hasSeenOnboarding);
  $('step-next-btn').click();
  await until(() => h.isHeld);
  assert.equal(h.local.hasSeenOnboarding, undefined);
  assert.equal(step(), 'Setup · 4 of 5');
  assert.equal($('step-next-label').textContent, 'Saving…');
  assert.equal($('step-next-btn').disabled, true);
  h.release();
  await until(() => step() === 'Setup · 5 of 5');
  assert.equal(h.local.hasSeenOnboarding, true);
  assert.deepEqual(h.local.heuristicPolicy, { ...buildDefaultPolicy('coding', 'strict'), setupCompleted: true });
  assert.equal($('summary-intent').textContent, 'fix the login bug in our react app');
  assert.equal($('summary-budget').textContent, '25 min');
  assert.equal($('summary-strength').textContent, 'Strict');
  assert.equal($('summary-mode').textContent, 'Coding');
  assert.equal(hidden('step-next-btn'), true);
  $('step-finish-btn').click();
  assert.deepEqual(forms, [{ intent: 'fix the login bug in our react app', timeBudget: 25 }]);
});

test('jumping to Ready from a tab saves first, and a failed save stays put with the error', async () => {
  const { $, step } = await open();
  h.failNext((op) => op.method === 'set' && op.value?.hasSeenOnboarding);
  $('step-tab-5').click();
  await until(() => !$('setup-error').hidden);
  assert.equal($('setup-error-text').textContent, 'Could not save your setup. Check browser storage and try again.');
  assert.equal(step(), 'Setup · 1 of 5');
  assert.equal($('step-next-btn').disabled, false);
  assert.equal(h.local.hasSeenOnboarding, undefined);
  $('step-tab-5').click();
  await until(() => step() === 'Setup · 5 of 5');
  assert.equal(h.local.hasSeenOnboarding, true);
});

test('Skip setup stores the standard rules and opens the form', async () => {
  const { $, forms } = await open();
  $('skip-setup-btn').click();
  await until(() => forms.length === 1);
  assert.deepEqual(h.local.heuristicPolicy, { ...buildDefaultPolicy('deep_work', 'balanced'), setupCompleted: true });
});

test('nothing is stored while data deletion is in progress', async () => {
  const { $, step, forms } = await open({ deleting: true });
  $('step-tab-5').click();
  $('skip-setup-btn').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(step(), 'Setup · 1 of 5');
  assert.equal(forms.length, 0);
  assert.equal($('setup-error').hidden, false);
  assert.deepEqual(Object.keys(h.local), ['privacyMutationState']);
});

test('a picked work mode is what gets stored, whatever the intent reads as', async () => {
  const { $, step } = await open();
  $('step-tab-3').click();
  $('work-modes').children.find((el) => el.textContent === 'Writing').click();
  $('step-tab-5').click();
  await until(() => step() === 'Setup · 5 of 5');
  assert.deepEqual(h.local.heuristicPolicy, { ...buildDefaultPolicy('writing', 'balanced'), setupCompleted: true });
});

test('the lock rehearsal sends no message and stores nothing', async () => {
  const { $, hidden } = await open();
  const send = h.chrome.runtime.sendMessage;
  const sent = [];
  h.chrome.runtime.sendMessage = (message) => { sent.push(message.type); };
  try {
    const before = JSON.stringify([h.local, h.session]);
    $('rehearse-btn').click();
    assert.equal($('lock-rehearsal').hidden, false);
    assert.equal($('continue-btn').disabled, true);
    type($('why-input'), 'needed for reference');
    assert.equal($('continue-btn').disabled, false);
    $('lock-form').dispatchEvent({ type: 'submit', preventDefault() {} });
    assert.equal(hidden('resolution-panel'), false);
    for (const id of ['reset-lock-btn', 'close-tab-btn', 'reset-lock-btn', 'end-session-btn']) $(id).click();
    assert.deepEqual(sent, []);
    assert.equal(JSON.stringify([h.local, h.session]), before);
  } finally { h.chrome.runtime.sendMessage = send; }
});

test('setup never asks for an API key', async () => {
  const source = await readFile(new URL('../views/onboarding.html', import.meta.url), 'utf8') + await readFile(new URL('../onboarding.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /api[-_ ]?key|type="password"/i);
});
