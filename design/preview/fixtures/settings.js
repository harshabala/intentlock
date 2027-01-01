// Settings states for design/preview/shot.mjs. All data is invented.
(globalThis.__fixtures ??= []).push(() => {
  const policy = (extra = {}) => ({ version: 1, intentCategoryId: 'deep_work', strictness: 'balanced', categoryPolicies: {},
    customBlockDomains: [], customAllowDomains: [], setupCompleted: true, ...extra });
  const ollama = { providerId: 'ollama', model: 'llama3.2:3b', baseUrl: 'http://localhost:11434/api/chat', customLabel: '', authType: 'none', apiStyle: 'ollama' };
  const openai = { providerId: 'openai', model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1/chat/completions', customLabel: '', authType: 'bearer', apiStyle: 'openai' };
  const custom = { providerId: 'custom', model: 'synthetic-model', baseUrl: 'https://llm.example.com/v1/chat/completions',
    customLabel: 'A provider with a rather long name that has to wrap somewhere sensible', authType: 'bearer', apiStyle: 'openai' };
  // Follows saves, so the title and the ACTIVE mark move as they do in the extension.
  const status = (state = 'ready') => (_message, local) => {
    const config = local.llmProviderConfig;
    const isLocal = config?.providerId === 'ollama' || config?.providerId === 'lmstudio';
    const off = !config?.model;
    return { status: 'ok', engine: off || state === 'unconfigured' ? 'rules' : isLocal ? 'local' : 'cloud', providerId: config?.providerId ?? null,
      providerLabel: config?.customLabel || config?.providerId, model: config?.model || null, endpoint: config ? new URL(config.baseUrl).host : null,
      state: off ? 'unconfigured' : state, backoffUntil: state === 'rate_limited' ? Date.now() + 42_000 : null, tokensUsed: 0 };
  };
  const mutate = (message, local) => {
    const { command, payload } = message;
    if (command === 'saveProvider') local.llmProviderConfig = payload.config;
    if (command === 'theme') chrome.storage.local.set({ theme: payload.theme });
    if (command === 'reduceDither') chrome.storage.local.set({ reduceDither: payload.enabled });
    return { status: 'ok', value: {} };
  };
  const settings = (config, { state, msg, local, session } = {}) => ({
    local: { heuristicPolicy: policy(), ...(config ? { llmProviderConfig: config } : {}), ...local },
    session,
    msg: { GET_ENGINE_STATUS: status(state), STORAGE_MUTATION: mutate, TEST_ENGINE: { status: 'ok', ok: true, ms: 184, message: 'Connected.' },
      LIST_MODELS: { status: 'ok', ok: true, models: ['synthetic-large', 'synthetic-small', 'synthetic-model'] }, ...msg },
  });
  return {
    settings: settings(ollama),
    'settings-rules': settings(null),
    'settings-cloud': settings(openai, { session: { llmApiKey: 'synthetic' } }),
    'settings-custom': settings(custom, { session: { llmApiKey: 'synthetic' } }),
    'settings-no-key': settings(openai, { state: 'unconfigured' }),
    'settings-rejected': settings(openai, { session: { llmApiKey: 'synthetic' }, msg: { TEST_ENGINE: { status: 'ok', ok: false, ms: 120, code: 'invalid_api_key', message: 'API key is invalid.' } } }),
    'settings-cloud-down': settings(openai, { session: { llmApiKey: 'synthetic' }, msg: { TEST_ENGINE: { status: 'ok', ok: false, ms: 120, code: 'network_error', message: 'Could not reach the API.' } } }),
    'settings-limited': settings(openai, { state: 'rate_limited', session: { llmApiKey: 'synthetic' } }),
    'settings-mixed': settings(ollama, { local: { heuristicPolicy: policy({ intentCategoryId: 'coding', categoryPolicies: { streaming: 'block', gaming: 'warn' } }) } }),
    'settings-unreachable': settings(ollama, { state: 'unreachable' }),
    'settings-test-fails': settings(ollama, { msg: { TEST_ENGINE: { status: 'ok', ok: false, ms: 2000, message: 'connection refused.' } } }),
    'settings-other-mode': settings(ollama, { local: { heuristicPolicy: policy({ intentCategoryId: 'coding', strictness: 'strict' }) } }),
    'settings-save-error': settings(ollama, { msg: { STORAGE_MUTATION: { status: 'error', message: 'Unable to persist the change.' } } }),
  };
});
