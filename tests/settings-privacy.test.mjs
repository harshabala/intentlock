import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { privacyChrome, until } from './helpers/privacy-chrome.mjs';
import { createOverlayDocument } from './helpers/overlay-dom.mjs';
import * as providers from '../providers.js';
import * as policy from '../heuristic-policy.js';
import * as logs from '../error-log.js';
import * as privacy from '../privacy-utils.js';
import * as client from '../storage-client.js';

const h = privacyChrome();
globalThis.chrome = h.chrome;
await import('../background.js');
await h.send({ type: 'CONFIG_UPDATED' });

const VOID = new Set(['meta', 'link', 'input', 'br', 'img']);

// The real page markup, as nodes of the test DOM.
function parsePage(document, html) {
  const stack = [document.body];
  for (const [, close, tag, attrs] of html.slice(html.indexOf('<main')).matchAll(/<(\/?)([a-z]\w*)([^>]*)>/g)) {
    if (close) {
      if (stack.length > 1 && stack.at(-1).tagName === tag.toUpperCase()) stack.pop();
      continue;
    }
    const el = document.createElement(tag);
    for (const [, name, value] of attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
      el.setAttribute(name, value ?? '');
      if (name === 'hidden') el.hidden = true;
    }
    stack.at(-1).appendChild(el);
    if (!VOID.has(tag)) stack.push(el);
  }
}

async function loadSettings(client, { hash = '', reply = () => undefined, sent = [] } = {}) {
  for (const area of ['local', 'session']) {
    const get = h.chrome.storage[area].get;
    h.chrome.storage[area].get = (keys, callback) => get(keys, data => queueMicrotask(() => callback(data)));
  }
  const { document } = createOverlayDocument();
  const read = file => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
  parsePage(document, await read('options.html'));
  document.querySelectorAll = selector => document.body.querySelectorAll(selector);
  let onReady;
  document.addEventListener = (type, handler) => { if (type === 'DOMContentLoaded') onReady = handler; };
  // The engine messages belong to the worker's own tests: answer them here.
  const page = { ...h.chrome, runtime: Object.create(h.chrome.runtime, {
    sendMessage: { value(message, callback) {
      sent.push(message);
      if (['GET_ENGINE_STATUS', 'TEST_ENGINE', 'LIST_MODELS'].includes(message.type)) {
        queueMicrotask(() => callback?.(reply(message)));
        return;
      }
      h.chrome.runtime.sendMessage(message, callback);
    } },
  }) };
  const context = vm.createContext({
    ...providers, ...policy, ...logs, ...privacy, ...client, document, chrome: page,
    installShell() {}, isPageDark: () => false, IntentLock: { dither: { isReduced: () => true, initGravityField() {} } },
    window: { addEventListener() {} }, location: { hash }, URL,
    requestAnimationFrame: callback => callback(), console, setTimeout: () => 0, clearTimeout() {},
  });
  const strip = source => source.replace(/^import[\s\S]*?;\n/gm, '').replace(/^export /gm, '');
  vm.runInContext(strip(await read('ui.js')), context, { filename: 'ui.js' });
  vm.runInContext(strip(await read('options.js')), context, { filename: 'options.js' });
  await onReady();
  return document;
}

test('real Settings save cannot attach a late-read epoch to old config and key', async () => {
  const document = await loadSettings(client);
  await until(() => document.getElementById('provider-select').value !== '');
  document.getElementById('provider-select').value = 'ollama';
  document.getElementById('model-input').value = 'synthetic-old-model';
  document.getElementById('base-url-input').value = 'http://127.0.0.1:11434/api/chat';
  document.getElementById('api-key').value = 'synthetic-old-key';
  const get = chrome.storage.local.get;
  let releaseRead;
  chrome.storage.local.get = (keys, callback) => {
    if (keys?.includes('privacyMutationState')) releaseRead = () => get(keys, callback);
    else get(keys, callback);
  };
  const button = document.getElementById('save-provider-btn');
  button.click();
  chrome.storage.local.get = get;
  const deleted = await h.send({ type: 'DELETE_ALL_DATA' });
  assert.equal(deleted.status, 'ok');
  releaseRead?.();
  await until(() => button.disabled === false);
  assert.equal(h.local.llmProviderConfig, undefined);
  assert.equal(h.session.llmApiKey, undefined);
  assert.deepEqual(Object.keys(h.local), ['privacyMutationState']);
});

test('a newly opened Settings page retains deletion retry while its client is blocked', async () => {
  h.session.llmApiKey = 'synthetic-leftover';
  h.failNext(op => op.area === 'session' && op.method === 'clear');
  const failure = await h.send({ type: 'DELETE_ALL_DATA' });
  assert.equal(failure.status, 'error');
  const retryClient = await import('../storage-client.js?new-retry-page');
  const document = await loadSettings(retryClient);
  assert.equal(document.getElementById('page-alert').hidden, false);
  const button = document.getElementById('clear-data-btn');
  button.click();
  assert.equal(h.local.privacyMutationState.deleting, true, 'one click only asks for confirmation');
  assert.equal(document.getElementById('clear-data-label').textContent, 'Confirm clear?');
  button.click();
  await until(() => h.local.privacyMutationState.deleting === false);
  assert.equal(h.session.llmApiKey, undefined);
  assert.equal(document.getElementById('cleared-view').hidden, false);
  assert.equal(document.getElementById('settings-view').hidden, true);
});

test('Settings success queued before deletion cannot restore saved-key UI afterward', async () => {
  const document = await loadSettings(client);
  await until(() => document.getElementById('provider-select').value !== '');
  document.getElementById('provider-select').value = 'ollama';
  document.getElementById('model-input').value = 'synthetic-model';
  document.getElementById('base-url-input').value = 'http://127.0.0.1:11434/api/chat';
  document.getElementById('api-key').value = 'synthetic-key';
  h.holdNextReply((message, response) => message.command === 'saveProvider' && response.status === 'ok');
  document.getElementById('save-provider-btn').click();
  await until(() => h.isReplyHeld);
  h.releaseReply();
  h.holdNext(op => op.area === 'local' && op.method === 'remove');
  const deleting = h.send({ type: 'DELETE_ALL_DATA' });
  await until(() => h.isHeld);
  const obsoleteSuccess = document.getElementById('provider-status').textContent.includes('Saved');
  h.release();
  await deleting;
  assert.equal(obsoleteSuccess, false, 'deleted credentials must not be presented as saved');
  assert.deepEqual(Object.keys(h.local), ['privacyMutationState']);
  assert.equal(h.session.llmApiKey, undefined);
});

test('Settings rejects unparseable domain lines without a partial save and accepts pasted URLs', async () => {
  const document = await loadSettings(client);
  await until(() => document.getElementById('provider-select').value !== '');
  const block = document.getElementById('custom-block-domains');
  const allow = document.getElementById('custom-allow-domains');
  const save = document.getElementById('save-sites-btn');
  block.value = 'synthetic-block.example\nnot a domain\nlocalhost:3000';
  allow.value = '';
  save.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.local.heuristicPolicy?.customBlockDomains?.includes('synthetic-block.example') || false, false);
  assert.equal(block.getAttribute('aria-invalid'), 'true');
  assert.equal(document.getElementById('domains-feedback').hidden, false);
  assert.match(document.getElementById('domains-feedback-text').textContent, /^Always block, line 2 is not a valid domain.*1 more/);

  block.value = 'https://www.Synthetic-Block.example/path?q=1\nsynthetic-block.example\n';
  allow.value = 'http://work.synthetic-block.example';
  save.click();
  await until(() => h.local.heuristicPolicy?.customBlockDomains);
  assert.deepEqual(h.local.heuristicPolicy.customBlockDomains, ['synthetic-block.example']);
  assert.deepEqual(h.local.heuristicPolicy.customAllowDomains, ['work.synthetic-block.example']);
  assert.notEqual(block.getAttribute('aria-invalid'), 'true');
  await h.send({ type: 'DELETE_ALL_DATA' });
});

const ollama = { providerId: 'ollama', model: 'synthetic-model', baseUrl: 'http://localhost:11434/api/chat', customLabel: '', authType: 'none', apiStyle: 'ollama' };
const press = (document, group, value) => document.getElementById(group)
  .querySelectorAll('.seg-btn').find(button => button.getAttribute('data-value') === value).click();
const pressed = (document, group) => document.getElementById(group)
  .querySelectorAll('.seg-btn').filter(button => button.getAttribute('aria-pressed') === 'true').map(button => button.getAttribute('data-value'));

test('lock strength keeps a different stored category, hand-made site rules and custom domains', async () => {
  const stored = policy.buildDefaultPolicy('coding', 'balanced');
  stored.categoryPolicies.news = 'block';
  stored.customBlockDomains = ['synthetic-block.example'];
  h.local.heuristicPolicy = stored;
  const document = await loadSettings(client);
  assert.deepEqual(pressed(document, 'work-mode'), ['coding']);
  assert.deepEqual(pressed(document, 'strictness'), ['balanced']);
  assert.match(document.getElementById('work-mode-note').textContent, /Coding/);
  assert.equal(document.getElementById('work-mode-drawer').hidden, false);

  press(document, 'strictness', 'strict');
  await until(() => document.getElementById('lock-status').textContent.startsWith('Saved'));
  const strict = h.local.heuristicPolicy;
  assert.equal(strict.strictness, 'strict');
  assert.equal(strict.intentCategoryId, 'coding');
  assert.equal(strict.categoryPolicies.news, 'block');
  assert.equal(strict.categoryPolicies.gaming, policy.STRICTNESS_PRESETS.strict.gaming);
  assert.deepEqual(strict.customBlockDomains, ['synthetic-block.example']);

  press(document, 'work-mode', 'research');
  await until(() => h.local.heuristicPolicy.intentCategoryId === 'research');
  assert.equal(h.local.heuristicPolicy.strictness, 'strict');
  assert.deepEqual(h.local.heuristicPolicy.categoryPolicies, strict.categoryPolicies);
  assert.deepEqual(h.local.heuristicPolicy.customBlockDomains, ['synthetic-block.example']);
  await h.send({ type: 'DELETE_ALL_DATA' });
});

test('a failed connection offers built-in rules, which turns AI off and removes the key', async () => {
  h.local.llmProviderConfig = structuredClone(ollama);
  h.session.llmApiKey = 'synthetic-key';
  const document = await loadSettings(client, {
    hash: '#ai',
    reply: message => message.type === 'GET_ENGINE_STATUS'
      ? { status: 'ok', engine: 'local', providerId: 'ollama', model: 'synthetic-model', endpoint: 'localhost:11434', state: 'unreachable' }
      : { status: 'ok', ok: false, ms: 2000, message: 'connection refused' },
  });
  assert.equal(document.getElementById('ai-error').hidden, false);
  assert.equal(document.getElementById('ai-error-summary').textContent, 'Could not reach Ollama at http://localhost:11434');
  document.getElementById('retry-settings-btn').click();
  await until(() => document.getElementById('ai-error-detail').textContent === 'Failed after 2,000 ms — connection refused');
  document.getElementById('use-rules-btn').click();
  await until(() => document.getElementById('ai-error').hidden);
  assert.equal(h.session.llmApiKey, undefined);
  assert.equal(h.local.aiDisabled, true);
  assert.equal(providers.isLlmConfigured(await providers.getLlmConfig()), false);
  assert.deepEqual(h.local.llmProviderConfig, ollama, 'the settings stay for turning AI back on');
  assert.equal(document.getElementById('provider-select').value, 'rules');
  await h.send({ type: 'DELETE_ALL_DATA' });
});

test('a saved key is never shown and never leaves with a test of another endpoint', async () => {
  h.local.llmProviderConfig = { providerId: 'custom', customLabel: 'Synthetic', model: 'synthetic-model',
    baseUrl: 'https://one.example/v1/chat', authType: 'bearer', apiStyle: 'openai' };
  h.session.llmApiKey = 'synthetic-secret';
  const sent = [];
  const document = await loadSettings(client, { sent, reply: message => message.type === 'LIST_MODELS'
    ? { status: 'ok', ok: false, unlisted: true } : { status: 'ok', ok: true, ms: 5 } });
  assert.equal(document.getElementById('api-key').value, '');
  assert.match(document.getElementById('api-key').placeholder, /saved in session/);
  assert.doesNotMatch(document.body.textContent, /synthetic-secret/);

  document.getElementById('base-url-input').value = 'https://two.example/v1/chat';
  document.getElementById('test-engine-btn').click();
  await until(() => /Connected/.test(document.getElementById('provider-status').textContent));
  const test = sent.find(message => message.type === 'TEST_ENGINE');
  assert.equal(test.config.baseUrl, 'https://two.example/v1/chat');
  assert.doesNotMatch(JSON.stringify(sent), /synthetic-secret/);
  assert.equal(h.local.llmProviderConfig.baseUrl, 'https://one.example/v1/chat', 'a test saves nothing');

  document.getElementById('save-provider-btn').click();
  await until(() => /saved key was removed/.test(document.getElementById('provider-status').textContent));
  assert.equal(h.session.llmApiKey, undefined);
  await h.send({ type: 'DELETE_ALL_DATA' });
});

test('looking at another engine keeps the saved key, and a rejected key says so', async () => {
  h.local.llmProviderConfig = { providerId: 'openai', customLabel: '', model: 'gpt-4o-mini',
    baseUrl: 'https://api.openai.com/v1/chat/completions', authType: 'bearer', apiStyle: 'openai' };
  h.session.llmApiKey = 'sk-synthetic';
  const document = await loadSettings(client, { reply: message => message.type === 'GET_ENGINE_STATUS'
    ? { status: 'ok', engine: 'cloud', providerId: 'openai', model: 'gpt-4o-mini', state: 'ready' }
    : { status: 'ok', ok: false, ms: 90, code: 'invalid_api_key', message: 'API key is invalid.' } });
  const at = id => document.getElementById(id);
  assert.equal(at('ai-summary-label').textContent, 'OpenAI · gpt-4o-mini · Key saved');
  press(document, 'engine-choice', 'local');
  assert.equal(at('provider-select').value, 'ollama');
  assert.match(at('provider-status').textContent, /Not saved yet/);
  press(document, 'engine-choice', 'rules');
  assert.equal(at('ai-config-body').hidden, true);
  press(document, 'engine-choice', 'cloud');
  assert.equal(at('provider-select').value, 'openai');
  assert.equal(at('remove-key-btn').disabled, false);
  assert.equal(h.session.llmApiKey, 'sk-synthetic', 'nothing changes until Save');
  assert.equal(h.local.aiDisabled, undefined);

  at('test-engine-btn').click();
  await until(() => at('ai-status-meta').textContent === '401 ERR');
  assert.match(at('provider-status').textContent, /missing or rejected/);
  at('remove-key-btn').click();
  await until(() => h.session.llmApiKey === undefined);
  await until(() => /Nothing set up/.test(at('provider-status').textContent));
  await h.send({ type: 'DELETE_ALL_DATA' });
});

test('work mode offers all twelve modes and a mixed group selects nothing', async () => {
  const stored = policy.buildDefaultPolicy('deep_work', 'balanced');
  stored.categoryPolicies.gaming = 'warn';
  stored.categoryPolicies.streaming = 'block';
  h.local.heuristicPolicy = stored;
  const document = await loadSettings(client);
  const modes = document.getElementById('work-mode').querySelectorAll('.seg-btn').map(button => button.getAttribute('data-value')).filter(Boolean);
  assert.deepEqual([...modes].sort(), policy.INTENT_CATEGORIES.map(category => category.id).sort());
  const groups = document.querySelectorAll('.policy-seg');
  assert.equal(groups.length, 4 + policy.SITE_CATEGORIES.length);
  const mixed = groups.find(group => group.getAttribute('data-categories') === 'gaming streaming');
  assert.deepEqual(mixed.querySelectorAll('.seg-btn').map(button => button.getAttribute('aria-pressed')), ['false', 'false', 'false']);
  assert.equal(mixed.parentNode.querySelector('.policy-mixed').hidden, false);
  await h.send({ type: 'DELETE_ALL_DATA' });
});

test('the theme control saves the one that was picked', async () => {
  const document = await loadSettings(client);
  assert.deepEqual(pressed(document, 'workspace-theme'), ['light']);
  press(document, 'workspace-theme', 'auto');
  await until(() => h.local.theme === 'auto');
  await until(() => pressed(document, 'workspace-theme')[0] === 'auto');
  await h.send({ type: 'DELETE_ALL_DATA' });
});

test('an engine that is chosen but not deciding is named beside the one that is', async () => {
  h.local.llmProviderConfig = { providerId: 'openai', customLabel: '', model: 'gpt-4o-mini',
    baseUrl: 'https://api.openai.com/v1/chat/completions', authType: 'bearer', apiStyle: 'openai' };
  const status = extra => () => ({ status: 'ok', engine: 'cloud', providerId: 'openai', model: 'gpt-4o-mini', state: 'ready', ...extra });
  const text = (document, id) => document.getElementById(id).textContent;

  const noKey = await loadSettings(client, { reply: status({ engine: 'rules', state: 'unconfigured' }) });
  assert.equal(text(noKey, 'ai-title'), 'Cloud AI');
  assert.equal(noKey.getElementById('ai-fallback-badge').hidden, false);
  assert.equal(text(noKey, 'ai-summary-label'), 'Chosen: Cloud AI (OpenAI) · Falling back to Built-in rules (no key saved)');
  noKey.getElementById('ai-disclosure-btn').click();
  assert.equal(text(noKey, 'ai-fallback-badge-label'), 'Fallback active');
  assert.equal(text(noKey, 'ai-summary-label'), 'OpenAI · gpt-4o-mini');
  assert.equal(text(noKey, 'engine-mode-badge'), 'Active: Built-in rules');

  const limited = await loadSettings(client, { reply: status({ state: 'rate_limited', backoffUntil: Date.now() + 41_500 }) });
  assert.equal(text(limited, 'ai-summary-label'), 'OpenAI · gpt-4o-mini · Rate limited — retry in 42s');
  assert.equal(limited.getElementById('ai-fallback').hidden, false);
  const unknown = await loadSettings(client, { reply: status({ state: 'rate_limited', backoffUntil: null }) });
  assert.equal(text(unknown, 'ai-summary-label'), 'OpenAI · gpt-4o-mini · Rate limited');

  h.session.llmApiKey = 'synthetic';
  const ready = await loadSettings(client, { reply: status({}) });
  assert.equal(ready.getElementById('ai-fallback-badge').hidden, true);
  assert.equal(ready.getElementById('ai-fallback').hidden, true);
  await h.send({ type: 'DELETE_ALL_DATA' });
});

test('#ai and #sites open their panel and move focus to it', async () => {
  for (const [hash, trigger, panel] of [['#ai', 'ai-disclosure-btn', 'ai-submenu'], ['#sites', 'policies-disclosure-btn', 'policies-submenu']]) {
    const document = await loadSettings(client, { hash });
    assert.equal(document.getElementById(panel).hidden, false);
    assert.equal(document.activeElement.id, trigger);
  }
});

test('the models are the ones the key can use, and a retired one has to be replaced before saving', async () => {
  h.local.llmProviderConfig = { providerId: 'gemini', customLabel: '', model: 'retired-model',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models', authType: 'query', apiStyle: 'gemini' };
  h.session.llmApiKey = 'synthetic-gemini-key-000';
  const sent = [];
  const document = await loadSettings(client, { sent, reply: message => ({
    GET_ENGINE_STATUS: { status: 'ok', engine: 'cloud', providerId: 'gemini', model: 'retired-model', state: 'model_gone' },
    LIST_MODELS: { status: 'ok', ok: true, models: ['model-a', 'model-b'] },
  })[message.type] });
  const at = id => document.getElementById(id);
  assert.match(at('ai-fallback-reason').textContent, /no longer offers retired-model/);
  assert.equal(sent.some(message => message.type === 'LIST_MODELS'), false, 'nothing is asked until the panel opens');
  at('ai-disclosure-btn').click();
  await until(() => /retired-model is no longer offered/.test(at('model-note').textContent));
  assert.doesNotMatch(JSON.stringify(sent), /synthetic-gemini-key/);
  assert.deepEqual(at('model-select').children.map(option => option.value), ['', 'model-a', 'model-b']);
  at('save-provider-btn').click();
  await until(() => /Pick a model first/.test(at('provider-status').textContent));
  at('model-select').value = 'model-b';
  at('model-select').dispatchEvent({ type: 'change' });
  at('save-provider-btn').click();
  await until(() => h.local.llmProviderConfig.model === 'model-b');
  await h.send({ type: 'DELETE_ALL_DATA' });
});
