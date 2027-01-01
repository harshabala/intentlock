import assert from 'node:assert/strict';
import test from 'node:test';
import { privacyChrome } from './helpers/privacy-chrome.mjs';

const h = privacyChrome();
h.chrome.tabs.get = (id, cb) => { const tab = { id, url: 'https://unlisted.example/private-path?q=1' }; cb?.(tab); return Promise.resolve(tab); };
globalThis.chrome = h.chrome;
const worker = await import('../background.js');
const queue = await import('../storage-queue.js');
const { clearLlmBackoff } = await import('../llm-backoff.js');
const { clearDriftCache } = await import('../drift-cache.js');
await queue.enqueueStorageMutation(() => {});
await worker.reloadConfig();
const client = await import('../storage-client.js');
await client.initializeStorageClient();
const settle = async () => { for (let i = 0; i < 6; i++) { await new Promise(r => setTimeout(r, 5)); await queue.enqueueStorageMutation(() => {}); } };
const status = () => h.send({ type: 'GET_ENGINE_STATUS' });
const testEngine = (config) => h.send(config === undefined ? { type: 'TEST_ENGINE' } : { type: 'TEST_ENGINE', config });
const page = 'https://unlisted.example/private-path?q=1';

const openai = { providerId: 'openai', model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1/chat/completions' };
const ollama = { providerId: 'ollama', model: 'llama3.2', baseUrl: 'http://localhost:11434/api/chat' };
const answer = (content, usage) => async () => ({ ok: true, json: async () => ({ choices: [{ message: { content } }], ...(usage ? { usage } : {}) }) });

function use(config, key) {
  h.local.llmProviderConfig = config;
  if (key) h.session.llmApiKey = key;
  else delete h.session.llmApiKey;
}
async function start() {
  h.local.trackingEnabled = true;
  await client.sendStorageAction({ type: 'SESSION_STARTED', session: {
    id: `e-${Math.random()}`, intent: 'write the quarterly budget memo', isActive: true, startTime: Date.now(), events: [] } });
  await settle();
  clearDriftCache();
  h.local.decisionTrace = [];
}
async function navigate() {
  await h.send({ type: 'CONTENT_EVENT', payload: { actionType: 'PAGE_SIGNALS', url: page, pageTitle: 'A page', pageText: 'private-snippet' } }, { id: 'privacy-test', tab: { id: 4 }, url: page });
  await settle();
}

test('engine status names what decides checks', async () => {
  delete h.local.llmProviderConfig;
  assert.deepEqual(await status(), { status: 'ok', engine: 'rules', providerId: null, providerLabel: null, model: null, endpoint: null,
    state: 'unconfigured', backoffUntil: null, tokensUsed: null });
  use(openai);
  assert.equal((await status()).engine, 'rules', 'no key, so the AI does not decide');
  assert.equal((await status()).state, 'unconfigured');
  use(openai, 'sk-synthetic-key');
  const cloud = await status();
  assert.deepEqual([cloud.engine, cloud.state, cloud.endpoint, cloud.providerLabel], ['cloud', 'ready', 'api.openai.com', 'OpenAI']);
  assert.equal(JSON.stringify(cloud).includes('synthetic-key'), false);
  use({ ...ollama, baseUrl: 'http://127.0.0.1:9999/api/chat' });
  assert.deepEqual([(await status()).engine, (await status()).endpoint], ['local', '127.0.0.1:9999']);
  use({ providerId: 'custom', customLabel: 'Mine', model: 'm', baseUrl: 'http://localhost:8080/v1', authType: 'none' });
  assert.deepEqual([(await status()).engine, (await status()).providerLabel], ['local', 'Mine']);
});

test('an AI verdict decides lastCheck and adds only reported tokens', async () => {
  await start();
  use(openai, 'sk-synthetic-key');
  globalThis.fetch = answer('{"aligned": false, "confidence": 0.86}', { total_tokens: 120 });
  await navigate();
  const session = h.local.activeSession;
  assert.equal(session.tokensUsed, 120);
  assert.equal(session.lastCheck.engine, 'cloud');
  assert.equal(session.lastCheck.verdict, 'drift');
  assert.equal(session.lastCheck.score, 0.14);
  assert.equal(session.lastCheck.host, 'unlisted.example');
  const entry = h.local.decisionTrace[0];
  assert.deepEqual([entry.type, entry.engine, entry.model, entry.score], ['ai_trace', 'cloud', 'gpt-4o-mini', 0.14]);
  assert.equal(JSON.stringify(h.local.decisionTrace).includes('private-path'), false);
  assert.equal((await status()).tokensUsed, 120);
  await h.send({ type: 'CONTENT_EVENT', payload: { actionType: 'PAGE_DWELL', url: page, dwellMs: 1000, dwellDeltaMs: 1000 } }, { id: 'privacy-test', tab: { id: 4 }, url: page });
  await settle();
  assert.equal(h.local.activeSession.lastCheck.engine, 'cloud', 'rules without an opinion keep the AI verdict');
});

test('tokens stay absent when the provider reports none', async () => {
  await start();
  use(openai, 'sk-synthetic-key');
  globalThis.fetch = answer('{"aligned": true, "confidence": 0.9}');
  await navigate();
  assert.equal(h.local.activeSession.lastCheck.verdict, 'aligned');
  assert.equal('tokensUsed' in h.local.activeSession, false);
});

test('a rate limit and an unreachable engine are told apart, traced and survive in storage', async () => {
  for (const [state, fetchStub] of [
    ['rate_limited', async () => ({ ok: false, status: 429, text: async () => '{"error":{"message":"limit at https://provider.example/account/7?key=abc"}}' })],
    ['unreachable', async () => { throw new TypeError('fetch failed'); }],
  ]) {
    clearLlmBackoff();
    await start();
    use(ollama);
    globalThis.fetch = fetchStub;
    await navigate();
    const current = await status();
    assert.equal(current.state, state);
    assert.ok(current.backoffUntil > Date.now());
    assert.equal(h.local.llmBackoffKind, state);
    const entry = h.local.decisionTrace.find(item => item.type === 'api');
    assert.equal(entry.host, 'unlisted.example');
    assert.equal(JSON.stringify(entry).includes('provider.example'), false, 'provider text is not traced');
    assert.equal(h.local.activeSession.lastCheck.engine, 'rules', 'a failed AI check decides nothing');
  }
  // Reconnecting ends the pause.
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ message: { content: '{}' } }) });
  const reconnected = await testEngine();
  assert.equal(reconnected.ok, true);
  assert.equal((await status()).state, 'ready');
  assert.equal(h.local.llmBackoffUntil, undefined);
});

test('TEST_ENGINE sends no user data and never forwards a saved key to a new address', async () => {
  await start();
  use(openai, 'sk-synthetic-key');
  const requests = [];
  globalThis.fetch = async (url, options) => { requests.push({ url, options }); return { ok: true, json: async () => ({ choices: [{ message: { content: '{}' } }], usage: { total_tokens: 9 } }) }; };
  const good = await testEngine();
  assert.equal(good.status, 'ok');
  assert.equal(good.ok, true);
  assert.ok(Number.isFinite(good.ms));
  assert.equal(requests[0].options.headers.Authorization, 'Bearer sk-synthetic-key');
  assert.equal(requests[0].options.body.includes('quarterly'), false);
  assert.equal(h.local.activeSession.tokensUsed, 9);

  const custom = { providerId: 'custom', customLabel: 'Other', model: 'm', baseUrl: 'https://other.example/v1', authType: 'bearer', apiStyle: 'openai' };
  const keyless = await testEngine(custom);
  assert.equal(keyless.ok, false);
  assert.equal(requests.length, 1, 'nothing is sent without a key for that address');
  const keyed = await testEngine({ ...custom, key: 'synthetic-form-key' });
  assert.equal(keyed.ok, true);
  assert.equal(requests[1].options.headers.Authorization, 'Bearer synthetic-form-key');
  assert.equal(JSON.stringify([h.local, h.session]).includes('synthetic-form-key'), false, 'a tested key is not stored');
  assert.deepEqual(h.local.llmProviderConfig, openai);
  assert.equal(h.local.activeSession.tokensUsed, 9, 'another engine does not count toward this session');

  for (const config of [{ ...custom, extra: 'x' }, 'openai', { providerId: 'nope' }, { ...custom, baseUrl: 'http://other.example/v1', key: 'k' }]) {
    assert.equal((await testEngine(config)).ok, false, JSON.stringify(config));
  }
  assert.equal(requests.length, 2);
});

test('TEST_ENGINE reports a failure and is refused while tracking is off', async () => {
  await start();
  clearLlmBackoff();
  use(ollama);
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  const failed = await testEngine();
  assert.equal(failed.ok, false);
  assert.match(failed.message, /Could not reach/);
  assert.equal((await status()).state, 'ready', 'a test does not pause checks');
  let called = false;
  globalThis.fetch = async () => { called = true; };
  h.local.trackingEnabled = false;
  assert.equal((await testEngine()).ok, false);
  assert.equal(called, false);
  h.local.trackingEnabled = true;
});

test('an AI answer about a rewritten intent is not a result', async () => {
  await start();
  use(ollama);
  let respond;
  globalThis.fetch = () => new Promise(resolve => { respond = () => resolve({ ok: true, json: async () => ({ message: { content: '{"aligned":false,"confidence":0.9}' }, eval_count: 5 }) }); });
  await navigate();
  await client.sendStorageAction({ type: 'REFINE_INTENT', sessionId: h.local.activeSession.id, intent: 'review the unlisted supplier' });
  respond();
  await settle();
  assert.equal(h.local.activeSession.lastCheck, undefined);
  assert.equal(h.local.activeSession.tokensUsed, 5, 'the tokens were still spent');
  assert.equal(h.local.decisionTrace.some(entry => entry.engine === 'local'), false);
});

test('rulesOnly turns the AI off, clears the key and stops every request until a provider is saved', async () => {
  await start();
  clearLlmBackoff();
  await client.mutateStorage('saveProvider', { config: openai, key: 'sk-synthetic-key' });
  assert.equal((await status()).engine, 'cloud');
  assert.deepEqual(await client.mutateStorage('rulesOnly', {}), { aiDisabled: true });
  assert.equal(h.local.aiDisabled, true);
  assert.equal(h.session.llmApiKey, undefined);
  assert.deepEqual(await status(), { status: 'ok', engine: 'rules', providerId: null, providerLabel: null, model: null, endpoint: null,
    state: 'ready', backoffUntil: null, tokensUsed: null });
  let requests = 0;
  globalThis.fetch = async () => { requests++; return { ok: true, json: async () => ({ choices: [], message: { content: '{}' } }) }; };
  for (const config of [openai, ollama]) {
    use(config, 'sk-synthetic-key');
    clearDriftCache();
    await navigate();
    assert.equal((await testEngine()).ok, false);
    assert.equal((await testEngine({ ...config, ...(config === openai ? { key: 'form-key' } : {}) })).ok, false);
    const { chatCompletion } = await import('../providers.js');
    assert.equal((await chatCompletion('x')).error.code, 'ai_off');
  }
  assert.equal(requests, 0);
  assert.equal(h.local.decisionTrace.some(entry => entry.type === 'api'), false, 'being off is not an error');
  await assert.rejects(client.mutateStorage('rulesOnly', { extra: 1 }));
  await client.mutateStorage('saveProvider', { config: ollama });
  assert.equal(h.local.aiDisabled, false);
  assert.equal((await status()).engine, 'local');
  assert.equal((await testEngine()).ok, true);
  assert.equal(requests, 1);
});

test('a failed rulesOnly write leaves the AI and its key as they were', async () => {
  for (const [area, method, stored] of [['local', 'set', undefined], ['session', 'remove', undefined], ['session', 'remove', false]]) {
    use(openai, 'sk-synthetic-key');
    if (stored === undefined) delete h.local.aiDisabled; else h.local.aiDisabled = stored;
    h.failNext(op => op.area === area && op.method === method);
    await assert.rejects(client.mutateStorage('rulesOnly', {}), /synthetic/);
    assert.equal(h.local.aiDisabled, stored);
    assert.equal(h.session.llmApiKey, 'sk-synthetic-key');
    assert.equal((await status()).engine, 'cloud');
  }
});

test('an AI answer that arrives after deletion writes nothing', async () => {
  await start();
  use(ollama);
  let respond;
  globalThis.fetch = () => new Promise(resolve => { respond = () => resolve({ ok: true, json: async () => ({ message: { content: '{"aligned":false,"confidence":0.9}' }, eval_count: 5 }) }); });
  await navigate();
  assert.equal(typeof respond, 'function');
  await h.send({ type: 'DELETE_ALL_DATA' });
  respond();
  await settle();
  assert.deepEqual(Object.keys(h.local), ['privacyMutationState']);
});

test('a retired model pauses AI until another one is saved', async () => {
  await start();
  clearLlmBackoff();
  use(openai, 'sk-synthetic-key');
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok: false, status: 404, text: async () => '{"error":{"message":"model is no longer available"}}' }; };
  const { chatCompletion } = await import('../providers.js');
  assert.equal((await chatCompletion('one')).error.code, 'not_found');
  assert.equal((await status()).state, 'model_gone');
  await chatCompletion('two');
  assert.equal(calls, 1, 'the same failure is not repeated on every page');
  await client.mutateStorage('saveProvider', { config: { ...openai, model: 'another' } });
  assert.equal((await status()).state, 'ready');
  assert.equal(h.local.llmBackoffKind, undefined);
});
