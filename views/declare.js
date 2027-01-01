import { INTENT_CATEGORIES, mergePolicyWithIntent } from '../heuristic-policy.js';
import { getProvider, providerRequiresApiKey } from '../providers.js';
import { ERROR_TYPES, logError } from '../error-log.js';
import { cloneTemplate } from '../ui.js';
import { CELL, CELL_COUNT, renderCells, showProblem } from './session-parts.js';

const EXAMPLES = [
  ['Q3 planning doc', 'Draft the Q3 planning doc'],
  ['Review PRs', 'Review PRs and system architecture'],
  ['Research synthesis', 'Synthesize research notes without distractions'],
];
const CHIP = 'template-btn preset-btn max-w-[200px] truncate px-sm py-xs bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant rounded-sm font-label text-label-sm hover:border-light-outline hover:text-light-on-surface transition-colors duration-state-change';
const PRESET_ON = ['bg-light-primary', 'text-light-on-primary', 'border-light-outline'];
const PRESET_OFF = ['bg-light-surface', 'text-light-on-surface', 'border-light-outline-variant'];

// null: no budget. NaN: not whole minutes between 1 and 480; parseInt would read "12abc" as 12.
function readBudget(input) {
  const raw = String(input.value).trim();
  if (raw === '') return input.validity?.badInput ? NaN : null; // a number field reports "abc" as empty
  if (!/^[0-9]+$/.test(raw)) return NaN;
  const minutes = Number(raw);
  return minutes >= 1 && minutes <= 480 ? minutes : NaN;
}

// data: { intent?, timeBudget? } fills the form with what the person already answered during setup.
export function render(ctx, data = {}) {
  const root = cloneTemplate('view-declare');
  const find = (id) => root.querySelector(`#${id}`);
  const form = find('intent-form');
  const intentInput = find('intent-input');
  const budgetInput = find('time-budget');
  const startBtn = find('start-btn');
  const startLabel = startBtn.querySelector('span').querySelector('span');

  function setInvalid(input, errorEl, invalid) {
    errorEl.hidden = !invalid;
    input.classList.toggle('border-signal', invalid);
    input.classList.toggle('border-light-outline', !invalid);
    if (invalid) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', errorEl.id);
      input.focus();
    } else {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  }
  const setIntentInvalid = (invalid) => setInvalid(intentInput, find('intent-error'), invalid);
  const setBudgetInvalid = (invalid) => {
    setInvalid(budgetInput, find('budget-error'), invalid);
    find('budget-readout').hidden = invalid;
  };

  // ── Budget preview: 30 cells for an hour ────────────────────────────
  function drawBudget() {
    const minutes = readBudget(budgetInput);
    const armed = minutes > 0 ? Math.min(CELL_COUNT, Math.round((minutes / 60) * CELL_COUNT)) : 0;
    renderCells(find('budget-matrix'), Array.from({ length: CELL_COUNT }, (_, i) => {
      if (minutes === null) return 'rounded-none bg-light-surface border border-light-outline';
      return `rounded-none ${i < armed ? CELL.focused : CELL.remaining}`;
    }));
    let readout = '';
    if (minutes === null) readout = 'Open session';
    else if (minutes > 0) readout = `${minutes}m armed`;
    find('budget-readout').textContent = readout;
    root.querySelectorAll('[data-preset]').forEach((button) => {
      const preset = button.getAttribute('data-preset');
      const on = preset === '' ? minutes === null : Number(preset) === minutes;
      button.setAttribute('aria-pressed', String(on));
      if (on) button.classList.remove('text-light-on-surface-variant');
      button.classList.remove(...(on ? PRESET_OFF : PRESET_ON));
      if (on || !button.classList.contains('text-light-on-surface-variant')) button.classList.add(...(on ? PRESET_ON : PRESET_OFF));
    });
  }

  // ── The rules this session will use: the merged policy the worker enforces, the budget and AI status ──
  let aiStatus = 'AI check: off (built-in rules decide).';
  function drawRules() {
    const policy = mergePolicyWithIntent(intentInput.value.trim(), ctx.policy());
    const category = INTENT_CATEGORIES.find((c) => c.id === policy.intentCategoryId)?.label || 'General';
    const blocks = Array.isArray(policy.customBlockDomains) ? policy.customBlockDomains.length : 0;
    const allows = Array.isArray(policy.customAllowDomains) ? policy.customAllowDomains.length : 0;
    const minutes = readBudget(budgetInput);
    find('effective-rules').textContent = `Rules: ${category}, ${policy.strictness || 'balanced'} strictness; `
      + `${blocks} custom block${blocks === 1 ? '' : 's'}, ${allows} custom allow${allows === 1 ? '' : 's'}; `
      + `${minutes > 0 ? `${minutes}-minute budget` : 'no time budget'}. ${aiStatus}`;
  }
  const stillCurrent = ctx.revisionGuard();
  chrome.storage.local.get(['llmProviderConfig'], (local) => {
    const provider = getProvider(local?.llmProviderConfig?.providerId);
    if (!provider) return;
    const finish = (hasKey) => {
      if (!stillCurrent()) return;
      const needsKey = providerRequiresApiKey(provider.id, local.llmProviderConfig);
      aiStatus = needsKey && !hasKey
        ? `AI check: off (${provider.label} key not saved in this browser session). Built-in rules decide.`
        : `AI check: ${provider.label} judges each page. Built-in rules step in if it can't answer.`;
      drawRules();
    };
    if (chrome.storage.session) chrome.storage.session.get(['llmApiKey'], (s) => finish(Boolean(s?.llmApiKey)));
    else finish(false);
  });

  // ── Fields ──────────────────────────────────────────────────────────
  intentInput.addEventListener('input', () => {
    if (intentInput.value.trim()) setIntentInvalid(false);
    drawRules();
  });
  // An intent is one sentence, so Enter locks in; Shift+Enter starts a new line.
  intentInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.metaKey || e.ctrlKey || e.isComposing) return;
    e.preventDefault();
    form.requestSubmit();
  });
  budgetInput.addEventListener('input', () => {
    setBudgetInvalid(false);
    drawBudget();
    drawRules();
  });
  root.querySelectorAll('[data-preset]').forEach((button) => {
    button.addEventListener('click', () => {
      budgetInput.value = button.getAttribute('data-preset');
      setBudgetInvalid(false);
      drawBudget();
      drawRules();
    });
  });

  const recent = ctx.recentIntents().map((intent) => [intent, intent]);
  for (const [label, text] of recent.length > 0 ? recent : EXAMPLES) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = CHIP;
    chip.textContent = label;
    chip.title = text;
    chip.addEventListener('click', () => {
      intentInput.value = text;
      setIntentInvalid(false);
      drawRules();
      intentInput.focus();
    });
    find('intent-templates').appendChild(chip);
  }

  // ── Lock in ─────────────────────────────────────────────────────────
  function setStarting(starting) {
    startBtn.disabled = starting;
    startLabel.textContent = starting ? 'Starting session…' : 'Lock in';
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (startBtn.disabled) return;
    showProblem(root, '');
    const intent = intentInput.value.trim();
    if (!intent) {
      setIntentInvalid(true);
      return;
    }
    const timeBudget = readBudget(budgetInput);
    setBudgetInvalid(Number.isNaN(timeBudget));
    if (Number.isNaN(timeBudget)) {
      logError({
        type: ERROR_TYPES.VALIDATION,
        message: 'Time budget must be whole minutes between 1 and 480, or blank.',
        details: { value: String(budgetInput.value).trim() },
        source: 'session_start',
      });
      return;
    }
    const session = {
      id: crypto.randomUUID(),
      intent,
      startTime: Date.now(),
      timeBudget,
      isActive: true,
      events: [],
      plan: [],
      heuristicPolicy: mergePolicyWithIntent(intent, ctx.policy()),
    };
    setStarting(true);
    ctx.mutate({ type: 'SESSION_STARTED', session }, () => ctx.route(session), (error) => {
      setStarting(false);
      showProblem(root, error.message);
      intentInput.focus();
    });
  });

  if (data.intent) intentInput.value = data.intent;
  if (data.timeBudget) budgetInput.value = String(data.timeBudget);
  drawBudget();
  drawRules();
  return { el: root, focus: () => intentInput.focus() };
}
