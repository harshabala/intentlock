import assert from 'node:assert/strict';
import test from 'node:test';
import { privacyChrome, until } from './helpers/privacy-chrome.mjs';
import { openSessionPage } from './helpers/session-page.mjs';
import * as client from '../storage-client.js';
import * as policy from '../heuristic-policy.js';

const h = privacyChrome();
globalThis.chrome = h.chrome;
await import('../background.js');
await h.send({ type: 'CONFIG_UPDATED' });
await client.initializeStorageClient();
// The page shares this file's storage client, so both see the same epoch.
const loadPage = () => openSessionPage({ chrome: h.chrome, shared: { 'storage-client.js': client } });
const submit = page => page.get('intent-form').requestSubmit();

for (const type of ['SESSION_STARTED', 'END_ACTIVE_SESSION']) {
  for (const delivery of ['after deletion', 'before deletion but before rendering']) {
    test(`newtab ${type} success ${delivery} never renders deleted intent`, async () => {
      await h.send({ type: 'DELETE_ALL_DATA' });
      h.local.hasSeenOnboarding = true;
      if (type === 'END_ACTIVE_SESSION') await client.sendStorageAction({
        type: 'SESSION_STARTED',
        session: { id: 'old-session', intent: 'synthetic deleted intent', isActive: true, startTime: Date.now(), events: [] },
      });
      const page = await loadPage();
      h.holdNextReply((message, response) => message.type === type && response?.status === 'ok');
      if (type === 'SESSION_STARTED') {
        page.get('intent-input').value = 'synthetic deleted intent';
        submit(page);
      } else {
        assert.equal(page.text('session-intent'), 'synthetic deleted intent');
        page.get('end-btn').click();
        assert.equal(page.get('end-modal').hidden, false);
        page.get('confirm-end').click();
      }
      await until(() => h.isReplyHeld);
      assert.ok(h.local.activeSession || h.local.sessionHistory?.length, 'action persisted before holding only its reply');
      if (delivery.startsWith('before')) {
        h.releaseReply();
        h.holdNext(op => op.area === 'local' && op.method === 'remove');
        const deleting = h.send({ type: 'DELETE_ALL_DATA' });
        await until(() => h.isHeld);
        const redisplayedDuringDeletion = page.document.body.textContent.includes('synthetic deleted intent');
        h.release();
        await deleting;
        assert.equal(redisplayedDuringDeletion, false, 'accepted reply must not render after the deletion fence');
      } else await h.send({ type: 'DELETE_ALL_DATA' });
      if (delivery.startsWith('after')) h.releaseReply();
      await page.settle();
      assert.deepEqual(Object.keys(h.local), ['privacyMutationState']);
      assert.equal(page.document.body.textContent.includes('synthetic deleted intent'), false);
      assert.ok(page.get('intent-form'), 'deletion leaves the fresh form visible');
      assert.equal(page.get('intent-input').value, '', 'the fresh form is empty');
      assert.equal(page.location.href.includes('history.html'), false, 'no report opens for a deleted session');
    });
  }
}

test('onboarding ignores success accepted before deletion but rendered afterward', async () => {
  await h.send({ type: 'DELETE_ALL_DATA' });
  h.local.hasSeenOnboarding = false;
  const page = await loadPage();
  h.holdNextReply((message, response) => response?.status === 'ok' && message.type === 'STORAGE_MUTATION');
  page.get('step-tab-5').click();
  await until(() => h.isReplyHeld);
  h.releaseReply();
  h.holdNext(op => op.area === 'local' && op.method === 'remove');
  const deleting = h.send({ type: 'DELETE_ALL_DATA' });
  await until(() => h.isHeld);
  const ready = page.view.textContent.includes('5 of 5');
  h.release();
  await deleting;
  assert.equal(ready, false, 'obsolete onboarding reply must not replace the fresh form');
  assert.ok(page.get('intent-form'), 'deletion leaves the fresh form visible');
  assert.deepEqual(Object.keys(h.local), ['privacyMutationState']);
});

test('newtab rejects malformed time budgets without starting a session', async () => {
  await h.send({ type: 'DELETE_ALL_DATA' });
  h.local.hasSeenOnboarding = true;
  for (const value of ['12abc', 'abc', '1.5', '0', '481', '-5', '1e2']) {
    const page = await loadPage();
    page.get('intent-input').value = 'synthetic budget intent';
    page.get('time-budget').value = value;
    submit(page);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.local.activeSession, undefined, `${value} must not start a session`);
    assert.equal(page.get('time-budget').getAttribute('aria-invalid'), 'true', value);
    assert.equal(page.get('budget-error').hidden, false, `${value} needs a visible error`);
  }
  for (const [value, expected] of [['', null], [' 45 ', 45]]) {
    const page = await loadPage();
    page.get('intent-input').value = 'synthetic budget intent';
    page.get('time-budget').value = value;
    submit(page);
    await until(() => h.local.activeSession);
    assert.equal(h.local.activeSession.timeBudget, expected, JSON.stringify(value));
    await h.send({ type: 'DELETE_ALL_DATA' });
    h.local.hasSeenOnboarding = true;
  }
});

test('newtab shows the effective rules, budget and AI status before starting', async () => {
  await h.send({ type: 'DELETE_ALL_DATA' });
  h.local.hasSeenOnboarding = true;
  h.local.heuristicPolicy = { ...policy.buildDefaultPolicy('deep_work', 'strict'), setupCompleted: true,
    customBlockDomains: ['a.example', 'b.example'], customAllowDomains: ['c.example'] };
  let page = await loadPage();
  const summary = () => page.get('effective-rules').textContent;
  await until(() => summary().length > 0);
  assert.match(summary(), /2 custom blocks, 1 custom allow/);
  assert.match(summary(), /30-minute budget/, 'the form starts at 30 minutes');
  page.document.querySelector('[data-preset=""]').click();
  assert.match(summary(), /no time budget/);
  assert.match(summary(), /I'm using my built-in rules/);
  const intent = page.get('intent-input');
  intent.value = 'fix the login bug in our react app';
  intent.dispatchEvent({ type: 'input' });
  const budget = page.get('time-budget');
  budget.value = '45';
  budget.dispatchEvent({ type: 'input' });
  assert.match(summary(), /^Rules: Coding, strict strictness/);
  assert.match(summary(), /45-minute budget/);

  h.local.llmProviderConfig = { providerId: 'openai', model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1/chat/completions' };
  page = await loadPage();
  await until(() => /OpenAI/.test(page.get('effective-rules').textContent));
  assert.match(page.get('effective-rules').textContent, /I need your OpenAI key again\. Until then I'll use my built-in rules/);
  assert.equal(page.get('effective-rules').textContent.includes('sk-'), false);
  await h.send({ type: 'DELETE_ALL_DATA' });
});
