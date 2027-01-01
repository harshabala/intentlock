// providers.js — Multi-provider LLM adapter for IntentLock

import { classifyApiError, logError, ERROR_TYPES, captureErrorEpoch, isErrorEpochCurrent } from './error-log.js';
import {
  isLlmBackedOff,
  MAX_BACKOFF_MS,
  parseRetryAfterMs,
  setQuotaBackoff,
  shouldLogQuotaError,
  TRANSIENT_BACKOFF_MS,
} from './llm-backoff.js';
import { redactSecrets } from './privacy-utils.js';
import { isStorageDeletionActive } from './storage-queue.js';

export const DEFAULT_PROVIDER_ID = 'openai';

export const PROVIDERS = {
  openai: {
    id: 'openai',
    label: 'OpenAI',
    apiStyle: 'openai',
    defaultBaseUrl: 'https://api.openai.com/v1/chat/completions',
    authType: 'bearer',
    requiresApiKey: true,
    keyHint: 'sk-...',
    keyPlaceholder: 'sk-...',
    description: 'OpenAI models via the OpenAI API.',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    apiStyle: 'gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
    authType: 'query',
    requiresApiKey: true,
    keyHint: 'AIza... (from Google AI Studio)',
    keyPlaceholder: 'AIza...',
    description: 'Free-tier friendly Gemini models via Google AI Studio.',
  },
  grok: {
    id: 'grok',
    label: 'xAI Grok',
    apiStyle: 'openai',
    defaultBaseUrl: 'https://api.x.ai/v1/chat/completions',
    authType: 'bearer',
    requiresApiKey: true,
    keyHint: 'xai-...',
    keyPlaceholder: 'xai-...',
    description: 'Grok models via the xAI API.',
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (local)',
    apiStyle: 'ollama',
    defaultBaseUrl: 'http://localhost:11434/api/chat',
    authType: 'none',
    requiresApiKey: false,
    keyHint: 'No key required',
    keyPlaceholder: 'Not required',
    description: 'Run models locally with Ollama on port 11434.',
    isLocal: true,
  },
  lmstudio: {
    id: 'lmstudio',
    label: 'LM Studio (local)',
    apiStyle: 'openai',
    defaultBaseUrl: 'http://localhost:1234/v1/chat/completions',
    authType: 'none',
    requiresApiKey: false,
    keyHint: 'No key required',
    keyPlaceholder: 'Not required (optional)',
    description: 'OpenAI-compatible local server from LM Studio on port 1234.',
    isLocal: true,
  },
  custom: {
    id: 'custom',
    label: 'Custom provider',
    apiStyle: 'openai',
    defaultBaseUrl: '',
    authType: 'bearer',
    requiresApiKey: true,
    keyHint: 'Provider API key',
    keyPlaceholder: 'Your API key',
    description: 'Any OpenAI-compatible, Gemini, or Ollama endpoint.',
  },
};

export const PROVIDER_LIST = Object.values(PROVIDERS);
const MAX_PROVIDER_CONCURRENCY = 2;
const MAX_PROMPT_LENGTH = 16_000;
const PROVIDER_TIMEOUT_MS = 10_000;
// Chrome stops a service worker whose request goes 30 seconds without an answer, so both limits stay below that.
const CHECK_TIMEOUT_MS = 20_000;
export const TEST_TIMEOUT_MS = 28_000;
// Models that reason first count that toward the same limit, so a limit sized for the short answer would return nothing.
// Only what a model really writes is billed.
const MIN_OUTPUT_TOKENS = 2048;
const MAX_MODELS = 1000;
const MAX_MODEL_PAGES = 10;
const inFlightRequests = new Map();
const activeProviderControllers = new Set();

if (typeof chrome !== 'undefined') {
  chrome.storage?.onChanged?.addListener?.((changes, areaName) => {
    if (areaName !== 'local' || (changes.trackingEnabled?.newValue !== false && changes.aiDisabled?.newValue !== true)) return;
    activeProviderControllers.forEach((controller) => controller.abort());
  });
}

function trackingDisabledResult(providerId) {
  return {
    ok: false,
    error: {
      code: 'tracking_disabled',
      message: 'LLM calls are disabled while tracking is off.',
      providerId,
    },
  };
}

function aiOffResult() {
  return { ok: false, error: { code: 'ai_off', message: 'AI is turned off. Save an AI engine in Settings to turn it on.' } };
}

async function aiIsOff() {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return false;
  return new Promise((resolve) => {
    chrome.storage.local.get(['aiDisabled'], (result) => resolve(result?.aiDisabled === true));
  });
}

async function assertRequestAllowed(providerId) {
  if (isStorageDeletionActive()) {
    const error = new Error('LLM calls are disabled while data deletion is in progress.');
    error.code = 'data_deletion';
    error.providerId = providerId;
    throw error;
  }
  if (await trackingIsDisabled()) {
    const error = new Error('LLM calls are disabled while tracking is off.');
    error.code = 'tracking_disabled';
    error.providerId = providerId;
    throw error;
  }
  if (await aiIsOff()) {
    const { error: { code, message } } = aiOffResult();
    throw Object.assign(new Error(message), { code, providerId });
  }
}

async function fetchWithTimeout(url, options, timeoutMs = PROVIDER_TIMEOUT_MS) {
  const controller = options.controller
    || (typeof AbortController === 'function' ? new AbortController() : null);
  const requestOptions = { ...options };
  delete requestOptions.controller;
  if (controller) activeProviderControllers.add(controller);
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller?.abort(); }, timeoutMs);
  try {
    return await fetch(url, controller ? { ...requestOptions, signal: controller.signal } : requestOptions);
  } catch (error) {
    if (timedOut) {
      const timeoutError = new Error(`No answer within ${Math.round(timeoutMs / 1000)} seconds.`);
      timeoutError.code = 'provider_timeout';
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
    if (controller) activeProviderControllers.delete(controller);
  }
}

function createProviderController() {
  if (typeof AbortController !== 'function') return null;
  const controller = new AbortController();
  activeProviderControllers.add(controller);
  return controller;
}

function isLoopbackHostname(hostname) {
  const normalized = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1';
}

export function validateProviderEndpoint(providerId, baseUrl) {
  const provider = PROVIDERS[providerId];
  if (!provider) return 'Select a supported provider.';
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return 'Enter a valid API endpoint URL.';
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    return 'Endpoint must use HTTP(S) without embedded credentials.';
  }
  if (providerId === 'custom') {
    if (!isLoopbackHostname(parsed.hostname) && parsed.protocol !== 'https:') {
      return 'Custom cloud endpoints must use HTTPS; HTTP is allowed only for localhost.';
    }
    return null;
  }
  if (provider.isLocal) {
    return isLoopbackHostname(parsed.hostname)
      ? null
      : 'Local providers must use a loopback endpoint.';
  }
  const expected = new URL(provider.defaultBaseUrl);
  if (
    parsed.origin !== expected.origin ||
    parsed.pathname !== expected.pathname ||
    parsed.search ||
    parsed.hash
  ) {
    return 'Built-in cloud provider endpoints cannot be overridden.';
  }
  return null;
}

export function cleanJsonString(str) {
  if (typeof str !== 'string') return '';
  let cleaned = str.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```$/, '');
  }
  return cleaned.trim();
}

export function getProvider(providerId) {
  return PROVIDERS[providerId] || null;
}

export function getDefaultProviderConfig(providerId = DEFAULT_PROVIDER_ID) {
  const provider = PROVIDERS[providerId] || PROVIDERS[DEFAULT_PROVIDER_ID];
  return {
    providerId: provider.id,
    model: '',
    baseUrl: provider.defaultBaseUrl,
    customLabel: '',
    authType: provider.authType,
    apiStyle: provider.apiStyle,
  };
}

export function providerRequiresApiKey(providerId, config = {}) {
  if (providerId === 'custom') {
    return (config.authType || 'bearer') !== 'none';
  }
  return Boolean(getProvider(providerId)?.requiresApiKey);
}

export function validateApiKey(providerId, key, config = {}) {
  const trimmed = (key || '').trim();
  if (!trimmed) {
    return providerRequiresApiKey(providerId, config) ? 'API key is required for this provider.' : null;
  }
  if (providerId === 'openai' && trimmed.startsWith('AIza')) {
    return 'This looks like a Google Gemini key. Switch provider to Google Gemini above.';
  }
  if (providerId === 'gemini' && trimmed.startsWith('sk-')) {
    return 'This looks like an OpenAI key. Switch provider to OpenAI above.';
  }
  if (providerId === 'openai' && !trimmed.startsWith('sk-')) {
    return 'OpenAI keys typically start with "sk-".';
  }
  if (providerId === 'grok' && !trimmed.startsWith('xai-') && trimmed.length < 20) {
    return 'xAI keys typically start with "xai-".';
  }
  if (providerId === 'gemini' && trimmed.length < 20) {
    return 'Enter a valid Gemini API key from Google AI Studio.';
  }
  return null;
}

async function throwApiFailure(response, providerId) {
  const bodyText = await response.text().catch(() => '');
  const apiError = classifyApiError(response.status, bodyText, providerId);
  const err = new Error(apiError.message);
  err.apiError = apiError;
  err.bodyText = bodyText;
  err.status = response.status;
  err.retryAfterHeader = response.headers?.get?.('retry-after') || null;
  throw err;
}

export function validateProviderConfig(config) {
  const providerId = config?.providerId;
  if (!providerId || !PROVIDERS[providerId]) return 'Select a supported provider.';
  const provider = PROVIDERS[providerId];
  const baseUrl = config?.baseUrl?.trim() || provider.defaultBaseUrl;

  if (providerId === 'custom') {
    if (!config.customLabel?.trim()) return 'Enter a name for your custom provider.';
    if (!config.baseUrl?.trim()) return 'Enter the API endpoint URL.';
  }

  const endpointError = validateProviderEndpoint(providerId, baseUrl);
  if (endpointError) return endpointError;
  // There is no built-in default: which models exist is the provider's to say.
  if (!config.model?.trim()) return 'Pick a model first.';

  return null;
}

export function isLlmConfigured(config) {
  const providerId = config?.providerId;
  const provider = (config?.provider && config.provider.id === providerId)
    ? config.provider
    : getProvider(providerId);
  if (!providerId || !provider) return false;
  if (validateProviderConfig({ ...config, providerId, baseUrl: config?.baseUrl || provider.defaultBaseUrl }) !== null) {
    return false;
  }

  if (providerId === 'custom') {
    if (providerRequiresApiKey(providerId, config) && !config.apiKey) return false;
    return true;
  }

  if (provider.isLocal) return true;
  return Boolean(config.apiKey);
}

/** True when requests stay on this machine: a built-in local provider or a loopback custom endpoint. */
export function isLocalConfig(config) {
  if (getProvider(config?.providerId)?.isLocal) return true;
  try {
    return config?.providerId === 'custom' && isLoopbackHostname(new URL(config.baseUrl).hostname);
  } catch {
    return false;
  }
}

export function providerLabel(config) {
  if (config?.providerId === 'custom' && config.customLabel?.trim()) return config.customLabel.trim();
  return getProvider(config?.providerId)?.label || null;
}

/** Where a key is sent. A saved key is bound to this and never follows a change of destination. */
export function providerDestination(config) {
  const stored = config && typeof config === 'object' ? config : {};
  const provider = PROVIDERS[stored.providerId] ? stored.providerId : DEFAULT_PROVIDER_ID;
  if (provider !== 'custom') return provider; // Built-in endpoints are fixed.
  return JSON.stringify([provider, String(stored.baseUrl || '').trim(),
    stored.authType || PROVIDERS.custom.authType, stored.apiStyle || PROVIDERS.custom.apiStyle]);
}

export async function getLlmConfig() {
  const unconfigured = {
    providerId: null,
    provider: null,
    apiKey: null,
    model: '',
    baseUrl: '',
    customLabel: '',
    authType: 'none',
    apiStyle: '',
  };

  if (typeof chrome === 'undefined' || !chrome.storage) {
    return unconfigured;
  }

  return new Promise((resolve) => {
    chrome.storage.local.get(['llmProviderConfig', 'aiDisabled'], (localRes) => {
      if (localRes?.aiDisabled === true) {
        resolve({ ...unconfigured, disabled: true });
        return;
      }
      const stored = localRes?.llmProviderConfig || {};
      const providerId = stored.providerId;
      const provider = getProvider(providerId);
      if (!provider) {
        resolve({ ...unconfigured, providerId: providerId || null });
        return;
      }

      const finish = (apiKey) => {
        resolve({
          providerId,
          provider,
          apiKey,
          model: stored.model || '',
          baseUrl: providerId === 'custom' || provider.isLocal
            ? (stored.baseUrl || provider.defaultBaseUrl)
            : provider.defaultBaseUrl,
          customLabel: stored.customLabel || '',
          authType: providerId === 'custom'
            ? (stored.authType || provider.authType)
            : provider.authType,
          apiStyle: stored.apiStyle || provider.apiStyle,
        });
      };

      // The only request credential is the canonical session key. Legacy
      // aliases are migration sources, never credentials.
      if (chrome.storage.session) {
        chrome.storage.session.get(['llmApiKey'], (sessionRes) => {
          finish(typeof sessionRes?.llmApiKey === 'string' && sessionRes.llmApiKey ? sessionRes.llmApiKey : null);
        });
      } else {
        finish(null);
      }
    });
  });
}

async function postProviderJson(url, { providerId, body, headers = {}, timeoutMs }) {
  const controller = createProviderController();
  try {
    await assertRequestAllowed(providerId);
  } catch (error) {
    if (controller) activeProviderControllers.delete(controller);
    throw error;
  }
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    controller,
  }, timeoutMs);
  if (!response.ok) await throwApiFailure(response, providerId);
  return response.json();
}

// Models differ in which optional settings they accept, and say so when they refuse one. What was learned is kept
// per model while the worker runs, so no list of model names is needed here.
const refusedSettings = new Map();
const SETTING_FIXES = {
  max_tokens(body) { body.max_completion_tokens = body.max_tokens; delete body.max_tokens; },
  temperature(body) { delete body.temperature; },
  response_format(body) { delete body.response_format; },
  reasoning_effort(body) { delete body.reasoning_effort; },
  // Gemini words this refusal in several ways ("Thinking level is not supported", "thinking_level").
  thinking(body) { delete body.generationConfig.thinkingConfig; },
};
const hasSetting = (body, name) => (name === 'thinking' ? Boolean(body.generationConfig?.thinkingConfig) : name in body);

async function postAdapted(url, { providerId, model, body, headers, timeoutMs }) {
  const id = JSON.stringify([providerId, new URL(url).origin, model]);
  const refused = refusedSettings.get(id) || new Set();
  for (const name of refused) if (hasSetting(body, name)) SETTING_FIXES[name](body);
  for (;;) {
    try {
      return await postProviderJson(url, { providerId, body, headers, timeoutMs });
    } catch (error) {
      const name = error.status === 400 &&
        Object.keys(SETTING_FIXES).find((setting) => hasSetting(body, setting) && error.bodyText?.toLowerCase().includes(setting));
      if (!name) throw error;
      SETTING_FIXES[name](body);
      refused.add(name);
      refusedSettings.set(id, refused);
    }
  }
}

async function callOpenAiCompatible({ baseUrl, apiKey, model, prompt, jsonMode, maxTokens, temperature, authType, providerId, timeoutMs }) {
  const headers = {};
  let url = baseUrl;
  const effectiveAuthType = providerId === 'custom'
    ? authType
    : (getProvider(providerId)?.authType || 'bearer');

  if (effectiveAuthType === 'bearer' && apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  } else if (effectiveAuthType === 'header' && apiKey) {
    headers['x-api-key'] = apiKey;
  } else if (effectiveAuthType === 'query' && apiKey) {
    const sep = url.includes('?') ? '&' : '?';
    url = `${url}${sep}key=${encodeURIComponent(apiKey)}`;
  }

  const body = {
    model,
    messages: [{ role: 'user', content: prompt }],
    temperature,
    max_tokens: maxTokens,
  };
  if (jsonMode) {
    body.response_format = { type: 'json_object' };
  }
  // A page check is a yes or no; long reasoning only makes it late.
  if (providerId === 'openai') body.reasoning_effort = 'low';

  const data = await postAdapted(url, { providerId, model, body, headers, timeoutMs });
  const usage = data.usage;
  return {
    text: data.choices?.[0]?.message?.content ?? null,
    tokens: Number.isFinite(usage?.total_tokens)
      ? sumUsage(usage.total_tokens)
      : sumUsage(usage?.prompt_tokens, usage?.completion_tokens),
  };
}

async function callGemini({ baseUrl, apiKey, model, prompt, jsonMode, maxTokens, temperature, providerId, timeoutMs }) {
  const root = baseUrl.replace(/\/$/, '');
  const url = `${root}/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature,
      maxOutputTokens: maxTokens,
      // Newer models think at length unless told otherwise.
      thinkingConfig: { thinkingLevel: 'low' },
    },
  };
  if (jsonMode) {
    body.generationConfig.responseMimeType = 'application/json';
  }
  const data = await postAdapted(url, { providerId, model, body, timeoutMs });
  return {
    text: data.candidates?.[0]?.content?.parts?.find((part) => part?.text && !part.thought)?.text ?? null,
    tokens: sumUsage(data.usageMetadata?.totalTokenCount),
  };
}

async function callOllama({ baseUrl, model, prompt, jsonMode, maxTokens, temperature, providerId, timeoutMs }) {
  const body = {
    model,
    messages: [{ role: 'user', content: prompt }],
    stream: false,
    options: { temperature, num_predict: maxTokens },
  };
  if (jsonMode) {
    body.format = 'json';
  }
  const data = await postProviderJson(baseUrl, { providerId, body, timeoutMs });
  return {
    text: data.message?.content ?? null,
    tokens: sumUsage(data.prompt_eval_count, data.eval_count),
  };
}

function sumUsage(...counts) {
  const reported = counts.filter(count => Number.isFinite(count) && count >= 0);
  return reported.length ? reported.reduce((sum, count) => sum + count, 0) : null;
}

function styleOf(config) {
  return config.providerId === 'custom' ? (config.apiStyle || 'openai') : getProvider(config.providerId)?.apiStyle;
}

/** Sends one prompt with the given config. Returns the text and the usage the provider reported, or null. */
async function requestCompletion(config, request) {
  const call = { openai: callOpenAiCompatible, gemini: callGemini, ollama: callOllama }[styleOf(config)];
  if (!call) {
    const error = new Error('Unsupported API format.');
    error.apiError = { code: 'unsupported_provider', message: error.message, providerId: config.providerId };
    throw error;
  }
  const { baseUrl, apiKey, model, authType, providerId } = config;
  return call({ baseUrl, apiKey, model, authType, providerId, ...request, maxTokens: Math.max(MIN_OUTPUT_TOKENS, request.maxTokens) });
}

/** What went wrong, keeping "too slow" apart from "could not connect". */
function describeFailure(error, providerId) {
  if (error.apiError) return error.apiError;
  if (error.code === 'provider_timeout') return { code: 'provider_timeout', status: 0, message: error.message, providerId };
  const apiError = classifyApiError(error.status || 0, '', providerId);
  if (apiError.code !== 'network_error' || !error.message) return apiError;
  return { ...apiError, message: `${apiError.message} (${redactSecrets(error.message).slice(0, 200)})` };
}

async function chatCompletionInternal(prompt, options = {}) {
  const { jsonMode = true, maxTokens = 100, temperature = 0.1, storageEpoch } = options;
  if (isStorageDeletionActive()) {
    return {
      ok: false,
      error: {
        code: 'data_deletion',
        message: 'LLM calls are disabled while data deletion is in progress.',
      },
    };
  }
  const config = await getLlmConfig();

  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    const tracking = await new Promise((resolve) => {
      chrome.storage.local.get(['trackingEnabled'], (result) => resolve(result?.trackingEnabled));
    });
    if (tracking === false) {
      return trackingDisabledResult(config.providerId);
    }
  }

  if (config.disabled) return aiOffResult();
  const configError = validateProviderConfig(config);
  if (configError) {
    const error = { code: 'invalid_provider_config', message: configError, providerId: config.providerId };
    await logError({ type: ERROR_TYPES.CONFIG, message: configError, details: redactSecrets(error), source: 'chatCompletion' }, storageEpoch);
    return { ok: false, error };
  }

  if (!isLlmConfigured(config)) {
    return { ok: false, error: { code: 'not_configured', message: 'LLM provider is not configured.', providerId: config.providerId } };
  }

  if (isLlmBackedOff()) {
    return {
      ok: false,
      error: {
        code: 'quota_backoff',
        message: "Your AI provider had a problem, so I'm using my built-in rules for now. Try again later, or pick another model in Settings.",
        providerId: config.providerId,
      },
    };
  }

  try {
    const { text, tokens } = await requestCompletion(config, { prompt, jsonMode, maxTokens, temperature, timeoutMs: CHECK_TIMEOUT_MS });
    // Usage is passed on only when the provider reported it; it is never estimated.
    const usage = tokens === null ? {} : { tokens };

    if (!await isErrorEpochCurrent(storageEpoch)) return { ok: false, error: { code: 'data_deletion', message: 'Data changed during this request.' } };
    if (!text) {
      const emptyError = { code: 'empty_response', message: 'API returned an empty response.', providerId: config.providerId };
      await logError({
        type: ERROR_TYPES.API,
        message: emptyError.message,
        details: emptyError,
        source: 'chatCompletion',
      }, storageEpoch);
      return { ok: false, error: emptyError, ...usage };
    }

    return { ok: true, text, ...usage };
  } catch (error) {
    if (!await isErrorEpochCurrent(storageEpoch)) return { ok: false, error: { code: 'data_deletion', message: 'Data changed during this request.' } };
    // An opt-out aborts in-flight requests; that is not a provider failure.
    if (error?.code === 'tracking_disabled' || await trackingIsDisabled()) {
      return trackingDisabledResult(error.providerId || config.providerId);
    }
    if (error?.code === 'ai_off' || await aiIsOff()) return aiOffResult();
    const bodyText = error.bodyText || error.message || '';
    const apiError = describeFailure(error, config.providerId);

    if (apiError.code === 'provider_timeout') setQuotaBackoff({ retryAfterMs: TRANSIENT_BACKOFF_MS, kind: 'slow' });
    if (apiError.code === 'network_error' || (apiError.status || 0) >= 500) {
      setQuotaBackoff({ retryAfterMs: TRANSIENT_BACKOFF_MS, kind: 'unreachable' });
    }
    if (apiError.code === 'not_found') {
      // Every check would fail the same way until another model is picked.
      setQuotaBackoff({ retryAfterMs: MAX_BACKOFF_MS, kind: 'model_gone' });
    }
    if (apiError.code === 'quota_exceeded') {
      setQuotaBackoff({ retryAfterMs: parseRetryAfterMs(bodyText, Date.now(), error.retryAfterHeader) });
      if (shouldLogQuotaError()) {
        const modelHint = config.providerId === 'gemini'
          ? ' Pick another model in Settings, or wait for the quota to reset.'
          : '';
        await logError({
          type: ERROR_TYPES.API,
          message: `${apiError.message}${modelHint}`,
          details: { ...apiError, model: config.model },
          source: 'chatCompletion',
        }, storageEpoch);
      }
    } else {
      await logError({
        type: ERROR_TYPES.API,
        message: apiError.message,
        details: apiError,
        source: 'chatCompletion',
      }, storageEpoch);
    }

    return { ok: false, error: apiError };
  }
}

export async function chatCompletion(prompt, options = {}) {
  const storageEpoch = options.storageEpoch ?? captureErrorEpoch();
  if (typeof prompt !== 'string' || prompt.length > MAX_PROMPT_LENGTH) {
    return { ok: false, error: { code: 'prompt_too_large', message: 'Provider prompt exceeds the safety limit.' } };
  }
  if (!await isErrorEpochCurrent(storageEpoch)) return { ok: false, error: { code: 'data_deletion', message: 'Data changed during this request.' } };
  const key = JSON.stringify([prompt, options, await storageEpoch]);
  const existing = inFlightRequests.get(key);
  // A caller that joins a running request must not count its tokens again.
  if (existing) return existing.then(result => ({ ...result, tokens: undefined }));
  if (inFlightRequests.size >= MAX_PROVIDER_CONCURRENCY) {
    return { ok: false, error: { code: 'provider_busy', message: 'Another provider check is already in progress.' } };
  }
  const request = chatCompletionInternal(prompt, {
    ...options,
    storageEpoch,
    maxTokens: Math.max(1, Math.min(Number.isFinite(options.maxTokens) ? options.maxTokens : 100, 500)),
  });
  inFlightRequests.set(key, request);
  try {
    return await request;
  } finally {
    inFlightRequests.delete(key);
  }
}

export async function trackingIsDisabled() {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return false;
  return new Promise((resolve) => {
    chrome.storage.local.get(['trackingEnabled'], (result) => resolve(result?.trackingEnabled === false));
  });
}

const TEST_FIELDS = ['providerId', 'model', 'baseUrl', 'customLabel', 'apiStyle', 'authType', 'key'];
const TEST_PROMPT = 'Reply with the JSON object {"ok": true}.';
let connectionTestRunning = false;

// Unsaved form values as a config, or null when they are malformed. A saved key is added only when the destination
// is the one it was saved for.
function configFromForm(form, saved) {
  if (!form || typeof form !== 'object' || Array.isArray(form) ||
      Object.entries(form).some(([key, value]) => !TEST_FIELDS.includes(key) || (value != null && typeof value !== 'string') ||
        value?.length > 8192)) return null;
  const provider = getProvider(form.providerId);
  const custom = provider?.id === 'custom';
  const config = {
    ...form,
    provider,
    model: form.model?.trim() || '',
    baseUrl: (custom || provider?.isLocal ? form.baseUrl?.trim() : '') || provider?.defaultBaseUrl || '',
    authType: custom ? (form.authType || provider.authType) : provider?.authType,
    apiStyle: custom ? (form.apiStyle || provider.apiStyle) : provider?.apiStyle,
    apiKey: form.key?.trim() || (providerDestination(form) === providerDestination(saved) ? saved.apiKey : null),
  };
  delete config.key;
  return config;
}

/** Where a provider lists its models, next to the address checks are sent to. Null when the address does not tell. */
export function modelListUrl(config) {
  const base = String(config.baseUrl || '').replace(/\/+$/, '');
  // xAI keeps a separate list of the models that can chat.
  if (config.providerId === 'grok') return base.replace(/\/chat\/completions$/, '/language-models');
  const style = styleOf(config);
  if (style === 'gemini') return base;
  const [from, to] = style === 'ollama' ? [/\/api\/chat$/, '/api/tags'] : [/\/chat\/completions$/, '/models'];
  return from.test(base) ? base.replace(from, to) : null;
}

function readModels(data, style) {
  const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : null;
  if (!rows) return null;
  return rows
    // Gemini is the one that reports which models can answer a prompt.
    .filter((row) => !Array.isArray(row?.supportedGenerationMethods) || row.supportedGenerationMethods.includes('generateContent'))
    .map((row) => ({ id: row?.id ?? row?.name, created: Number.isFinite(row?.created) ? row.created : 0 }))
    .filter(({ id }) => typeof id === 'string' && id.trim() && id.length <= 200)
    .map(({ id, created }) => ({ id: style === 'gemini' ? id.replace(/^models\//, '') : id, created }));
}

/**
 * The models the provider offers to this key, newest first where it reports dates. Sends the key and nothing else,
 * only to the provider in `form`. `unlisted` means the provider has no list, so a name has to be typed.
 */
export async function listProviderModels(form) {
  const failed = (message, extra = {}) => ({ ok: false, message, ...extra });
  if (isStorageDeletionActive()) return failed('Data deletion is in progress.');
  if (await trackingIsDisabled()) return failed('Turn tracking on to load the models.');
  const config = configFromForm(form, await getLlmConfig());
  if (!config?.provider) return failed('Invalid connection settings.');
  const invalid = validateProviderEndpoint(config.providerId, config.baseUrl);
  if (invalid) return failed(invalid);
  if (providerRequiresApiKey(config.providerId, config) && !config.apiKey) return failed('Enter an API key first.', { code: 'no_key' });
  const url = modelListUrl(config);
  const unlisted = { code: 'unlisted', unlisted: true };
  if (!url) return failed('This address has no model list.', unlisted);

  const style = styleOf(config);
  const headers = {};
  const query = new URLSearchParams();
  if (config.apiKey && style === 'gemini') headers['x-goog-api-key'] = config.apiKey;
  else if (config.apiKey && config.authType === 'bearer') headers.Authorization = `Bearer ${config.apiKey}`;
  else if (config.apiKey && config.authType === 'header') headers['x-api-key'] = config.apiKey;
  else if (config.apiKey && config.authType === 'query') query.set('key', config.apiKey);
  if (style === 'gemini') query.set('pageSize', '1000');

  const found = new Map();
  try {
    for (let page = 0; page < MAX_MODEL_PAGES && found.size < MAX_MODELS; page++) {
      // A redirect could carry the key to another address, so none is followed.
      const response = await fetchWithTimeout(query.size ? `${url}?${query}` : url, { method: 'GET', headers, redirect: 'error' });
      if (!response.ok) await throwApiFailure(response, config.providerId);
      const data = await response.json();
      const models = readModels(data, style);
      if (!models) return failed('The provider sent no model list.', unlisted);
      for (const { id, created } of models) if (!found.has(id) && found.size < MAX_MODELS) found.set(id, created);
      if (style !== 'gemini' || typeof data.nextPageToken !== 'string' || !data.nextPageToken) break;
      query.set('pageToken', data.nextPageToken);
    }
  } catch (error) {
    const apiError = describeFailure(error, config.providerId);
    const noList = config.providerId === 'custom' && [404, 405, 501].includes(error.status);
    return failed(redactSecrets(apiError.message), noList ? unlisted : { code: error.code || apiError.code });
  }
  const models = [...found].sort(([a, newer], [b, older]) => older - newer || a.localeCompare(b, 'en', { numeric: true })).map(([id]) => id);
  return { ok: true, models };
}

/**
 * Sends one fixed prompt, with no user data, to the saved provider or to `override` (unsaved form values).
 * Nothing is stored: an entered key is used for this request only, and a saved key is used only when the
 * destination is the one it was saved for.
 */
export async function testProviderConnection(override = null) {
  const failed = (message, extra = {}) => ({ ok: false, ms: 0, message, inUse: false, requested: false, ...extra });
  if (isStorageDeletionActive()) return failed('Data deletion is in progress.');
  if (await trackingIsDisabled()) return failed('Turn tracking on and I can use your AI again.');
  const saved = await getLlmConfig();
  if (saved.disabled) return failed(aiOffResult().error.message);
  let config = saved;
  if (override !== null && override !== undefined) {
    config = configFromForm(override, saved);
    if (!config) return failed('Invalid connection settings.');
  }
  const invalid = validateProviderConfig(config);
  if (invalid) return failed(invalid);
  if (!isLlmConfigured(config)) return failed('Enter and save an API key first.');
  if (connectionTestRunning) return failed('A connection test is already running.');
  connectionTestRunning = true;
  const about = {
    requested: true,
    engine: isLocalConfig(config) ? 'local' : 'cloud',
    model: config.model,
    inUse: providerDestination(config) === providerDestination(saved) && config.model === saved.model
      && config.baseUrl === saved.baseUrl && config.apiKey === saved.apiKey,
  };
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  try {
    const { text, tokens } = await requestCompletion(config, { prompt: TEST_PROMPT, jsonMode: true, maxTokens: 10, temperature: 0, timeoutMs: TEST_TIMEOUT_MS });
    if (!text) {
      return failed('The model returned no text. Pick another model.', { ...about, ms: elapsed(), code: 'empty_response', tokens });
    }
    return { ok: true, ms: elapsed(), message: 'Connected.', tokens, ...about };
  } catch (error) {
    const apiError = describeFailure(error, config.providerId);
    return failed(redactSecrets(apiError.message), { ...about, ms: elapsed(), code: error.code || apiError.code });
  } finally {
    connectionTestRunning = false;
  }
}
