import {
  DEFAULT_PROVIDER_ID,
  PROVIDER_LIST,
  getProvider,
  providerRequiresApiKey,
  validateApiKey,
  validateProviderConfig,
  validateProviderEndpoint,
} from './providers.js';
import { logError, ERROR_TYPES } from './error-log.js';
import {
  INTENT_CATEGORIES,
  SITE_CATEGORIES,
  STRICTNESS_PRESETS,
  buildDefaultPolicy,
  migrateLegacyDistractionSites,
} from './heuristic-policy.js';
import { sanitizeSessionHistory } from './privacy-utils.js';
import { announce, bindDisclosure, isStill, restartAnimation, setDisclosure } from './ui.js';
import { installShell } from './shell.js';
import { captureStorageEpoch, guardStorageContinuation, initializeStorageClient, mutateStorage } from './storage-client.js';

const RULES = 'rules';
const ENGINE_LABELS = { rules: 'Built-in rules', local: 'Local AI', cloud: 'Cloud AI' };
const ENGINE_ICONS = { rules: 'ph-shield-check', local: 'ph-cpu', cloud: 'ph-cloud' };
const FIRST_PROVIDER = { local: 'ollama', cloud: DEFAULT_PROVIDER_ID };
const SAVED_KEY_MASK = '•••••••••••••••• (saved in session)';
const THEMES = { light: 'Light', dark: 'Dark', auto: 'Auto' };
const STRICTNESS_LABELS = { relaxed: 'Gentle', balanced: 'Balanced', strict: 'Strict' };

// The design's four rows. Two of them switch a pair of site categories together.
const POLICY_ROWS = [
  { label: 'Social Media', ids: ['social_media'] },
  { label: 'Short Video & YouTube', ids: ['short_video'] },
  { label: 'News & Forums', ids: ['news', 'forums'] },
  { label: 'Gaming & Streaming', ids: ['gaming', 'streaming'] },
];
const CATEGORY_GROUPS = [
  { label: 'Potentially distracting', ids: ['social_media', 'short_video', 'news', 'forums', 'gaming', 'streaming', 'memes', 'gambling', 'sports'] },
  { label: 'Work tools', ids: ['email', 'messaging', 'job_boards', 'professional_network', 'documentation', 'code_forge', 'ai_tools', 'productivity'] },
  { label: 'Neutral / personal', ids: ['shopping', 'finance', 'health', 'travel'] },
];
// How the chosen row of a segmented control looks: filled, or (grouped rows) tinted and underlined.
const POLICY_STYLES = {
  filled: { on: ['bg-light-primary', 'text-light-on-primary'], off: ['bg-light-surface', 'text-light-on-surface'] },
  grouped: {
    on: ['bg-light-surface-container', 'text-light-on-surface', 'font-title', 'border-b-2', 'border-b-light-outline'],
    off: ['bg-light-surface', 'text-light-on-surface-variant', 'font-label'],
  },
};
const WORK_MODE_ROW = ['deep_work', 'research'];
const DOMAINS_FAILED = 'Could not save domain lists. Check storage and try again.';

const $ = (id) => document.getElementById(id);

// Resolves with the worker's reply, or null when it could not be reached.
function ask(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      resolve(chrome.runtime.lastError ? null : response ?? null);
    });
  });
}

function configUpdated() {
  chrome.runtime.sendMessage({ type: 'CONFIG_UPDATED' }, () => { void chrome.runtime.lastError; });
}

function say(el, message) {
  el.textContent = message;
  el.hidden = false;
  announce(message);
}

function selectSegment(button, on, muted = true) {
  button.classList.toggle('bg-light-primary', on);
  button.classList.toggle('text-light-on-primary', on);
  button.classList.toggle('bg-light-surface', !on);
  button.classList.toggle(muted ? 'text-light-on-surface-variant' : 'text-light-on-surface', !on);
  button.setAttribute('aria-pressed', String(on));
}

function setSegments(group, value, muted) {
  group.querySelectorAll('.seg-btn').forEach((button) => {
    const own = button.getAttribute('data-value');
    if (own !== null) selectSegment(button, own === value, muted);
  });
}

function setPressed(button, on) {
  button.classList.toggle('bg-light-primary', on);
  button.classList.toggle('text-light-on-primary', on);
  button.classList.toggle('bg-light-surface', !on);
  button.classList.toggle('text-light-on-surface', !on);
}

function element(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function hostOf(url) {
  try { return new URL(url).host; } catch { return ''; }
}

function originOf(url) {
  try { return new URL(url).origin; } catch { return url; }
}

function providerName(provider) {
  return provider.label.replace(/ \(local\)$/, '');
}

// A custom endpoint is set up like a cloud provider, whichever address it points to.
function engineOf(choice) {
  const provider = getProvider(choice);
  if (!provider) return RULES;
  return provider.isLocal ? 'local' : 'cloud';
}

function storedChoice(stored) {
  const provider = getProvider(stored?.providerId);
  if (stored?.aiDisabled || !provider || (!provider.isLocal && !stored.model)) return RULES;
  return provider.id;
}

document.addEventListener('DOMContentLoaded', async () => {
  installShell('settings');
  let clientReady = false;
  try { await initializeStorageClient(); clientReady = true; }
  catch (error) {
    // Clearing data must stay available even while a pending deletion blocks
    // everything else. No stored settings are loaded in this state.
    $('page-alert').textContent = error.message;
    $('page-alert').hidden = false;
  }

  const providerSelect = $('provider-select');
  const modelInput = $('model-input'); // Holds the chosen model; shown only when a name has to be typed.
  const modelSelect = $('model-select');
  const baseUrlInput = $('base-url-input');
  const customLabelInput = $('custom-label');
  const apiStyleSelect = $('api-style-select');
  const authTypeSelect = $('auth-type-select');
  const apiKeyInput = $('api-key');
  const providerStatus = $('provider-status');
  const saveProviderBtn = $('save-provider-btn');
  const testEngineBtn = $('test-engine-btn');
  const advancedToggle = $('provider-advanced-toggle');
  const runtimeTrigger = $('runtime-trigger');
  const runtimeMenu = $('runtime-menu');
  const engineChoice = $('engine-choice');
  const trackingToggle = $('tracking-toggle');
  const dataStatus = $('data-status');
  const clearBtn = $('clear-data-btn');
  const clearNote = $('clear-data-note');

  let deletionInProgress = !clientReady;
  let privacyRevision = 0;
  let hasSavedApiKey = false;
  let savedConfig = null;
  let engine = null;
  let engineRequest = 0;
  let modelRequest = 0;
  let models = null; // what the provider offers this key, once loaded
  let retryTimer = null;
  let policy = buildDefaultPolicy('deep_work', 'balanced');
  let trackingEnabled = true;
  let safeMode = false;
  let theme = 'light';

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'DATA_DELETION_STARTED') {
      deletionInProgress = true;
      privacyRevision++;
    }
    if (message?.type === 'DATA_DELETED') {
      deletionInProgress = false;
      privacyRevision++;
      showCleared();
    }
  });

  // A finished entrance would keep each card in its own layer, below the next card's; the runtime menu must open over it.
  document.querySelectorAll('.spring-enter').forEach((card) => {
    card.addEventListener('animationend', (event) => {
      if (event.target === card) card.classList.remove('spring-enter');
    });
  });
  $('ai-submenu').addEventListener('animationend', (event) => {
    if (event.target === $('ai-submenu')) $('ai-submenu').classList.remove('disclosure-enter');
  });

  // ── Lock strength ───────────────────────────────────────────────────

  const moreModes = $('work-mode-more');
  for (const { id, label } of INTENT_CATEGORIES.filter((category) => !WORK_MODE_ROW.includes(category.id))) {
    const button = element('button', 'mode-opt seg-btn min-h-[32px] px-xs py-xs rounded-sm border border-light-outline-variant bg-light-surface text-light-on-surface font-label text-label-sm text-left', label);
    button.type = 'button';
    button.setAttribute('data-value', id);
    $('work-mode-drawer').appendChild(button);
  }

  function renderLockStrength() {
    const current = policy.intentCategoryId;
    setSegments($('work-mode'), current, false);
    $('work-mode').querySelectorAll('.mode-opt').forEach((button) => {
      const on = button.getAttribute('data-value') === current;
      button.classList.toggle('border-light-outline', on);
      button.classList.toggle('border-light-outline-variant', !on);
    });
    setSegments($('strictness'), policy.strictness, false);
    const other = !WORK_MODE_ROW.includes(current) && INTENT_CATEGORIES.find((category) => category.id === current);
    for (const name of ['bg-light-primary', 'text-light-on-primary']) moreModes.classList.toggle(name, Boolean(other));
    for (const name of ['bg-light-surface', 'text-light-on-surface']) moreModes.classList.toggle(name, !other);
    $('work-mode-note').hidden = !other;
    $('work-mode-note').textContent = other ? `Your work mode is ${other.label}. Picking Deep Work or Research above replaces it.` : '';
  }

  // Resolves true once stored, false when refused.
  async function savePolicy(next, { lock, status, message }) {
    if (deletionInProgress) return;
    const epoch = captureStorageEpoch();
    const previous = policy;
    policy = next;
    renderPolicy();
    const { categoryPolicies, customBlockDomains, customAllowDomains } = next;
    const write = lock
      ? mutateStorage('lockStrength', { intentCategoryId: next.intentCategoryId || null, strictness: next.strictness }, epoch)
      : mutateStorage('saveSites', { categoryPolicies, customBlockDomains, customAllowDomains }, epoch);
    let done = false;
    const saved = guardStorageContinuation(() => {
      say(status, message);
      configUpdated();
      done = true;
    });
    await write.then(saved, (error) => {
      if (policy === next) {
        policy = previous;
        renderPolicy();
      }
      say(status, `Not saved. ${error.message}`);
    });
    return done;
  }

  $('work-mode').querySelectorAll('.seg-btn').forEach((button) => {
    if (button === moreModes) return;
    button.addEventListener('click', () => {
      const value = button.getAttribute('data-value');
      if (value === policy.intentCategoryId) return;
      const { label } = INTENT_CATEGORIES.find((category) => category.id === value);
      savePolicy({ ...policy, intentCategoryId: value }, {
        lock: true, status: $('lock-status'), message: `Saved · ${label}. Applies to your next session.`,
      });
    });
  });

  $('strictness').querySelectorAll('.seg-btn').forEach((button) => {
    button.addEventListener('click', () => {
      const value = button.getAttribute('data-value');
      if (value === policy.strictness) return;
      // Move the site rules to the new preset, except those the user changed by hand.
      const before = STRICTNESS_PRESETS[policy.strictness] || STRICTNESS_PRESETS.balanced;
      const categoryPolicies = { ...STRICTNESS_PRESETS[value] };
      let kept = 0;
      for (const [id, rule] of Object.entries(policy.categoryPolicies)) {
        if (rule === before[id]) continue;
        categoryPolicies[id] = rule;
        kept++;
      }
      const note = kept ? ` ${kept} site ${kept === 1 ? 'rule' : 'rules'} you changed stay as they are.` : '';
      savePolicy({ ...policy, strictness: value, categoryPolicies }, {
        lock: true, status: $('lock-status'), message: `Saved · ${STRICTNESS_LABELS[value]}. Applies to your next session.${note}`,
      });
    });
  });

  // ── Site policies ───────────────────────────────────────────────────

  function policyRow(label, ids, { grouped = false, number } = {}) {
    const row = element('div', 'py-sm flex flex-wrap items-center justify-between gap-sm');
    const name = element('div', 'flex items-center gap-xs');
    name.appendChild(element('span', 'font-body text-body-md text-light-on-surface', number ? `${number}. ${label}` : label));
    if (ids.length > 1) {
      const mixed = element('span', 'policy-mixed px-xs py-xs bg-light-surface-container border border-light-outline-variant rounded-sm font-label text-label-sm text-light-on-surface-variant', 'mixed');
      mixed.hidden = true;
      name.appendChild(mixed);
    }
    row.appendChild(name);
    const group = element('div', 'policy-seg inline-flex border border-light-outline rounded-sm overflow-hidden');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', `${label} policy`);
    group.setAttribute('data-categories', ids.join(' '));
    group.setAttribute('data-style', grouped ? 'grouped' : 'filled');
    for (const value of ['block', 'warn', 'allow']) {
      const edge = value === 'warn' ? ' border-x border-light-outline-variant' : '';
      const button = element('button', `seg-btn px-sm py-xs text-label-sm ${grouped ? '' : 'font-label'}${edge}`, value);
      button.type = 'button';
      button.setAttribute('data-value', value);
      button.addEventListener('click', () => {
        const changed = Object.fromEntries(ids.map((id) => [id, value]));
        savePolicy({ ...policy, categoryPolicies: { ...policy.categoryPolicies, ...changed } }, {
          status: $('sites-status'), message: `Saved · ${label}: ${value}`,
        });
      });
      group.appendChild(button);
    }
    row.appendChild(group);
    return row;
  }

  POLICY_ROWS.forEach(({ label, ids }) => $('category-grid').appendChild(policyRow(label, ids, { grouped: true })));
  let number = 0;
  CATEGORY_GROUPS.forEach((group) => {
    $('all-categories').appendChild(element('h3', 'py-xs bg-light-surface-container-low px-xs font-label text-label-sm text-light-on-surface-variant uppercase', group.label));
    group.ids.forEach((id) => {
      const { label } = SITE_CATEGORIES.find((category) => category.id === id);
      $('all-categories').appendChild(policyRow(label, [id], { number: ++number }));
    });
  });

  function renderPolicy() {
    renderLockStrength();
    const rules = policy.categoryPolicies;
    for (const container of [$('category-grid'), $('all-categories')]) {
      container.querySelectorAll('.policy-seg').forEach((group) => {
        const values = new Set(group.getAttribute('data-categories').split(' ').map((id) => rules[id]));
        const chosen = values.size === 1 ? [...values][0] : null;
        const style = POLICY_STYLES[group.getAttribute('data-style')];
        group.querySelectorAll('.seg-btn').forEach((button) => {
          const on = button.getAttribute('data-value') === chosen;
          button.classList.remove(...style.on, ...style.off);
          button.classList.add(...(on ? style.on : style.off));
          button.setAttribute('aria-pressed', String(on));
        });
        group.classList.toggle('border-light-outline', chosen !== null);
        group.classList.toggle('border-light-outline-variant', chosen === null);
        const mixed = group.parentNode.querySelector('.policy-mixed');
        if (mixed) mixed.hidden = values.size === 1;
      });
    }
    const all = SITE_CATEGORIES.map(({ id }) => rules[id]);
    const count = (value) => all.filter((rule) => rule === value).length;
    $('policies-summary').textContent = `${all.length} categories · ${count('block')} blocked, ${count('warn')} warn, ${count('allow')} allow`;
  }

  function loadPolicy(stored) {
    const defaults = Object.fromEntries(SITE_CATEGORIES.map(({ id, defaultPolicy }) => [id, defaultPolicy || 'warn']));
    policy = {
      ...stored,
      categoryPolicies: { ...defaults, ...stored.categoryPolicies },
      customBlockDomains: stored.customBlockDomains || [],
      customAllowDomains: stored.customAllowDomains || [],
    };
    $('custom-block-domains').value = policy.customBlockDomains.join('\n');
    $('custom-allow-domains').value = policy.customAllowDomains.join('\n');
    renderPolicy();
  }

  const HOSTNAME_RE = /^[a-z0-9][a-z0-9\-.]*\.[a-z]{2,}$/;
  // Accept pasted URLs and www. forms, but never drop a line silently: an
  // unparseable line blocks the save so the user knows it was not applied.
  function parseCustomDomains(text) {
    const domains = [];
    const invalid = [];
    for (const line of text.split('\n')) {
      const raw = line.trim().toLowerCase();
      if (!raw) continue;
      const host = raw
        .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
        .replace(/[/?#].*$/, '')
        .replace(/^www\./, '')
        .replace(/\.$/, '');
      if (HOSTNAME_RE.test(host)) {
        if (!domains.includes(host)) domains.push(host);
      } else {
        invalid.push(line.trim());
      }
    }
    return { domains, invalid };
  }

  function domainsFeedback(message) {
    $('domains-feedback').hidden = !message;
    $('domains-feedback-text').textContent = message;
    if (message) announce(message);
  }

  // The list, or a sentence saying what stops it being saved.
  function readDomainList(id, name) {
    const field = $(id);
    const parsed = parseCustomDomains(field.value || '');
    markField(field, false);
    let problem = '';
    if (parsed.invalid.length) {
      const line = field.value.split('\n').findIndex((text) => text.trim() === parsed.invalid[0]) + 1;
      const more = parsed.invalid.length > 1 ? ` ${parsed.invalid.length - 1} more below it.` : '';
      problem = `${name}, line ${line} is not a valid domain. Enter a host like example.com.${more}`;
    } else if (parsed.domains.length > 200) problem = `${name}: use at most 200 domains per list.`;
    if (problem) markField(field, true);
    return { domains: parsed.domains, problem };
  }

  function markField(field, bad) {
    field.classList.toggle('border-signal', bad);
    field.classList.toggle('border-light-outline', !bad);
    field.classList.toggle('focus:border-signal', bad);
    field.classList.toggle('focus:border-light-outline', !bad);
    if (bad) field.setAttribute('aria-invalid', 'true');
    else field.removeAttribute('aria-invalid');
    field.setAttribute('aria-describedby', bad ? 'domains-hint domains-feedback-text' : 'domains-hint');
  }

  let savedLabelTimer = null;
  function domainsButton(label, busy = false) {
    clearTimeout(savedLabelTimer);
    $('save-sites-label').textContent = label;
    $('save-sites-btn').disabled = busy;
  }

  $('save-sites-btn').addEventListener('click', async () => {
    if (deletionInProgress) return;
    const block = readDomainList('custom-block-domains', 'Always block');
    const allow = readDomainList('custom-allow-domains', 'Always allow');
    const problem = block.problem || allow.problem;
    domainsFeedback(problem);
    if (problem) {
      domainsButton('Save domains');
      $(block.problem ? 'custom-block-domains' : 'custom-allow-domains').focus();
      return;
    }
    domainsButton('Saving...', true);
    $('sites-status').hidden = true;
    const saved = await savePolicy({ ...policy, customBlockDomains: block.domains, customAllowDomains: allow.domains }, {
      status: $('sites-status'), message: 'Site policies saved.',
    });
    domainsButton(saved ? 'Saved' : 'Save domains');
    if (saved) savedLabelTimer = setTimeout(() => domainsButton('Save domains'), 2000);
    else domainsFeedback(DOMAINS_FAILED);
  });

  for (const id of ['custom-block-domains', 'custom-allow-domains']) {
    $(id).addEventListener('input', () => { markField($(id), false); domainsFeedback(''); domainsButton('Save domains'); });
  }

  // ── Field errors ────────────────────────────────────────────────────

  function setFieldError(field, message, hintId) {
    if (!field._errorEl) {
      field._errorEl = element('p', 'font-label text-label-sm text-light-on-surface break-words');
      field._errorEl.id = `${field.id}-error`;
      field._errorEl.setAttribute('role', 'alert');
      const anchor = field === apiKeyInput ? $('api-key-group') : field.parentNode;
      anchor.appendChild(field._errorEl);
    }
    field._errorEl.textContent = message;
    field.classList.remove('border-light-outline');
    field.classList.add('border-signal');
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', [hintId, field._errorEl.id].filter(Boolean).join(' '));
    field.focus();
  }

  function clearFieldError(field, hintId) {
    if (field._errorEl) field._errorEl.textContent = '';
    field.classList.remove('border-signal');
    field.classList.add('border-light-outline');
    field.removeAttribute('aria-invalid');
    if (hintId) field.setAttribute('aria-describedby', hintId);
    else field.removeAttribute('aria-describedby');
  }

  // ── AI engine: the form ─────────────────────────────────────────────

  function isCloudProvider(providerId) {
    const provider = getProvider(providerId);
    return Boolean(provider) && !provider.isLocal && providerId !== 'custom';
  }

  function getFormConfig() {
    const provider = getProvider(providerSelect.value) || getProvider(DEFAULT_PROVIDER_ID);
    const isCustom = provider.id === 'custom';
    let baseUrl = baseUrlInput.value.trim() || provider.defaultBaseUrl;
    // "http://localhost:11434" means that server: add the path its API lives at.
    if (provider.isLocal && /^https?:\/\/[^/?#]+\/?$/.test(baseUrl)) {
      baseUrl = baseUrl.replace(/\/$/, '') + new URL(provider.defaultBaseUrl).pathname;
    }
    return {
      providerId: provider.id,
      model: modelInput.value.trim(),
      baseUrl,
      customLabel: customLabelInput.value.trim(),
      authType: isCustom ? authTypeSelect.value : provider.authType,
      apiStyle: isCustom ? apiStyleSelect.value : provider.apiStyle,
    };
  }

  function hasUnsavedChanges() {
    if (apiKeyInput.value.trim()) return true;
    if (savedConfig?.aiDisabled) return providerSelect.value !== RULES;
    const config = getFormConfig();
    return ['providerId', 'model', 'baseUrl', 'customLabel', 'authType', 'apiStyle']
      .some((key) => (config[key] || '') !== (savedConfig?.[key] || ''));
  }

  function formProviderName() {
    const provider = getProvider(providerSelect.value);
    if (provider?.id === 'custom') return customLabelInput.value.trim() || provider.label;
    return provider ? providerName(provider) : '';
  }

  // The saved key belongs to the provider it was entered for; the worker drops it when another one is saved.
  function keyIsSaved() {
    return hasSavedApiKey && providerSelect.value === savedConfig?.providerId;
  }

  function updateProviderUI() {
    const choice = providerSelect.value;
    const provider = getProvider(choice);
    const isLocal = Boolean(provider?.isLocal);
    setSegments(engineChoice, engineOf(choice));
    $('rules-only-panel').hidden = Boolean(provider);
    $('ai-config-body').hidden = !provider;
    testEngineBtn.disabled = !provider;
    runtimeMenu.querySelectorAll('.runtime-opt').forEach((option) => {
      const on = option.getAttribute('data-value') === choice;
      option.setAttribute('aria-selected', String(on));
      setPressed(option, on);
    });

    const needsKey = Boolean(provider) && providerRequiresApiKey(choice, getFormConfig());
    const keySaved = needsKey && keyIsSaved();
    $('api-key-group').hidden = !needsKey;
    $('api-key-hint').hidden = !needsKey;
    $('key-saved-pill').hidden = !keySaved;
    $('remove-key-btn').disabled = !keySaved;
    if (!provider) return;

    $('runtime-value').textContent = provider.id === 'custom' ? provider.label : providerName(provider);
    $('custom-provider-fields').hidden = choice !== 'custom';
    $('privacy-note').hidden = isLocal;
    baseUrlInput.placeholder = provider.defaultBaseUrl || 'https://api.example.com/v1/chat/completions';
    baseUrlInput.readOnly = isCloudProvider(choice);
    $('base-url-hint').textContent = isLocal
      ? 'Make sure your local server is running before starting a session.'
      : choice === 'custom' ? 'Full URL to your provider endpoint.' : `${provider.label} always uses this address.`;
    apiKeyInput.placeholder = keySaved ? SAVED_KEY_MASK : provider.keyPlaceholder;
  }

  // ── AI engine: the models this key can use ──────────────────────────

  function renderModels(note) {
    const chosen = modelInput.value.trim();
    const names = models || (chosen ? [chosen] : []);
    modelSelect.textContent = '';
    for (const name of ['', ...names]) {
      const option = element('option', '', name || (names.length ? 'Pick a model' : 'No models loaded'));
      option.value = name;
      modelSelect.appendChild(option);
    }
    modelSelect.value = chosen;
    modelSelect.disabled = !names.length;
    $('model-note').textContent = note;
  }

  function typeModel(on) {
    modelInput.hidden = !on;
    modelSelect.hidden = on;
    $('model-label').setAttribute('for', on ? 'model-input' : 'model-select');
  }

  function resetModels() {
    modelRequest++;
    models = null;
    typeModel(false);
    const local = getProvider(providerSelect.value)?.isLocal;
    renderModels(local ? 'Models come from your local server.' : 'Models load from the provider once a key is entered.');
  }

  // Asks the provider itself, so new models appear and retired ones go without an update to IntentLock.
  // Resolves to what came back, or null when nothing was asked or the form has moved on.
  async function loadModels() {
    const config = getFormConfig();
    const key = apiKeyInput.value.trim();
    if (deletionInProgress || !getProvider(providerSelect.value) || validateProviderEndpoint(config.providerId, config.baseUrl)) return null;
    if (providerRequiresApiKey(config.providerId, config) && (key ? validateApiKey(config.providerId, key, config) : !keyIsSaved())) return null;
    const request = ++modelRequest;
    const name = formProviderName();
    $('model-note').textContent = `Loading models from ${name}…`;
    const result = await ask({ type: 'LIST_MODELS', config: { ...config, ...(key ? { key } : {}) } });
    if (request !== modelRequest || deletionInProgress) return null;
    if (!result?.ok || !Array.isArray(result.models)) {
      typeModel(Boolean(result?.unlisted));
      if (result?.unlisted) $('model-note').textContent = `${name} does not list its models here. Type the model name.`;
      else renderModels(`Models could not be loaded. ${result?.message || 'Reload the extension and try again.'}`);
      return result || { ok: false, message: 'Could not reach the extension. Reload it and try again.' };
    }
    models = result.models;
    typeModel(false);
    const chosen = modelInput.value.trim();
    const gone = chosen && !models.includes(chosen);
    if (gone) modelInput.value = '';
    renderModels(!models.length ? `${name} offers no models to this key.`
      : gone ? `${chosen} is no longer offered. Pick another model, then Save. Built-in rules check pages until then.`
        : `${models.length} ${models.length === 1 ? 'model' : 'models'} available from ${name}.`);
    showRestingStatus({ quiet: true });
    return result;
  }

  modelSelect.addEventListener('change', () => {
    modelInput.value = modelSelect.value;
    showRestingStatus();
  });
  modelInput.addEventListener('change', () => showRestingStatus());

  // ── AI engine: the status line ──────────────────────────────────────

  const STATUS_TONES = {
    idle: ['border-light-outline-variant', 'bg-light-on-surface-variant'],
    good: ['border-light-outline', 'bg-light-primary'],
    busy: ['border-light-outline', 'bg-light-primary', 'signal-pulse'],
    bad: ['border-signal', 'bg-signal'],
  };

  function showStatus(tone, text, meta, { quiet = false } = {}) {
    const [border, ...dot] = STATUS_TONES[tone];
    const box = $('ai-status-box');
    for (const [name] of Object.values(STATUS_TONES)) box.classList.toggle(name, name === border);
    $('ai-status-dot').className = ['w-2 h-2 rounded-full shrink-0', ...dot].join(' ');
    $('ai-status-meta').textContent = meta;
    providerStatus.textContent = text;
    if (!quiet) announce(text);
  }

  // What the form amounts to before anything is saved or tested.
  function showRestingStatus(options) {
    const choice = providerSelect.value;
    const saved = !hasUnsavedChanges();
    if (choice === RULES) {
      if (saved || !savedConfig) showStatus('good', 'Built-in rules in use · AI disabled.', 'ACTIVE', options);
      else showStatus('idle', 'Not saved yet · Save to turn AI off.', 'IDLE', options);
    } else if (!$('api-key-group').hidden && !keyIsSaved()) {
      showStatus('idle', 'Nothing set up · Enter an API key or switch to Local AI.', 'IDLE', options);
    } else if (!modelInput.value.trim()) {
      showStatus('idle', 'Not saved yet · Pick a model, then Save.', 'IDLE', options);
    } else if (!saved) {
      showStatus('idle', `Not saved yet · Save to use ${formProviderName()}.`, 'IDLE', options);
    } else if (keyIsSaved() && !$('api-key-group').hidden) {
      showStatus('good', 'Key saved in session memory · Ready to test connection.', 'SAVED', options);
    } else {
      showStatus('good', `${formProviderName()} saved · Ready to test connection.`, 'SAVED', options);
    }
  }

  function showTestFailure(config, { ms, code, message }) {
    if (code === 'not_found') {
      showStatus('bad', `${config.model || 'This model'} is not offered by ${formProviderName()} anymore. Pick another model, then Save.`, '404 ERR');
      return;
    }
    if (code === 'invalid_api_key' || code === 'forbidden') {
      const status = code === 'forbidden' ? 403 : 401;
      showStatus('bad', `API key missing or rejected (HTTP ${status}). Check your key and try again.`, `${status} ERR`);
    } else if (code === 'provider_timeout') {
      showStatus('bad', `${config.model || formProviderName()} · ${message} Try again, or pick a faster model.`, 'TIMEOUT');
    } else if (code === 'network_error') {
      showStatus('bad', `Could not connect to ${originOf(config.baseUrl)}${Number.isFinite(ms) ? ` after ${Math.round(ms)} ms` : ''} · ${message}`, 'NET ERR');
    } else showStatus('bad', `Connection failed · ${message}`, Number.isFinite(ms) ? `${Math.round(ms)} MS` : 'ERR');
  }

  function applyStoredConfig(stored) {
    savedConfig = stored || null;
    const choice = storedChoice(stored);
    const provider = getProvider(choice);
    providerSelect.value = choice;
    modelInput.value = (provider && stored.model) || '';
    baseUrlInput.value = provider ? stored.baseUrl || provider.defaultBaseUrl : '';
    customLabelInput.value = stored?.customLabel || '';
    authTypeSelect.value = (provider && stored.authType) || 'bearer';
    apiStyleSelect.value = (provider && stored.apiStyle) || 'openai';
    apiKeyInput.value = '';
    setDisclosure(advancedToggle, choice === 'custom');
    resetModels();
    updateProviderUI();
    showRestingStatus({ quiet: true });
  }

  function chooseRuntime(choice) {
    if (deletionInProgress || choice === providerSelect.value) return;
    const provider = getProvider(choice);
    const saved = provider && savedConfig?.providerId === choice ? savedConfig : null;
    providerSelect.value = choice;
    modelInput.value = saved?.model || '';
    baseUrlInput.value = saved?.baseUrl || provider?.defaultBaseUrl || '';
    apiKeyInput.value = '';
    clearFieldError(apiKeyInput, 'api-key-hint');
    setDisclosure(advancedToggle, choice === 'custom');
    resetModels();
    updateProviderUI();
    showRestingStatus();
    loadModels();
  }

  engineChoice.querySelectorAll('.seg-btn').forEach((button) => {
    button.addEventListener('click', () => {
      const wanted = button.getAttribute('data-value');
      if (wanted === engineOf(providerSelect.value)) return;
      chooseRuntime(savedConfig && engineOf(savedConfig.providerId) === wanted ? savedConfig.providerId : FIRST_PROVIDER[wanted] || RULES);
    });
  });

  // ── AI engine: the runtime menu ─────────────────────────────────────

  let activeOption = 0;
  const runtimeChoices = PROVIDER_LIST.map(({ id }) => id);
  PROVIDER_LIST.forEach((provider) => {
    const choice = provider.id;
    const option = element('li', 'runtime-opt cursor-pointer px-md py-sm bg-light-surface text-light-on-surface font-body text-body-md flex items-center justify-between gap-sm');
    option.id = `runtime-${choice}`;
    option.setAttribute('role', 'option');
    option.setAttribute('data-value', choice);
    option.append(
      element('span', '', choice === 'custom' ? provider.label : providerName(provider)),
      element('span', 'font-label text-label-sm uppercase opacity-80', choice === 'custom' ? 'Custom' : provider.isLocal ? 'Local' : 'Cloud'),
    );
    option.addEventListener('click', () => {
      closeRuntimeMenu();
      chooseRuntime(choice);
    });
    option.addEventListener('mousemove', () => highlightOption(runtimeChoices.indexOf(choice)));
    runtimeMenu.appendChild(option);
  });

  function highlightOption(index) {
    activeOption = (index + runtimeChoices.length) % runtimeChoices.length;
    runtimeMenu.querySelectorAll('.runtime-opt').forEach((option, i) => {
      option.classList.toggle('bg-light-surface-container-low', i === activeOption && option.getAttribute('aria-selected') !== 'true');
      option.classList.toggle('underline', i === activeOption);
    });
    runtimeMenu.setAttribute('aria-activedescendant', `runtime-${runtimeChoices[activeOption]}`);
  }

  function openRuntimeMenu() {
    runtimeMenu.hidden = false;
    runtimeTrigger.setAttribute('aria-expanded', 'true');
    highlightOption(runtimeChoices.indexOf(providerSelect.value));
    runtimeMenu.focus();
  }

  function closeRuntimeMenu({ refocus = true } = {}) {
    if (runtimeMenu.hidden) return;
    runtimeMenu.hidden = true;
    runtimeTrigger.setAttribute('aria-expanded', 'false');
    if (refocus) runtimeTrigger.focus();
  }

  runtimeTrigger.addEventListener('click', () => {
    if (runtimeMenu.hidden) openRuntimeMenu();
    else closeRuntimeMenu();
  });
  runtimeTrigger.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    openRuntimeMenu();
  });
  runtimeMenu.addEventListener('keydown', (event) => {
    const moves = {
      ArrowDown: () => highlightOption(activeOption + 1),
      ArrowUp: () => highlightOption(activeOption - 1),
      Home: () => highlightOption(0),
      End: () => highlightOption(runtimeChoices.length - 1),
      Escape: () => closeRuntimeMenu(),
      Enter: () => { closeRuntimeMenu(); chooseRuntime(runtimeChoices[activeOption]); },
      ' ': () => { closeRuntimeMenu(); chooseRuntime(runtimeChoices[activeOption]); },
    };
    if (event.key === 'Tab') closeRuntimeMenu();
    if (!moves[event.key]) return;
    event.preventDefault();
    event.stopPropagation(); // Escape would also close the whole panel.
    moves[event.key]();
  });
  runtimeMenu.addEventListener('focusout', (event) => {
    if (event.relatedTarget !== runtimeTrigger) closeRuntimeMenu({ refocus: false });
  });

  // ── AI engine: status, saving and testing ───────────────────────────

  function retryIn(until) {
    const seconds = Math.ceil((until - Date.now()) / 1000);
    if (seconds < 90) return `${Math.max(1, seconds)}s`;
    const mins = Math.ceil(seconds / 60);
    return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`;
  }

  function describeEngine() {
    const provider = getProvider(engine.providerId);
    const name = provider && provider.id !== 'custom' ? providerName(provider) : engine.providerLabel;
    if (engine.engine === RULES || engine.state === 'unconfigured') {
      // A provider is stored and AI is not switched off, so only the key can be missing.
      const waiting = provider && storedChoice(savedConfig) !== RULES;
      if (!waiting) return { kind: RULES, summary: 'No AI · Deterministic domain & keyword matching' };
      return { kind: engineOf(provider.id), name, model: engine.model, problem: savedConfig.model ? 'no_key' : 'no_model' };
    }
    const kind = engine.engine;
    const parts = [name];
    if (engine.model) parts.push(engine.model);
    if (engine.state === 'ready') {
      if (kind === 'cloud') parts.push(hasSavedApiKey ? 'Key saved' : 'No auth');
      return { kind, summary: parts.join(' · ') };
    }
    return { kind, name, model: engine.model, problem: engine.state };
  }

  // What the header and the open panel say while the chosen engine is not the one deciding.
  function describeFallback({ kind, name, model, problem }) {
    const label = ENGINE_LABELS[kind];
    const chosen = `${label} (${name})`;
    const open = $('ai-disclosure-btn').getAttribute('aria-expanded') === 'true';
    let summary = [name, model].filter(Boolean).join(' · ');
    if (problem === 'rate_limited') {
      const until = engine.backoffUntil;
      summary += until > Date.now() ? ` · Rate limited — retry in ${retryIn(until)}` : ' · Rate limited';
    } else if (!open) {
      summary = `Chosen: ${chosen} · Falling back to Built-in rules (${{ no_key: 'no key saved', no_model: 'no model picked', model_gone: 'model no longer offered', slow: 'model too slow to answer' }[problem] || 'unreachable'})`;
    }
    const why = {
      no_key: 'No API key is saved in session memory.',
      no_model: 'No model is picked.',
      model_gone: `${name} no longer offers ${model}. Pick another model below.`,
      rate_limited: `The AI limit for ${name} was reached.`,
      slow: `${model} took too long to answer. A faster model suits page checks better.`,
      unreachable: `${name} could not be reached.`,
    }[problem];
    return { summary, chosen, reason: `${why} Built-in domain and keyword rules are handling checks until ${label} is ready.`, open };
  }

  // The header says what decides page checks now; the form below may hold a choice that is not saved yet.
  function renderEngine() {
    clearTimeout(retryTimer);
    const view = engine ? describeEngine() : { summary: 'Engine status unavailable' };
    const fallback = view.problem ? describeFallback(view) : null;
    $('ai-title').textContent = ENGINE_LABELS[view.kind] || 'AI engine';
    $('ai-summary-label').textContent = fallback ? fallback.summary : view.summary;
    $('ai-header-icon').className = `ph ${ENGINE_ICONS[view.kind] || 'ph-cpu'} text-[18px] text-light-on-surface shrink-0`;
    $('ai-header-dot').className = `w-2 h-2 rounded-full shrink-0 ${fallback || !engine ? 'bg-signal' : 'bg-light-primary'}`;
    $('ai-fallback-badge').hidden = !fallback;
    $('ai-fallback').hidden = !fallback;
    if (fallback) {
      $('ai-fallback-badge-label').textContent = fallback.open ? 'Fallback active' : 'In use: Built-in rules';
      $('ai-chosen').textContent = fallback.chosen;
      $('ai-fallback-reason').textContent = fallback.reason;
    }
    const inUse = fallback || engine?.state === 'unconfigured' ? RULES : engine?.engine;
    $('engine-mode-badge').textContent = engine ? `Active: ${ENGINE_LABELS[inUse]}` : '';
    const until = view.problem === 'rate_limited' ? engine.backoffUntil : 0;
    if (until > Date.now()) retryTimer = setTimeout(() => (until > Date.now() ? renderEngine() : refreshEngine()), 1000);
  }

  async function refreshEngine() {
    const request = ++engineRequest;
    const response = await ask({ type: 'GET_ENGINE_STATUS' });
    if (request !== engineRequest || deletionInProgress) return;
    engine = response?.status === 'ok' ? response : null;
    renderEngine();
  }

  function showEngineError(config, { ms, message } = {}) {
    const provider = getProvider(config.providerId);
    const name = provider.id === 'custom' ? config.customLabel || 'your provider' : providerName(provider);
    const atHome = provider.isLocal || /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(hostOf(config.baseUrl));
    $('ai-error-title').textContent = atHome ? 'Local AI engine' : 'Cloud AI engine';
    $('ai-error-summary').textContent = `Could not reach ${name} at ${originOf(config.baseUrl)}`;
    $('ai-error-help').textContent = atHome
      ? `Make sure ${name} is running locally, or switch to Built-in rules so IntentLock can keep checking tabs without a local model.`
      : 'Check your key and model, or switch to Built-in rules so IntentLock can keep checking tabs without AI.';
    const reason = message || 'The last check could not connect.';
    $('ai-error-detail').textContent = Number.isFinite(ms) ? `Failed after ${Math.round(ms).toLocaleString('en-US')} ms — ${reason}` : reason;
    $('endpoint-input').value = config.baseUrl;
    $('endpoint-input').readOnly = isCloudProvider(provider.id);
    $('ai-error-status').hidden = true;
    $('ai-panel').hidden = true;
    const wasHidden = $('ai-error').hidden;
    $('ai-error').hidden = false;
    if (wasHidden && !isStill()) restartAnimation($('ai-error'), 'spring-enter');
  }

  function showEngineForm({ open = true } = {}) {
    $('ai-error').hidden = true;
    $('ai-panel').hidden = false;
    setDisclosure($('ai-disclosure-btn'), open);
    renderEngine();
  }

  function reportInvalid(message, providerId) {
    logError({
      type: ERROR_TYPES.VALIDATION, message, details: { providerId, action: 'save_provider' }, source: 'options',
    });
  }

  async function saveProvider(config, key, epoch) {
    let saved = null;
    await mutateStorage('saveProvider', { config, ...(key ? { key } : {}) }, epoch).then(guardStorageContinuation((result) => {
      hasSavedApiKey = !result?.keyCleared && (hasSavedApiKey || Boolean(key));
      savedConfig = config;
      apiKeyInput.value = '';
      updateProviderUI();
      configUpdated();
      saved = { keyCleared: Boolean(result?.keyCleared) && providerRequiresApiKey(config.providerId, config) };
    }));
    return saved;
  }

  async function saveRulesOnly() {
    const epoch = captureStorageEpoch();
    let saved = false;
    await mutateStorage('rulesOnly', {}, epoch).then(guardStorageContinuation(() => {
      hasSavedApiKey = false;
      applyStoredConfig({ ...savedConfig, aiDisabled: true });
      configUpdated();
      saved = true;
    }));
    if (saved) await refreshEngine();
    return saved;
  }

  saveProviderBtn.addEventListener('click', async () => {
    if (deletionInProgress) return;
    const epoch = captureStorageEpoch();
    epoch.catch(() => {});
    const saveFailed = (error) => showStatus('bad', `Save failed · ${error.message}`, 'SAVE ERR');
    if (providerSelect.value === RULES) {
      saveProviderBtn.disabled = true;
      showStatus('busy', 'Saving…', 'SAVING');
      try {
        if (await saveRulesOnly()) showStatus('good', 'Built-in rules saved · AI disabled.', 'SAVED');
      } catch (error) { saveFailed(error); }
      finally { saveProviderBtn.disabled = false; }
      return;
    }

    const config = getFormConfig();
    const key = apiKeyInput.value.trim();
    if (!keyLooksRight(config, key)) return;
    const configError = validateProviderConfig(config);
    if (configError) {
      showStatus('bad', configError, 'NOT SAVED');
      reportInvalid(configError, config.providerId);
      return;
    }

    saveProviderBtn.disabled = true;
    showStatus('busy', 'Saving provider configuration…', 'SAVING');
    try {
      const saved = await saveProvider(config, key, epoch);
      if (!saved) return;
      baseUrlInput.value = config.baseUrl;
      if (saved.keyCleared) showStatus('bad', 'Saved. The endpoint changed, so the saved key was removed — enter the key again.', 'NO KEY');
      else showRestingStatus();
      refreshEngine();
    } catch (error) {
      saveFailed(error);
    } finally {
      saveProviderBtn.disabled = false;
    }
  });

  function keyLooksRight(config, key) {
    clearFieldError(apiKeyInput, 'api-key-hint');
    const problem = key || !keyIsSaved() ? validateApiKey(config.providerId, key, config) : null;
    if (!problem) return true;
    setFieldError(apiKeyInput, problem, 'api-key-hint');
    showStatus('bad', key ? 'Not saved · Check the API key.' : 'API key missing · Enter your key and try again.', key ? 'KEY ERR' : 'NO KEY', { quiet: true });
    reportInvalid(problem, config.providerId);
    return false;
  }

  // Tests what is in the form. The worker adds the saved key only when the destination is the one it was saved for.
  async function runTest(config) {
    const revision = privacyRevision;
    const key = apiKeyInput.value.trim();
    const result = await ask({ type: 'TEST_ENGINE', config: { ...config, ...(key ? { key } : {}) } });
    if (deletionInProgress || revision !== privacyRevision) return null;
    if (!result) return { error: 'Could not reach the extension. Reload it and try again.' };
    if (result.status !== 'ok') return { error: result.message || 'The connection could not be tested.' };
    // No time taken means no request was made, for example while tracking is off.
    if (!result.ok && !result.ms) return { error: result.message };
    return result;
  }

  testEngineBtn.addEventListener('click', async () => {
    if (deletionInProgress) return;
    if (!keyLooksRight(getFormConfig(), apiKeyInput.value.trim())) return;
    const name = formProviderName();
    testEngineBtn.disabled = true;
    showStatus('busy', `Testing connection to ${name}...`, 'PING');
    // The list answers first: it shows whether the key works, and whether the model still exists.
    const listed = await loadModels();
    const config = getFormConfig();
    const invalid = validateProviderConfig(config);
    if (invalid) {
      testEngineBtn.disabled = providerSelect.value === RULES;
      if (listed && !listed.ok && !listed.unlisted && !config.model) showTestFailure(config, listed);
      else if (listed?.ok) showStatus('idle', `Connected to ${name} · Pick a model, then Save.`, 'NO MODEL');
      else showStatus('bad', invalid, 'NOT TESTED');
      return;
    }
    const result = await runTest(config);
    testEngineBtn.disabled = providerSelect.value === RULES;
    if (!result) return;
    if (result.error) showStatus('bad', result.error, 'NOT TESTED');
    else if (result.ok) {
      showStatus('good', `Connected to ${name} · Model responded cleanly.${hasUnsavedChanges() ? ' Save to use it.' : ''}`, `${Math.round(result.ms)} MS`);
      refreshEngine();
    } else if (getProvider(config.providerId).isLocal) {
      showRestingStatus({ quiet: true });
      showEngineError(config, result);
      $('retry-settings-btn').focus();
    } else showTestFailure(config, result);
  });

  $('retry-settings-btn').addEventListener('click', async () => {
    if (deletionInProgress) return;
    const status = $('ai-error-status');
    const epoch = captureStorageEpoch();
    epoch.catch(() => {});
    baseUrlInput.value = $('endpoint-input').value;
    const config = getFormConfig();
    const invalid = validateProviderConfig(config);
    if (invalid) { say(status, invalid); $('endpoint-input').focus(); return; }
    status.hidden = true;
    $('retry-settings-btn').disabled = true;
    $('retry-settings-label').textContent = 'Connecting…';
    try {
      const keyed = providerRequiresApiKey(config.providerId, config);
      if (keyed && hasUnsavedChanges()) {
        const saved = await saveProvider(config, '', epoch);
        if (!saved) return;
        if (saved.keyCleared) {
          showEngineForm();
          setFieldError(apiKeyInput, 'The endpoint changed, so the saved key was removed. Enter the key again.', 'api-key-hint');
          refreshEngine();
          return;
        }
      }
      const result = await runTest(config);
      if (!result) return;
      if (result.error) { say(status, result.error); return; }
      if (!result.ok) {
        showEngineError(config, result);
        announce(`Still not connected. ${$('ai-error-detail').textContent}`);
        return;
      }
      if (hasUnsavedChanges() && !await saveProvider(config, '', epoch)) return;
      showEngineForm();
      showStatus('good', `Connected to ${formProviderName()} · Model responded cleanly.`, `${Math.round(result.ms)} MS`);
      $('ai-disclosure-btn').focus();
      refreshEngine();
    } catch (error) {
      say(status, error.message);
    } finally {
      $('retry-settings-btn').disabled = false;
      $('retry-settings-label').textContent = 'Retry connection';
    }
  });

  $('use-rules-btn').addEventListener('click', async () => {
    if (deletionInProgress) return;
    $('use-rules-btn').disabled = true;
    try {
      if (!await saveRulesOnly()) return;
      showEngineForm({ open: false });
      announce('Saved. IntentLock now uses built-in rules only.');
      $('ai-disclosure-btn').focus();
    } catch (error) {
      say($('ai-error-status'), error.message);
    } finally {
      $('use-rules-btn').disabled = false;
    }
  });

  $('edit-engine-btn').addEventListener('click', () => {
    showEngineForm();
    runtimeTrigger.focus();
  });

  $('remove-key-btn').addEventListener('click', () => {
    if (deletionInProgress) return;
    mutateStorage('clearKey', {}).then(guardStorageContinuation(() => {
      hasSavedApiKey = false;
      apiKeyInput.value = '';
      updateProviderUI();
      showRestingStatus({ quiet: true });
      announce('API key removed.');
      apiKeyInput.focus();
      configUpdated();
      refreshEngine();
    }), (error) => showStatus('bad', `Key not removed · ${error.message}`, 'SAVE ERR'));
  });

  for (const select of [authTypeSelect, apiStyleSelect]) {
    select.addEventListener('change', () => { updateProviderUI(); loadModels(); });
  }
  baseUrlInput.addEventListener('change', () => loadModels());
  apiKeyInput.addEventListener('change', () => loadModels());
  apiKeyInput.addEventListener('input', (event) => {
    clearFieldError(apiKeyInput, 'api-key-hint');
    if (event?.inputType === 'insertFromPaste') loadModels();
  });

  // ── Appearance ──────────────────────────────────────────────────────

  function renderAppearance() {
    $('dither-safety-toggle').setAttribute('aria-pressed', String(safeMode));
    $('dither-safety-label').textContent = safeMode ? 'Safe mode: On' : 'Dither: On';
    setPressed($('dither-safety-toggle'), safeMode);
    setSegments($('workspace-theme'), theme, false);
  }

  // theme.js applies the stored value on every open page, this one included.
  function saveAppearance(command, payload, apply) {
    if (deletionInProgress) return;
    mutateStorage(command, payload).then(guardStorageContinuation(() => {
      apply();
      renderAppearance();
      $('appearance-status').hidden = true;
      configUpdated();
    }), (error) => say($('appearance-status'), `Not saved. ${error.message}`));
  }

  $('dither-safety-toggle').addEventListener('click', () => {
    const enabled = !safeMode;
    saveAppearance('reduceDither', { enabled }, () => { safeMode = enabled; });
  });

  $('workspace-theme').querySelectorAll('.seg-btn').forEach((button) => {
    button.addEventListener('click', () => {
      const next = button.getAttribute('data-value');
      if (next !== theme) saveAppearance('theme', { theme: next }, () => { theme = next; });
    });
  });

  // ── Diagnostics and local data ──────────────────────────────────────

  function renderTracking() {
    trackingToggle.setAttribute('aria-pressed', String(trackingEnabled));
    $('tracking-label').textContent = trackingEnabled ? 'Tracking: On' : 'Tracking: Off';
  }

  trackingToggle.addEventListener('click', () => {
    if (deletionInProgress) return;
    const enabled = !trackingEnabled;
    trackingToggle.disabled = true;
    mutateStorage('tracking', { enabled }).then(guardStorageContinuation(() => {
      trackingEnabled = enabled;
      renderTracking();
      say(dataStatus, enabled ? 'Tracking enabled.' : 'Tracking disabled.');
      configUpdated();
    }), (error) => say(dataStatus, error.message)).finally(() => { trackingToggle.disabled = false; });
  });

  $('export-btn').addEventListener('click', () => {
    const revision = privacyRevision;
    if (deletionInProgress) return;
    chrome.storage.local.get(['sessionHistory'], (result) => {
      if (deletionInProgress || revision !== privacyRevision) return;
      if (chrome.runtime.lastError) {
        say(dataStatus, 'Could not read your history. Try again.');
        return;
      }
      const data = {
        exportedAt: new Date().toISOString(),
        sessions: sanitizeSessionHistory(result.sessionHistory || []),
      };
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `intentlock-export-${Date.now()}.json`;
      link.click();
      URL.revokeObjectURL(url);
      say(dataStatus, 'History exported.');
    });
  });

  $('test-intervention-btn').addEventListener('click', async () => {
    const response = await ask({ type: 'TEST_INTERVENTION' });
    if (!response) say(dataStatus, 'Could not reach the extension. Reload it and try again.');
    else if (response.ok) say(dataStatus, 'The lock is showing on your current tab.');
    else say(dataStatus, response.error || response.message || 'Could not show the lock.');
  });

  const CLEAR_NOTE = 'All logs stay on this device.';
  let clearArmed = false;
  let clearTimer = null;

  function disarmClear() {
    clearTimeout(clearTimer);
    clearArmed = false;
    $('clear-data-label').textContent = 'Clear data';
  }

  function showCleared() {
    disarmClear();
    clearBtn.disabled = false;
    hasSavedApiKey = false;
    applyStoredConfig(null);
    loadPolicy(buildDefaultPolicy('deep_work', 'balanced'));
    trackingEnabled = true;
    safeMode = false;
    theme = 'light';
    renderTracking();
    renderAppearance();
    $('page-alert').hidden = true;
    $('settings-view').hidden = true;
    $('cleared-view').hidden = false;
    $('cleared-title').focus();
  }

  clearBtn.addEventListener('click', () => {
    if (!clearArmed) {
      clearArmed = true;
      $('clear-data-label').textContent = 'Confirm clear?';
      say(clearNote, 'Click again to erase all sessions, logs, settings, and keys.');
      clearTimer = setTimeout(() => {
        disarmClear();
        clearNote.textContent = CLEAR_NOTE;
      }, 5000);
      return;
    }
    disarmClear();
    clearBtn.disabled = true;
    $('clear-data-label').textContent = 'Clearing…';
    deletionInProgress = true;

    // The service worker owns deletion so queued logging/session writes are
    // serialized behind the deletion barrier and cannot resurrect data.
    chrome.runtime.sendMessage({ type: 'DELETE_ALL_DATA' }, (response) => {
      if (chrome.runtime.lastError || response?.status !== 'ok') {
        clearBtn.disabled = false;
        $('clear-data-label').textContent = 'Clear data';
        say(clearNote, response?.message || 'Could not clear your data. Try again.');
        return;
      }
      deletionInProgress = false;
      showCleared();
    });
  });

  // ── Panels, addresses, and the first load ───────────────────────────

  const aiIsOpen = () => $('ai-disclosure-btn').getAttribute('aria-expanded') === 'true';
  bindDisclosure($('ai-disclosure-btn'), () => {
    renderEngine();
    if (aiIsOpen() && !models) loadModels();
  });
  bindDisclosure($('policies-disclosure-btn'));
  bindDisclosure(advancedToggle);
  bindDisclosure(moreModes);

  function openFromAddress() {
    if (location.hash === '#ai' && !$('ai-error').hidden) {
      $('retry-settings-btn').focus();
      return;
    }
    const trigger = { '#ai': $('ai-disclosure-btn'), '#sites': $('policies-disclosure-btn') }[location.hash];
    if (!trigger) return;
    setDisclosure(trigger, true);
    if (location.hash === '#ai' && !models) loadModels();
    renderEngine();
    trigger.focus();
  }
  window.addEventListener('hashchange', openFromAddress);

  if (!clientReady) {
    renderPolicy();
    applyStoredConfig(null);
    renderEngine();
    return;
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.llmBackoffUntil || changes.llmProviderConfig || changes.aiDisabled)) refreshEngine();
  });

  const settingsRevision = privacyRevision;
  const read = (area, keys) => new Promise((resolve) => {
    if (!chrome.storage[area]) resolve({});
    else chrome.storage[area].get(keys, (result) => resolve(result || {}));
  });
  const [stored, session] = await Promise.all([
    read('local', ['llmProviderConfig', 'aiDisabled', 'trackingEnabled', 'customDistractionSites', 'theme', 'reduceDither', 'heuristicPolicy']),
    read('session', ['llmApiKey']),
  ]);
  if (deletionInProgress || settingsRevision !== privacyRevision) return;

  // Only report presence of the canonical session key; never display it.
  hasSavedApiKey = Boolean(session.llmApiKey);
  applyStoredConfig(stored.llmProviderConfig ? { ...stored.llmProviderConfig, aiDisabled: stored.aiDisabled === true } : null);
  trackingEnabled = stored.trackingEnabled !== false;
  safeMode = stored.reduceDither === true;
  theme = THEMES[stored.theme] ? stored.theme : 'light';
  renderTracking();
  renderAppearance();
  if (stored.heuristicPolicy?.version === 1) loadPolicy(stored.heuristicPolicy);
  else if (stored.customDistractionSites) loadPolicy(migrateLegacyDistractionSites(stored.customDistractionSites));
  else loadPolicy(buildDefaultPolicy('deep_work', 'balanced'));

  setDisclosure(moreModes, !WORK_MODE_ROW.includes(policy.intentCategoryId) && Boolean(policy.intentCategoryId));
  const refreshed = refreshEngine();
  openFromAddress();
  await refreshed;
  if (deletionInProgress || settingsRevision !== privacyRevision) return;
  if (engine?.state === 'unreachable' && getProvider(storedChoice(savedConfig))) {
    showEngineError(getFormConfig());
    if (location.hash === '#ai') $('retry-settings-btn').focus();
  }
});
