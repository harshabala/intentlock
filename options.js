import {
  DEFAULT_PROVIDER_ID,
  PROVIDER_LIST,
  getDefaultProviderConfig,
  getProvider,
  providerRequiresApiKey,
  validateApiKey,
  validateProviderConfig,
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
const RULES_LABEL = 'Rules only (AI off)';
const LOCAL_TIP = 'Evaluates tab alignment locally on your device. No browsing data ever leaves your machine.';
const CLOUD_TIP = 'IntentLock asks this provider only when the built-in rules cannot decide.';
const RULES_TIP = 'Checks tabs with rules built into the extension. No AI requests are made.';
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
  { label: 'Potentially distracting', ids: ['news', 'forums', 'gaming', 'streaming', 'memes', 'gambling', 'sports'] },
  { label: 'Work tools', ids: ['email', 'messaging', 'job_boards', 'professional_network', 'documentation', 'code_forge', 'ai_tools', 'productivity'] },
  { label: 'Neutral / personal', ids: ['shopping', 'finance', 'health', 'travel'] },
];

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

function selectSegment(button, on) {
  button.classList.toggle('bg-light-primary', on);
  button.classList.toggle('text-light-on-primary', on);
  button.classList.toggle('bg-light-surface', !on);
  button.classList.toggle('text-light-on-surface-variant', !on);
  button.setAttribute('aria-pressed', String(on));
}

function setSegments(group, value) {
  group.querySelectorAll('.seg-btn').forEach((button) => selectSegment(button, button.getAttribute('data-value') === value));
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

function runtimeName(choice) {
  const provider = getProvider(choice);
  if (!provider) return RULES_LABEL;
  return provider.isLocal ? `${providerName(provider)} (${hostOf(provider.defaultBaseUrl)})` : provider.label;
}

// Storage has no "AI off" value: a keyed provider saved without a model and without a key can never make a request.
function rulesOnlyConfig() {
  return { ...getDefaultProviderConfig(), model: '' };
}

function storedChoice(stored) {
  const provider = getProvider(stored?.providerId);
  if (!provider || (!provider.isLocal && !stored.model)) return RULES;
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
  const modelInput = $('model-input');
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

  function renderLockStrength() {
    setSegments($('work-mode'), policy.intentCategoryId);
    setSegments($('strictness'), policy.strictness);
    const other = !['deep_work', 'research'].includes(policy.intentCategoryId)
      && INTENT_CATEGORIES.find((category) => category.id === policy.intentCategoryId);
    $('lock-status').hidden = !other;
    if (other) $('lock-status').textContent = `Your work mode is ${other.label}. Picking one above replaces it.`;
  }

  async function savePolicy(next, { lock, status, message }) {
    if (deletionInProgress) return;
    const epoch = captureStorageEpoch();
    const previous = policy;
    policy = next;
    renderPolicy();
    const { categoryPolicies, customBlockDomains, customAllowDomains } = next;
    // Lock strength has no command of its own: this one rebuilds the policy, so the site rules go right behind it.
    const writes = lock
      ? [mutateStorage('onboarding', { category: next.intentCategoryId || '', strictness: next.strictness }, epoch)]
      : [];
    writes.push(mutateStorage('saveSites', { categoryPolicies, customBlockDomains, customAllowDomains }, epoch));
    const saved = guardStorageContinuation(() => {
      say(status, message);
      configUpdated();
    });
    await Promise.all(writes).then(saved, (error) => {
      if (policy === next) {
        policy = previous;
        renderPolicy();
      }
      say(status, `Not saved. ${error.message}`);
    });
  }

  $('work-mode').querySelectorAll('.seg-btn').forEach((button) => {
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

  function policyRow(label, ids) {
    const row = element('div', 'py-sm flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-md gap-y-xs');
    const name = element('span', 'font-body text-body-md text-light-on-surface', label);
    if (ids.length > 1) name.appendChild(element('span', 'policy-mixed font-label text-label-sm text-light-on-surface-variant', ''));
    row.appendChild(name);
    const group = element('div', 'policy-seg seg-group grid grid-cols-3 w-[216px] shrink-0 border border-light-outline rounded-sm overflow-hidden');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', `${label} policy`);
    group.setAttribute('data-categories', ids.join(' '));
    for (const value of ['block', 'warn', 'allow']) {
      const button = element('button', 'seg-btn px-md py-xs bg-light-surface text-light-on-surface-variant font-label text-label-sm', value);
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

  POLICY_ROWS.forEach(({ label, ids }) => $('category-grid').appendChild(policyRow(label, ids)));
  CATEGORY_GROUPS.forEach((group) => {
    const section = element('div', 'pt-sm flex flex-col divide-y divide-light-outline-variant');
    section.appendChild(element('h3', 'pb-xs font-label text-label-sm text-light-on-surface-variant uppercase', group.label));
    group.ids.forEach((id) => section.appendChild(policyRow(SITE_CATEGORIES.find((category) => category.id === id).label, [id])));
    $('more-categories').appendChild(section);
  });

  function renderPolicy() {
    renderLockStrength();
    const rules = policy.categoryPolicies;
    for (const container of [$('category-grid'), $('more-categories')]) {
      container.querySelectorAll('.policy-seg').forEach((group) => {
        const values = new Set(group.getAttribute('data-categories').split(' ').map((id) => rules[id]));
        setSegments(group, values.size === 1 ? [...values][0] : null);
        const mixed = group.parentNode.querySelector('.policy-mixed');
        if (mixed) mixed.textContent = values.size > 1 ? ' · mixed' : '';
      });
    }
    const all = SITE_CATEGORIES.map(({ id }) => rules[id]);
    const count = (value) => all.filter((rule) => rule === value).length;
    $('policies-summary').textContent = `${all.length} categories · ${count('block')} blocked, ${count('warn')} warn`;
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

  function domainListOrError(id) {
    const field = $(id);
    const parsed = parseCustomDomains(field.value || '');
    clearFieldError(field, 'domains-hint');
    if (parsed.invalid.length) {
      const shown = parsed.invalid.slice(0, 3).join(', ');
      setFieldError(field, `Not a domain: ${shown}${parsed.invalid.length > 3 ? ', …' : ''}. Use one domain per line, like example.com.`, 'domains-hint');
      return null;
    }
    if (parsed.domains.length > 200) {
      setFieldError(field, 'Use at most 200 domains per list.', 'domains-hint');
      return null;
    }
    return parsed.domains;
  }

  $('save-sites-btn').addEventListener('click', () => {
    if (deletionInProgress) return;
    const customBlockDomains = domainListOrError('custom-block-domains');
    const customAllowDomains = domainListOrError('custom-allow-domains');
    if (!customBlockDomains || !customAllowDomains) {
      say($('sites-status'), 'Domains not saved. Fix the highlighted list.');
      return;
    }
    $('save-sites-btn').disabled = true;
    savePolicy({ ...policy, customBlockDomains, customAllowDomains }, {
      status: $('sites-status'), message: 'Site policies saved.',
    }).finally(() => { $('save-sites-btn').disabled = false; });
  });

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
      model: modelInput.value.trim() || provider.defaultModel,
      baseUrl,
      customLabel: customLabelInput.value.trim(),
      authType: isCustom ? authTypeSelect.value : provider.authType,
      apiStyle: isCustom ? apiStyleSelect.value : provider.apiStyle,
    };
  }

  function hasUnsavedChanges() {
    if (apiKeyInput.value.trim()) return true;
    const config = getFormConfig();
    return ['providerId', 'model', 'baseUrl', 'customLabel', 'authType', 'apiStyle']
      .some((key) => (config[key] || '') !== (savedConfig?.[key] || ''));
  }

  function updateProviderUI() {
    const choice = providerSelect.value;
    const provider = getProvider(choice);
    const isLocal = Boolean(provider?.isLocal);
    $('runtime-value').textContent = runtimeName(choice);
    $('runtime-label').textContent = isLocal ? 'Local runtime' : provider ? 'AI provider' : 'Runtime';
    $('runtime-tip').textContent = isLocal ? LOCAL_TIP : provider ? CLOUD_TIP : RULES_TIP;
    providerStatus.textContent = !provider || isLocal ? '100% on-device' : `Sent directly to ${provider.id === 'custom' ? 'your provider' : provider.label}`;

    runtimeMenu.querySelectorAll('.runtime-opt').forEach((option) => {
      const on = option.getAttribute('data-value') === choice;
      option.setAttribute('aria-selected', String(on));
      setPressed(option, on);
    });

    $('model-group').hidden = !provider;
    $('provider-description').hidden = !provider || isLocal;
    $('provider-description').textContent = provider?.description || '';
    $('custom-provider-fields').hidden = choice !== 'custom';
    $('privacy-note').hidden = !provider || isLocal;
    $('provider-advanced-disclosure').hidden = !provider;
    testEngineBtn.hidden = !provider;
    if (!provider) {
      $('api-key-group').hidden = true;
      return;
    }

    if (choice === 'custom') {
      modelInput.placeholder = '';
      baseUrlInput.placeholder = 'https://api.example.com/v1/chat/completions';
    } else {
      modelInput.placeholder = provider.defaultModel;
      baseUrlInput.placeholder = provider.defaultBaseUrl;
    }
    baseUrlInput.readOnly = isCloudProvider(choice);
    $('base-url-hint').textContent = isLocal
      ? 'Make sure your local server is running before starting a session.'
      : choice === 'custom' ? 'Full URL to your provider endpoint.' : `${provider.label} always uses this address.`;

    const needsKey = providerRequiresApiKey(choice, getFormConfig());
    $('api-key-group').hidden = !needsKey;
    $('remove-key-btn').hidden = !hasSavedApiKey;
    apiKeyInput.placeholder = hasSavedApiKey ? 'Key saved — enter new key to replace' : provider.keyPlaceholder;
    $('api-key-hint').textContent = `${provider.keyHint}. Stored in session memory and cleared when the browser closes.`;
  }

  function applyStoredConfig(stored) {
    savedConfig = stored || null;
    const choice = storedChoice(stored);
    const provider = getProvider(choice);
    providerSelect.value = choice;
    modelInput.value = provider ? stored.model || provider.defaultModel : '';
    baseUrlInput.value = provider ? stored.baseUrl || provider.defaultBaseUrl : '';
    customLabelInput.value = stored?.customLabel || '';
    authTypeSelect.value = (provider && stored.authType) || 'bearer';
    apiStyleSelect.value = (provider && stored.apiStyle) || 'openai';
    apiKeyInput.value = '';
    setDisclosure(advancedToggle, choice === 'custom');
    updateProviderUI();
  }

  function chooseRuntime(choice) {
    if (deletionInProgress || choice === providerSelect.value) return;
    const provider = getProvider(choice);
    const hadKey = hasSavedApiKey;
    // The saved key belongs to the provider it was entered for.
    mutateStorage('clearKey', {}).then(guardStorageContinuation(() => {
      hasSavedApiKey = false;
      providerSelect.value = choice;
      modelInput.value = provider?.defaultModel || '';
      baseUrlInput.value = provider?.defaultBaseUrl || '';
      apiKeyInput.value = '';
      clearFieldError(apiKeyInput, 'api-key-hint');
      setDisclosure(advancedToggle, choice === 'custom');
      updateProviderUI();
      if (hadKey) say(providerStatus, 'The saved key was removed. Save to use the new choice.');
      refreshEngine();
    }), (error) => say(providerStatus, error.message));
  }

  // ── AI engine: the runtime menu ─────────────────────────────────────

  let activeOption = 0;
  const runtimeChoices = ['ollama', 'lmstudio', ...PROVIDER_LIST.filter(({ id }) => !['ollama', 'lmstudio', 'custom'].includes(id)).map(({ id }) => id), 'custom', RULES];
  runtimeChoices.forEach((choice) => {
    const option = element('li', 'runtime-opt cursor-pointer px-md py-sm bg-light-surface text-light-on-surface font-body text-body-md flex items-center justify-between gap-sm');
    option.id = `runtime-${choice}`;
    option.setAttribute('role', 'option');
    option.setAttribute('data-value', choice);
    option.append(element('span', '', runtimeName(choice)), element('span', 'runtime-active font-label text-label-sm', ''));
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

  function describeEngine() {
    const provider = getProvider(engine.providerId);
    const name = provider && provider.id !== 'custom' ? providerName(provider) : engine.providerLabel;
    if (engine.engine === 'rules' || engine.state === 'unconfigured') {
      const waiting = storedChoice(savedConfig) !== RULES && provider;
      return { title: 'AI engine', summary: waiting ? `Built-in rules · ${name} needs a key` : 'Built-in rules · AI off' };
    }
    const isLocal = engine.engine === 'local';
    let summary = isLocal && engine.endpoint ? `${name} (${engine.endpoint})` : name;
    if (engine.model) summary += ` · ${engine.model}`;
    if (engine.state === 'rate_limited') {
      const until = engine.backoffUntil && new Date(engine.backoffUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      summary += until ? ` · paused until ${until}` : ' · paused';
    }
    return { title: isLocal ? 'Local AI engine' : 'Cloud AI engine', summary };
  }

  function renderEngine() {
    const { title, summary } = engine ? describeEngine() : { title: 'AI engine', summary: 'Engine status unavailable' };
    $('ai-title').textContent = title;
    $('ai-summary-label').textContent = summary;
    const failed = engine?.state === 'unreachable';
    $('ai-badge-text').textContent = failed ? 'Connection failed' : 'Configure';
    $('ai-badge').classList.toggle('border-signal', failed);
    $('ai-badge').classList.toggle('border-light-outline-variant', !failed);
    const active = !engine || engine.engine === 'rules' || engine.state === 'unconfigured' ? RULES : engine.providerId;
    runtimeMenu.querySelectorAll('.runtime-opt').forEach((option) => {
      option.querySelector('.runtime-active').textContent = engine && option.getAttribute('data-value') === active ? 'ACTIVE' : '';
    });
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
    const config = rulesOnlyConfig();
    let saved = false;
    await Promise.all([
      mutateStorage('saveProvider', { config }, epoch),
      mutateStorage('clearKey', {}, epoch),
    ]).then(guardStorageContinuation(() => {
      hasSavedApiKey = false;
      applyStoredConfig(config);
      configUpdated();
      saved = true;
    }));
    if (saved) await refreshEngine();
    return saved;
  }

  function flashSaved() {
    $('save-provider-label').textContent = 'Saved';
    setTimeout(() => { $('save-provider-label').textContent = 'Save'; }, 1400);
  }

  saveProviderBtn.addEventListener('click', async () => {
    if (deletionInProgress) return;
    const epoch = captureStorageEpoch();
    epoch.catch(() => {});
    if (providerSelect.value === RULES) {
      saveProviderBtn.disabled = true;
      try {
        if (await saveRulesOnly()) {
          say(providerStatus, `Saved · ${RULES_LABEL}`);
          flashSaved();
        }
      } catch (error) { say(providerStatus, error.message); }
      finally { saveProviderBtn.disabled = false; }
      return;
    }

    const config = getFormConfig();
    const key = apiKeyInput.value.trim();
    const configError = validateProviderConfig(config);
    if (configError) {
      say(providerStatus, configError);
      reportInvalid(configError, config.providerId);
      return;
    }
    clearFieldError(apiKeyInput, 'api-key-hint');
    const keyError = key || !hasSavedApiKey ? validateApiKey(config.providerId, key, config) : null;
    if (keyError) {
      setFieldError(apiKeyInput, keyError, 'api-key-hint');
      reportInvalid(keyError, config.providerId);
      return;
    }

    saveProviderBtn.disabled = true;
    try {
      const saved = await saveProvider(config, key, epoch);
      if (!saved) return;
      baseUrlInput.value = config.baseUrl;
      say(providerStatus, saved.keyCleared
        ? 'Saved. The endpoint changed, so the saved key was removed — enter the key again.'
        : `Saved · ${config.providerId === 'custom' ? config.customLabel : runtimeName(config.providerId)}`);
      flashSaved();
      refreshEngine();
    } catch (error) {
      say(providerStatus, error.message);
    } finally {
      saveProviderBtn.disabled = false;
    }
  });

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
    const config = getFormConfig();
    const invalid = validateProviderConfig(config);
    if (invalid) { say(providerStatus, invalid); return; }
    clearFieldError(apiKeyInput, 'api-key-hint');
    const key = apiKeyInput.value.trim();
    const keyError = key || !hasSavedApiKey ? validateApiKey(config.providerId, key, config) : null;
    if (keyError) { setFieldError(apiKeyInput, keyError, 'api-key-hint'); return; }
    testEngineBtn.disabled = true;
    $('test-engine-label').textContent = 'Testing…';
    const result = await runTest(config);
    testEngineBtn.disabled = false;
    $('test-engine-label').textContent = 'Test connection';
    if (!result) return;
    if (result.error) say(providerStatus, result.error);
    else if (result.ok) {
      say(providerStatus, `Connected · ${Math.round(result.ms)} ms${hasUnsavedChanges() ? '. Save to use it.' : ''}`);
      refreshEngine();
    } else {
      showEngineError(config, result);
      $('retry-settings-btn').focus();
    }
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
      say(providerStatus, `Connected · ${Math.round(result.ms)} ms`);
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
      say(providerStatus, 'API key removed.');
      apiKeyInput.focus();
      configUpdated();
      refreshEngine();
    }), (error) => say(providerStatus, error.message));
  });

  authTypeSelect.addEventListener('change', updateProviderUI);
  apiStyleSelect.addEventListener('change', updateProviderUI);
  apiKeyInput.addEventListener('input', () => clearFieldError(apiKeyInput, 'api-key-hint'));

  // ── Appearance ──────────────────────────────────────────────────────

  function renderAppearance() {
    $('dither-safety-toggle').setAttribute('aria-pressed', String(safeMode));
    $('dither-safety-label').textContent = safeMode ? 'Safe mode: On' : 'Dither: On';
    setPressed($('dither-safety-toggle'), safeMode);
    $('workspace-theme-label').textContent = `Theme: ${THEMES[theme]}`;
    $('workspace-theme-toggle').setAttribute('aria-label', `Theme: ${THEMES[theme]}. Change theme`);
    setPressed($('workspace-theme-toggle'), theme === 'dark');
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

  $('workspace-theme-toggle').addEventListener('click', () => {
    const order = Object.keys(THEMES);
    const next = order[(order.indexOf(theme) + 1) % order.length];
    saveAppearance('theme', { theme: next }, () => { theme = next; });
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

  bindDisclosure($('ai-disclosure-btn'));
  bindDisclosure($('policies-disclosure-btn'));
  bindDisclosure(advancedToggle);
  bindDisclosure($('more-categories-btn'));
  bindDisclosure($('custom-domains-btn'));
  bindDisclosure($('more-data-btn'));

  function openFromAddress() {
    if (location.hash === '#ai' && !$('ai-error').hidden) {
      $('retry-settings-btn').focus();
      return;
    }
    const trigger = { '#ai': $('ai-disclosure-btn'), '#sites': $('policies-disclosure-btn') }[location.hash];
    if (!trigger) return;
    setDisclosure(trigger, true);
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
    if (area === 'local' && (changes.llmBackoffUntil || changes.llmProviderConfig)) refreshEngine();
  });

  const settingsRevision = privacyRevision;
  const read = (area, keys) => new Promise((resolve) => {
    if (!chrome.storage[area]) resolve({});
    else chrome.storage[area].get(keys, (result) => resolve(result || {}));
  });
  const [stored, session] = await Promise.all([
    read('local', ['llmProviderConfig', 'trackingEnabled', 'customDistractionSites', 'theme', 'reduceDither', 'heuristicPolicy']),
    read('session', ['llmApiKey']),
  ]);
  if (deletionInProgress || settingsRevision !== privacyRevision) return;

  // Only report presence of the canonical session key; never display it.
  hasSavedApiKey = Boolean(session.llmApiKey);
  applyStoredConfig(stored.llmProviderConfig);
  trackingEnabled = stored.trackingEnabled !== false;
  safeMode = stored.reduceDither === true;
  theme = THEMES[stored.theme] ? stored.theme : 'light';
  renderTracking();
  renderAppearance();
  if (stored.heuristicPolicy?.version === 1) loadPolicy(stored.heuristicPolicy);
  else if (stored.customDistractionSites) loadPolicy(migrateLegacyDistractionSites(stored.customDistractionSites));
  else loadPolicy(buildDefaultPolicy('deep_work', 'balanced'));

  const refreshed = refreshEngine();
  openFromAddress();
  await refreshed;
  if (deletionInProgress || settingsRevision !== privacyRevision) return;
  if (engine?.state === 'unreachable' && getProvider(storedChoice(savedConfig))) {
    showEngineError(getFormConfig());
    if (location.hash === '#ai') $('retry-settings-btn').focus();
  }
});
