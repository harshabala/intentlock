import { applyStorageCommand } from '../storage-authority.js';
import { registerErrorLogAuthority } from '../error-log.js';
registerErrorLogAuthority(applyStorageCommand);
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import { beginStorageDeletion, endStorageDeletion } from '../storage-queue.js';

// Node 18 may not expose the browser Web Crypto global.
globalThis.crypto ??= webcrypto;

let storageData = {
  errorLog: [],
  llmProviderConfig: {
    providerId: 'gemini',
    model: 'gemini-2.0-flash',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
  },
};

globalThis.chrome = {
  storage: {
    session: {
      get: (keys, callback) => callback({ llmApiKey: 'gemini-test-key' }),
    },
    local: {
      get: (keys, callback) => {
        const res = {};
        const keysArr = Array.isArray(keys) ? keys : [keys];
        for (const key of keysArr) {
          if (storageData[key] !== undefined) res[key] = storageData[key];
        }
        callback(res);
      },
      set: (data, callback) => {
        Object.assign(storageData, data);
        if (callback) callback();
      },
    },
  },
};

import {
  cleanJsonString,
  getProvider,
  providerRequiresApiKey,
  validateApiKey,
  validateProviderConfig,
  isLlmConfigured,
  getLlmConfig,
  chatCompletion,
  listProviderModels,
  modelListUrl,
  PROVIDER_LIST,
  testProviderConnection,
} from '../providers.js';
import { clearLlmBackoff, getBackoffKind } from '../llm-backoff.js';

test('getProvider does not map unknown ids to OpenAI', () => {
  assert.equal(getProvider('unknown'), null);
  assert.equal(getProvider('none'), null);
  assert.equal(getProvider('openai').id, 'openai');
});

test('providerRequiresApiKey respects local and custom auth settings', () => {
  assert.equal(providerRequiresApiKey('ollama'), false);
  assert.equal(providerRequiresApiKey('gemini'), true);
  assert.equal(providerRequiresApiKey('custom', { authType: 'none' }), false);
  assert.equal(providerRequiresApiKey('custom', { authType: 'bearer' }), true);
});

test('validateApiKey enforces provider-specific key formats', () => {
  assert.equal(validateApiKey('openai', ''), 'API key is required for this provider.');
  assert.match(validateApiKey('openai', 'bad'), /sk-/);
  assert.match(validateApiKey('openai', 'AIzaSyD_valid_key_example_12345'), /Gemini key/i);
  assert.equal(validateApiKey('ollama', ''), null);
  assert.equal(validateApiKey('gemini', 'AIzaSyD_valid_key_example_12345'), null);
});

test('validateProviderConfig requires custom provider fields', () => {
  assert.match(
    validateProviderConfig({ providerId: 'custom', customLabel: '', baseUrl: '', model: '' }),
    /name/i,
  );
  assert.equal(
    validateProviderConfig({
      providerId: 'custom',
      customLabel: 'My API',
      baseUrl: 'https://api.example.com/v1/chat/completions',
      model: 'my-model',
    }),
    null,
  );
});

test('isLlmConfigured allows local providers without API keys', () => {
  assert.equal(isLlmConfigured({ providerId: 'ollama', provider: getProvider('ollama'), model: 'm' }), true);
  assert.equal(
    isLlmConfigured({ providerId: 'gemini', provider: getProvider('gemini'), apiKey: null }),
    false,
  );
  assert.equal(isLlmConfigured({ providerId: 'unknown', apiKey: 'sk-test-key' }), false);
  assert.equal(isLlmConfigured({ providerId: 'none', apiKey: 'sk-test-key' }), false);
  assert.equal(isLlmConfigured({ apiKey: 'sk-test-key' }), false);
});

test('getLlmConfig reads provider config and session API key', async () => {
  const config = await getLlmConfig();
  assert.equal(config.providerId, 'gemini');
  assert.equal(config.apiKey, 'gemini-test-key');
  assert.equal(config.model, 'gemini-2.0-flash');
});

test('built-in provider auth mode ignores persisted tampering', async () => {
  const previousConfig = storageData.llmProviderConfig;
  const previousSessionGet = globalThis.chrome.storage.session.get;
  storageData.llmProviderConfig = {
    providerId: 'openai',
    model: 'gpt-4o-mini',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    authType: 'query',
  };
  globalThis.chrome.storage.session.get = (_keys, callback) => callback({ llmApiKey: 'sk-test-key' });
  try {
    const config = await getLlmConfig();
    assert.equal(config.authType, 'bearer');
  } finally {
    storageData.llmProviderConfig = previousConfig;
    globalThis.chrome.storage.session.get = previousSessionGet;
  }
});

test('built-in provider keys never enter request URLs', async () => {
  const previousConfig = storageData.llmProviderConfig;
  const previousSessionGet = globalThis.chrome.storage.session.get;
  const previousFetch = globalThis.fetch;
  storageData.llmProviderConfig = {
    providerId: 'openai',
    model: 'gpt-4o-mini',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    authType: 'query',
  };
  globalThis.chrome.storage.session.get = (_keys, callback) => callback({ llmApiKey: 'sk-test-key' });
  let requestUrl = '';
  let requestHeaders = null;
  globalThis.fetch = async (url, options) => {
    requestUrl = url;
    requestHeaders = options.headers;
    return { ok: true, json: async () => ({ choices: [{ message: { content: '{}' } }] }) };
  };
  try {
    const result = await chatCompletion('auth test');
    assert.equal(result.ok, true);
    assert.equal(requestUrl, 'https://api.openai.com/v1/chat/completions');
    assert.equal(requestHeaders.Authorization, 'Bearer sk-test-key');
    assert.equal(requestHeaders['x-api-key'], undefined);
    assert.doesNotMatch(requestUrl, /key=/);
  } finally {
    storageData.llmProviderConfig = previousConfig;
    globalThis.chrome.storage.session.get = previousSessionGet;
    globalThis.fetch = previousFetch;
  }
});

test('getLlmConfig never uses a local key alias as a request credential', async () => {
  const previousConfig = storageData.llmProviderConfig;
  const previousKey = storageData.llmApiKey;
  const previousSessionGet = globalThis.chrome.storage.session.get;
  storageData.llmProviderConfig = { providerId: 'openai' };
  storageData.llmApiKey = 'local-llm-key';
  globalThis.chrome.storage.session.get = (_keys, callback) => callback({});
  try {
    const config = await getLlmConfig();
    assert.equal(config.apiKey, null);
    assert.equal(isLlmConfigured(config), false);
  } finally {
    storageData.llmProviderConfig = previousConfig;
    if (previousKey === undefined) delete storageData.llmApiKey;
    else storageData.llmApiKey = previousKey;
    globalThis.chrome.storage.session.get = previousSessionGet;
  }
});

test('chatCompletion routes Gemini requests to generateContent endpoint', async () => {
  let requestUrl = '';
  let requestBody = null;

  globalThis.fetch = async (url, options) => {
    requestUrl = url;
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '{"aligned": true, "confidence": 0.9}' }] } }],
      }),
    };
  };

  const result = await chatCompletion('test prompt', { jsonMode: true, maxTokens: 50, temperature: 0.1 });
  assert.equal(result.ok, true);
  assert.equal(result.text, '{"aligned": true, "confidence": 0.9}');
  assert.match(requestUrl, /generateContent\?key=/);
  assert.equal(requestBody.generationConfig.responseMimeType, 'application/json');
});

test('chatCompletion routes Ollama requests to local chat endpoint', async () => {
  globalThis.chrome.storage.local.get = (keys, callback) => callback({
    llmProviderConfig: {
      providerId: 'ollama',
      model: 'llama3.2',
      baseUrl: 'http://localhost:11434/api/chat',
    },
  });
  globalThis.chrome.storage.session.get = (keys, callback) => callback({});

  let requestUrl = '';
  let requestBody = null;

  globalThis.fetch = async (url, options) => {
    requestUrl = url;
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        message: { content: '{"steps": ["A", "B", "C"]}' },
      }),
    };
  };

  const result = await chatCompletion('plan prompt', { jsonMode: true });
  assert.equal(requestUrl, 'http://localhost:11434/api/chat');
  assert.equal(requestBody.format, 'json');
  assert.equal(requestBody.stream, false);
  assert.equal(result.ok, true);
  assert.equal(result.text, '{"steps": ["A", "B", "C"]}');
});

test('chatCompletion logs and returns structured error on API failure', async () => {
  storageData.errorLog = [];
  globalThis.fetch = async () => ({
    ok: false,
    status: 429,
    text: async () => '{"error":{"message":"quota exceeded"}}',
  });

  const result = await chatCompletion('test prompt');
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'quota_exceeded');
  assert.equal(storageData.errorLog.length, 1);
  assert.match(storageData.errorLog[0].message, /quota|rate limit/i);
});

test('cleanJsonString helper strips markdown fences and surrounding whitespaces', () => {
  assert.equal(
    cleanJsonString('```json\n{"aligned": true}\n```'),
    '{"aligned": true}',
  );
});

test('unknown provider id does not become a live OpenAI send', async () => {
  const previousConfig = storageData.llmProviderConfig;
  const previousSessionGet = globalThis.chrome.storage.session.get;
  const previousLocalGet = globalThis.chrome.storage.local.get;
  const previousFetch = globalThis.fetch;
  const restoreLocalGet = (keys, callback) => {
    const res = {};
    const keysArr = Array.isArray(keys) ? keys : [keys];
    for (const key of keysArr) {
      if (storageData[key] !== undefined) res[key] = storageData[key];
    }
    callback(res);
  };
  globalThis.chrome.storage.local.get = restoreLocalGet;
  globalThis.chrome.storage.session.get = (_keys, callback) => callback({ llmApiKey: 'sk-test-key' });
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    throw new Error('fetch should not run for unknown provider');
  };
  try {
    storageData.llmProviderConfig = { providerId: 'none' };
    let result = await chatCompletion('should not send');
    assert.equal(result.ok, false);
    assert.equal(called, false);
    assert.equal(isLlmConfigured(await getLlmConfig()), false);

    delete storageData.llmProviderConfig;
    result = await chatCompletion('missing config');
    assert.equal(result.ok, false);
    assert.equal(called, false);
    assert.equal(isLlmConfigured(await getLlmConfig()), false);

    storageData.llmProviderConfig = { providerId: 'not-a-provider' };
    result = await chatCompletion('unknown id');
    assert.equal(result.ok, false);
    assert.equal(called, false);
    const config = await getLlmConfig();
    assert.notEqual(config.providerId, 'openai');
    assert.equal(isLlmConfigured(config), false);
  } finally {
    if (previousConfig === undefined) delete storageData.llmProviderConfig;
    else storageData.llmProviderConfig = previousConfig;
    globalThis.chrome.storage.session.get = previousSessionGet;
    globalThis.chrome.storage.local.get = previousLocalGet;
    globalThis.fetch = previousFetch;
  }
});

test('chatCompletion does not call a provider when tracking is disabled', async () => {
  globalThis.chrome.storage.local.get = (keys, callback) => callback({
    trackingEnabled: false,
    llmProviderConfig: {
      providerId: 'ollama',
      model: 'llama3.2',
      baseUrl: 'http://localhost:11434/api/chat',
    },
  });
  globalThis.chrome.storage.session.get = (keys, callback) => callback({});
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    throw new Error('fetch should not run');
  };

  const result = await chatCompletion('disabled');
  assert.equal(result.error.code, 'tracking_disabled');
  assert.equal(called, false);
});

test('chatCompletion is blocked while delete-all data is in progress', async () => {
  beginStorageDeletion();
  try {
    let called = false;
    globalThis.fetch = async () => {
      called = true;
      throw new Error('fetch should not run during deletion');
    };

    const result = await chatCompletion('deletion boundary');
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'data_deletion');
    assert.equal(called, false);
  } finally {
    endStorageDeletion();
  }
});

// Earlier cases replace the storage getters; restore data-backed ones.
function useStorageData() {
  const previous = [globalThis.chrome.storage.local.get, globalThis.chrome.storage.session.get];
  globalThis.chrome.storage.local.get = (keys, callback) => {
    const list = Array.isArray(keys) ? keys : [keys];
    callback(Object.fromEntries(list.filter(key => storageData[key] !== undefined).map(key => [key, storageData[key]])));
  };
  globalThis.chrome.storage.session.get = (_keys, callback) => callback({ llmApiKey: 'gemini-test-key' });
  return () => { [globalThis.chrome.storage.local.get, globalThis.chrome.storage.session.get] = previous; };
}

test('provider failures pause AI briefly and honor Retry-After without retrying every page', async () => {
  const { clearLlmBackoff, getQuotaBackoffUntil, TRANSIENT_BACKOFF_MS } = await import('../llm-backoff.js');
  const previousConfig = storageData.llmProviderConfig;
  storageData.llmProviderConfig = { providerId: 'gemini', model: 'gemini-2.0-flash',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models' };
  let calls = 0;
  const restore = useStorageData();
  try {
    for (const [name, respond, expectedMs] of [
      ['network', async () => { throw new TypeError('Failed to fetch'); }, TRANSIENT_BACKOFF_MS],
      ['server', async () => ({ ok: false, status: 503, headers: new Map(), text: async () => 'unavailable' }), TRANSIENT_BACKOFF_MS],
      ['rate limit', async () => ({ ok: false, status: 429, headers: new Map([['retry-after', '120']]),
        text: async () => '{"error":{"message":"rate limit"}}' }), 120_000],
    ]) {
      clearLlmBackoff();
      calls = 0;
      globalThis.fetch = async (...args) => { calls += 1; return respond(...args); };
      const before = Date.now();
      const first = await chatCompletion(`backoff ${name}`);
      assert.equal(first.ok, false, name + JSON.stringify(first));
      const pause = getQuotaBackoffUntil() - before;
      assert.ok(pause >= expectedMs - 50 && pause <= expectedMs + 1000, `${name} paused ${pause}ms`);
      const second = await chatCompletion(`backoff ${name} again`);
      assert.equal(second.error.code, 'quota_backoff', name);
      assert.equal(calls, 1, `${name} must not retry during the pause`);
    }
  } finally {
    restore();
    clearLlmBackoff();
    storageData.llmProviderConfig = previousConfig;
  }
});

test('an opt-out that aborts a request is not logged as a provider failure', async () => {
  const { clearLlmBackoff, isLlmBackedOff } = await import('../llm-backoff.js');
  clearLlmBackoff();
  storageData.errorLog = [];
  const restore = useStorageData();
  globalThis.fetch = async () => {
    storageData.trackingEnabled = false;
    const error = new Error('aborted');
    error.name = 'AbortError';
    throw error;
  };
  try {
    const result = await chatCompletion('opt-out during request');
    assert.equal(result.error.code, 'tracking_disabled');
    assert.equal(storageData.errorLog.length, 0);
    assert.equal(isLlmBackedOff(), false);
  } finally {
    restore();
    delete storageData.trackingEnabled;
    clearLlmBackoff();
  }
});

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const json = body => ({ ok: true, json: async () => body });
async function withProvider({ config = {}, key = null, fetch }, run) {
  const before = [globalThis.chrome.storage.local.get, globalThis.chrome.storage.session.get, globalThis.fetch];
  const calls = [];
  globalThis.chrome.storage.local.get = (_keys, callback) => callback(config);
  globalThis.chrome.storage.session.get = (_keys, callback) => callback(key ? { llmApiKey: key } : {});
  globalThis.fetch = async (url, options) => { calls.push({ url, ...options }); return fetch(url, options, calls.length); };
  try { return await run(calls); } finally {
    [globalThis.chrome.storage.local.get, globalThis.chrome.storage.session.get, globalThis.fetch] = before;
  }
}

test('no provider carries a built-in model name, and none counts as set up without one', () => {
  for (const provider of PROVIDER_LIST) {
    assert.equal('defaultModel' in provider, false, provider.id);
    assert.equal(isLlmConfigured({ providerId: provider.id, apiKey: 'k', customLabel: 'x', baseUrl: provider.defaultBaseUrl || 'https://a.example/v1/chat/completions' }), false);
  }
});

test('the model list comes from next to the address each provider is called at', () => {
  const url = (providerId, baseUrl = getProvider(providerId).defaultBaseUrl, apiStyle) => modelListUrl({ providerId, baseUrl, apiStyle });
  assert.equal(url('openai'), 'https://api.openai.com/v1/models');
  assert.equal(url('gemini'), GEMINI_URL);
  assert.equal(url('grok'), 'https://api.x.ai/v1/language-models');
  assert.equal(url('ollama'), 'http://localhost:11434/api/tags');
  assert.equal(url('lmstudio'), 'http://localhost:1234/v1/models');
  assert.equal(url('custom', 'https://a.example/v1/chat/completions/', 'openai'), 'https://a.example/v1/models');
  assert.equal(url('custom', 'https://a.example/generate', 'openai'), null);
});

test('Gemini models are read page by page, keep only what can answer a prompt, and the key stays out of the address', async () => {
  await withProvider({ fetch: url => json(url.includes('pageToken=two')
    ? { models: [{ name: 'models/c', supportedGenerationMethods: ['generateContent'] }] }
    : { models: [{ name: 'models/a', supportedGenerationMethods: ['generateContent', 'countTokens'] }, { name: 'models/b', supportedGenerationMethods: ['embedContent'] }], nextPageToken: 'two' }) },
  async (calls) => {
    const result = await listProviderModels({ providerId: 'gemini', key: 'synthetic-gemini-key' });
    assert.deepEqual(result, { ok: true, models: ['a', 'c'] });
    assert.equal(calls.length, 2);
    for (const call of calls) {
      assert.equal(call.method, 'GET');
      assert.equal(call.body, undefined);
      assert.equal(call.redirect, 'error');
      assert.doesNotMatch(call.url, /synthetic-gemini-key/);
      assert.deepEqual(call.headers, { 'x-goog-api-key': 'synthetic-gemini-key' });
    }
  });
});

test('each list format is read, newest first where dates are given', async () => {
  const list = (providerId, body) => withProvider({ fetch: () => json(body) }, () => listProviderModels({ providerId, key: 'sk-synthetic' }));
  assert.deepEqual((await list('openai', { data: [{ id: 'old', created: 1 }, { id: 'new', created: 9 }, { id: 7 }, null] })).models, ['new', 'old']);
  assert.deepEqual((await list('grok', { models: [{ id: 'x', created: 1 }] })).models, ['x']);
  assert.deepEqual((await list('ollama', { models: [{ name: 'b:latest' }, { name: 'a:3b' }] })).models, ['a:3b', 'b:latest']);
});

test('a saved key lists models only at the address it was saved for', async () => {
  const config = { llmProviderConfig: { providerId: 'openai', model: 'm' } };
  await withProvider({ config, key: 'sk-saved', fetch: () => json({ data: [] }) }, async (calls) => {
    assert.equal((await listProviderModels({ providerId: 'openai' })).ok, true);
    assert.equal(calls[0].headers.Authorization, 'Bearer sk-saved');
    const other = await listProviderModels({ providerId: 'custom', customLabel: 'x', baseUrl: 'https://b.example/v1/chat/completions', authType: 'bearer', apiStyle: 'openai' });
    assert.equal(other.code, 'no_key');
    assert.equal((await listProviderModels({ providerId: 'openai', extra: 'x' })).ok, false);
    assert.equal(calls.length, 1);
  });
  await withProvider({ config: { trackingEnabled: false }, fetch: () => json({ data: [] }) }, async (calls) => {
    assert.equal((await listProviderModels({ providerId: 'ollama' })).ok, false);
    assert.equal(calls.length, 0, 'nothing is sent while tracking is off');
  });
});

test('only a provider without a list asks for a typed name', async () => {
  const fail = (status, body = '') => () => ({ ok: false, status, text: async () => body });
  const custom = { providerId: 'custom', customLabel: 'x', baseUrl: 'https://b.example/v1/chat/completions', authType: 'bearer', apiStyle: 'openai', key: 'k' };
  assert.equal((await withProvider({ fetch: fail(404) }, () => listProviderModels(custom))).unlisted, true);
  const rejected = await withProvider({ fetch: fail(401) }, () => listProviderModels({ providerId: 'openai', key: 'sk-x' }));
  assert.equal(rejected.code, 'invalid_api_key');
  assert.equal(rejected.unlisted, undefined);
});

test('a setting the model refuses is changed once and remembered', async () => {
  const config = { llmProviderConfig: { providerId: 'openai', model: 'synthetic-reasoner' } };
  const refuse = text => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: { message: text } }) });
  const answer = (_url, options) => {
    const body = JSON.parse(options.body);
    if ('max_tokens' in body) return refuse("Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead.");
    if ('temperature' in body) return refuse("Unsupported value: 'temperature' does not support 0.1 with this model.");
    return json({ choices: [{ message: { content: '{}' } }] });
  };
  await withProvider({ config, key: 'sk-x', fetch: answer }, async (calls) => {
    assert.equal((await chatCompletion('first')).ok, true);
    assert.equal(calls.length, 3);
    const body = JSON.parse(calls[2].body);
    assert.ok(body.max_completion_tokens >= 1000, 'leaves room for a model that reasons first');
    assert.equal((await chatCompletion('second')).ok, true);
    assert.equal(calls.length, 4);
  });
});

test('Gemini is asked to think briefly, and a model without that setting still answers', async () => {
  const config = { llmProviderConfig: { providerId: 'gemini', model: 'synthetic-no-levels', baseUrl: GEMINI_URL } };
  const answer = (_url, options) => (JSON.parse(options.body).generationConfig.thinkingConfig
    ? { ok: false, status: 400, text: async () => '{"error":{"message":"Thinking level is not supported for this model."}}' }
    : json({ candidates: [{ content: { parts: [{ text: '{}' }] } }] }));
  await withProvider({ config, key: 'k', fetch: answer }, async (calls) => {
    assert.equal((await testProviderConnection()).ok, true);
    assert.deepEqual(JSON.parse(calls[0].body).generationConfig.thinkingConfig, { thinkingLevel: 'low' });
    assert.equal((await testProviderConnection()).ok, true);
    assert.equal(calls.length, 3, 'the refusal is remembered');
  });
});

test('a slow model is a timeout, a failed connection is not, and both say what happened', async (t) => {
  const config = { llmProviderConfig: { providerId: 'gemini', model: 'm', baseUrl: GEMINI_URL } };
  const never = (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
  // A hand-driven setTimeout: the built-in fake timers work differently in Node 18.
  const waiting = async (seconds, run) => {
    const timers = [];
    const fake = t.mock.method(globalThis, 'setTimeout', (fire, ms) => timers.push({ fire, ms }));
    try {
      let result;
      const done = run().then(value => { result = value; });
      await new Promise(setImmediate);
      assert.deepEqual(timers.map(timer => timer.ms), [seconds * 1000]);
      assert.equal(result, undefined, `still waiting just before ${seconds} seconds`);
      timers[0].fire();
      await done;
      return result;
    } finally {
      fake.mock.restore();
    }
  };
  const slow = await withProvider({ config, key: 'k', fetch: never }, () => waiting(28, () => testProviderConnection()));
  assert.deepEqual([slow.code, slow.message], ['provider_timeout', 'No answer within 28 seconds.']);
  const check = await withProvider({ config, key: 'k', fetch: never }, () => waiting(20, () => chatCompletion('slow check')));
  assert.equal(check.error.code, 'provider_timeout');
  assert.equal(getBackoffKind(), 'slow');
  clearLlmBackoff();
  const down = await withProvider({ config, key: 'k', fetch: () => { throw new TypeError('Failed to fetch'); } }, () => testProviderConnection());
  assert.equal(down.code, 'network_error');
  assert.match(down.message, /Failed to fetch/);
});

test('a model that answers with no text fails the connection test', async () => {
  const config = { llmProviderConfig: { providerId: 'gemini', model: 'm', baseUrl: GEMINI_URL } };
  const parts = list => () => json({ candidates: [{ content: { parts: list } }] });
  const silent = await withProvider({ config, key: 'k', fetch: parts([{ text: 'thinking', thought: true }]) }, () => testProviderConnection());
  assert.equal(silent.ok, false);
  assert.equal(silent.code, 'empty_response');
  assert.equal((await withProvider({ config, key: 'k', fetch: parts([{ text: 'x', thought: true }, { text: '{}' }]) }, () => testProviderConnection())).ok, true);
});
