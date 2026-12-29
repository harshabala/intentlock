import { captureStorageEpoch, mutateStorage, guardStorageContinuation } from './storage-client.js';
import { INTENT_CATEGORIES, classifyIntentCategory } from './heuristic-policy.js';
import { announce, cloneTemplate, initDither, openDialog, setText } from './ui.js';

const STEPS = 5;
const DEFAULT_CATEGORY = 'deep_work';
const DEFAULT_STRICTNESS = 'balanced';
const STRENGTH_LABELS = { relaxed: 'Gentle', balanced: 'Balanced', strict: 'Strict' };
const PULSE_X = { 1: 20, 2: 110, 3: 200, 4: 290, 5: 380 };
const SAVE_FAILED = 'Could not save your setup. Check browser storage and try again.';
const MODE_BASE = 'min-h-[36px] px-sm rounded-sm border font-label text-label-sm text-left';
const MODE_ON = 'border-light-outline bg-light-primary text-light-on-primary';
const MODE_OFF = 'border-light-outline-variant bg-light-surface text-light-on-surface hover:border-light-outline';
const COPY = {
  1: {
    title: 'How IntentLock works',
    sub: 'State what you are here to do, and IntentLock keeps your tabs aligned with that goal.',
    tip: 'Everything runs locally in Chrome unless you add a cloud AI provider in Settings.',
    btn: 'Continue',
  },
  2: {
    title: 'Set your first intent',
    sub: 'Give IntentLock a starting anchor and focus budget.',
    tip: 'You can change your intent and focus budget at the start of any session.',
    btn: 'Continue',
  },
  3: {
    title: 'Pick your work mode',
    sub: 'IntentLock reads the kind of work from each intent. This is what it uses when an intent does not say.',
    tip: 'You can change your work mode anytime in Settings.',
    btn: 'Continue',
  },
  4: {
    title: 'Calibrate lock strength',
    sub: 'Choose how firmly IntentLock intervenes when you drift off-intent.',
    tip: 'You can change lock strength anytime in Settings. Balanced gives a 30s HUD warning before locking. Sites you block lock at once.',
    btn: 'Save & continue',
  },
  5: {
    title: 'Calibration ready',
    sub: 'Your local rules are armed. Start your first focus session.',
    tip: 'Pin the IntentLock icon in your Chrome toolbar for one-click session control.',
    btn: 'Start first session',
  },
};
const PILL_ON = ['border-2', 'border-light-outline', 'bg-light-surface-container-low', 'text-light-on-surface'];
const PILL_OFF = ['border', 'border-light-outline-variant', 'text-light-on-surface-variant'];
const CARD_ON = ['border-2', 'border-light-outline', 'bg-light-surface-container-low'];
const CARD_OFF = ['border', 'border-light-outline-variant'];
const TAB_ON = ['border-light-outline', 'bg-light-surface-container-low', 'text-light-on-surface'];
const TAB_OFF = ['border-light-outline-variant', 'text-light-on-surface-variant'];

function swap(el, active, on, off) {
  el.classList.remove(...(active ? off : on));
  el.classList.add(...(active ? on : off));
}

// A preview of the lock. It only changes this dialog: no message is sent and nothing is stored.
function bindRehearsal(root, intentInput) {
  const dialog = root.querySelector('#lock-rehearsal');
  const why = root.querySelector('#why-input');
  const related = root.querySelector('#allow-session-check');
  const continueBtn = root.querySelector('#continue-btn');
  const form = root.querySelector('#lock-form');
  const resolution = root.querySelector('#resolution-panel');
  const dot = root.querySelector('#lock-status-dot');

  function sync() {
    continueBtn.disabled = why.value.trim().length < 3;
    continueBtn.querySelector('span').textContent = related.checked ? 'Allow for session' : 'Continue 5 min';
  }

  function reset() {
    why.value = '';
    related.checked = false;
    sync();
    form.classList.remove('hidden');
    resolution.classList.add('hidden');
    setText(root, '#lock-status-text', 'Drift detected');
    dot.classList.add('bg-signal', 'signal-pulse');
    dot.classList.remove('bg-dark-primary');
  }

  function resolve(status, message) {
    form.classList.add('hidden');
    resolution.classList.remove('hidden');
    setText(root, '#lock-status-text', status);
    setText(root, '#resolution-msg', message);
    dot.classList.remove('bg-signal', 'signal-pulse');
    dot.classList.add('bg-dark-primary');
    root.querySelector('#rehearsal-done-btn').focus();
  }

  why.addEventListener('input', sync);
  related.addEventListener('change', sync);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (continueBtn.disabled) return;
    if (related.checked) resolve('Allowed for session', 'In a real session, this site would stay open until the session ends.');
    else resolve('5 min pass', 'In a real session, this site would open for 5 minutes. Then IntentLock checks it again.');
  });
  root.querySelector('#close-tab-btn').addEventListener('click', () => {
    resolve('Tab closed', 'In a real session, the distracting tab would close and you would be back on your intent.');
  });
  root.querySelector('#end-session-btn').addEventListener('click', () => {
    resolve('Session ended', 'In a real session, IntentLock asks you to confirm, then ends the session and saves its summary to History.');
  });
  root.querySelector('#reset-lock-btn').addEventListener('click', () => { reset(); why.focus(); });
  root.querySelector('#rehearse-btn').addEventListener('click', () => {
    reset();
    setText(root, '#lock-intent', intentInput.value.trim() || 'The intent you set appears here');
    openDialog(dialog);
    const stage = root.querySelector('#rehearsal-stage');
    if (!stage.querySelector('.dither-gravity')) {
      const field = document.createElement('div');
      field.className = 'dither-gravity absolute inset-0 pointer-events-none';
      field.setAttribute('data-dither-spacing', '16');
      field.setAttribute('aria-hidden', 'true');
      stage.appendChild(field);
      globalThis.IntentLock.dither.initGravityField(field, { isDark: () => true });
    }
  });
}

async function showShortcut(root) {
  const commands = await chrome.commands?.getAll?.().catch(() => []) || [];
  const popup = commands.find((c) => c.name === '_execute_action' && c.shortcut);
  const toggle = commands.find((c) => c.name === 'toggle-session' && c.shortcut);
  const found = popup || toggle;
  if (!found) return;
  setText(root, '#shortcut-what', popup ? 'Open quick popup anytime' : 'Start or end a session anytime');
  setText(root, '#shortcut-key', found.shortcut);
  root.querySelector('#shortcut-row').hidden = false;
}

export function showOnboardingWizard(container, { showNewSessionForm, isDeletionInProgress }) {
  const root = cloneTemplate('view-onboarding');
  const intentInput = root.querySelector('#onboard-intent-input');
  const nextBtn = root.querySelector('#step-next-btn');
  const finishBtn = root.querySelector('#step-finish-btn');
  const skipBtn = root.querySelector('#skip-setup-btn');
  const errorBox = root.querySelector('#setup-error');
  const tabs = root.querySelectorAll('.step-tab');
  const pills = root.querySelectorAll('.budget-pill');
  let currentStep = 1;
  let budget = 45;
  let strictness = DEFAULT_STRICTNESS;
  let savedChoice = null;
  let saving = false;

  // The rules are tuned to a kind of work: the one picked, else the one read from the intent.
  let pickedMode = null;
  const category = () => pickedMode || classifyIntentCategory(intentInput.value).categoryId || DEFAULT_CATEGORY;

  const modes = root.querySelector('#work-modes');
  const modeButtons = INTENT_CATEGORIES.map(({ id, label }) => {
    const button = document.createElement('button');
    button.setAttribute('type', 'button');
    button.setAttribute('data-mode', id);
    button.textContent = label;
    button.addEventListener('click', () => { pickedMode = id; drawModes(); });
    modes.appendChild(button);
    return button;
  });
  function drawModes() {
    const chosen = category();
    modeButtons.forEach((button) => {
      const on = button.getAttribute('data-mode') === chosen;
      button.setAttribute('aria-pressed', String(on));
      button.className = `${MODE_BASE} ${on ? MODE_ON : MODE_OFF}`;
    });
  }

  function showError(message) {
    setText(root, '#setup-error-text', message);
    errorBox.hidden = !message;
  }

  function renderStep(step) {
    currentStep = step;
    showError('');
    setText(root, '#setup-step-label', `Setup · ${step} of ${STEPS}`);
    setText(root, '#step-heading', COPY[step].title);
    setText(root, '#step-sub', COPY[step].sub);
    setText(root, '#step-tooltip', COPY[step].tip);
    setText(root, '#step-next-label', COPY[step].btn);
    for (let i = 1; i <= STEPS; i += 1) {
      root.querySelector(`#step-panel-${i}`).classList.toggle('hidden', i !== step);
      const node = root.querySelector(`#svg-node-${i}`);
      node.setAttribute('r', step === i ? '8' : '6');
      node.setAttribute('stroke-width', step === i ? '1.5' : '1');
      node.classList.toggle('is-reached', step >= i);
      node.classList.toggle('is-done', step > i);
      if (i === STEPS) break;
      const line = root.querySelector(`#svg-line-${i}${i + 1}`);
      line.classList.toggle('is-reached', step > i);
      if (step > i) line.removeAttribute('stroke-dasharray');
      else line.setAttribute('stroke-dasharray', '3 3');
    }
    root.querySelector('#svg-pulse').setAttribute('cx', String(PULSE_X[step]));
    tabs.forEach((tab) => {
      const active = Number(tab.getAttribute('data-step-tab')) === step;
      tab.setAttribute('aria-selected', String(active));
      tab.setAttribute('tabindex', active ? '0' : '-1');
      swap(tab, active, TAB_ON, TAB_OFF);
    });
    drawModes();
    if (step === STEPS) {
      setText(root, '#summary-mode', INTENT_CATEGORIES.find((entry) => entry.id === category()).label);
      setText(root, '#summary-intent', intentInput.value.trim() || 'Set when you start');
      setText(root, '#summary-budget', `${budget} min`);
      setText(root, '#summary-strength', STRENGTH_LABELS[strictness]);
    }
    nextBtn.classList.toggle('hidden', step === STEPS);
    finishBtn.classList.toggle('hidden', step !== STEPS);
  }

  // Resolves only when the policy is in storage, so "ready" is never shown for rules that were not saved.
  function save(choice, button, labelSelector, onSaved) {
    if (saving) return;
    const key = `${choice.category}|${choice.strictness}`;
    if (savedChoice === key) { onSaved(); return; }
    if (isDeletionInProgress()) {
      showError('Data deletion is in progress. Please try again afterward.');
      return;
    }
    const epoch = captureStorageEpoch();
    epoch.catch(() => {});
    const label = root.querySelector(labelSelector);
    const idle = label.textContent;
    const busy = (on) => {
      saving = on;
      nextBtn.disabled = on;
      skipBtn.disabled = on;
      button.disabled = on;
      label.textContent = on ? 'Saving…' : idle;
    };
    showError('');
    busy(true);
    mutateStorage('onboarding', choice, epoch).then(guardStorageContinuation(() => {
      savedChoice = key;
      busy(false);
      chrome.runtime.sendMessage({ type: 'CONFIG_UPDATED' }, () => { void chrome.runtime.lastError; });
      onSaved();
    }), (error) => {
      busy(false);
      showError(SAVE_FAILED);
    });
  }

  function goTo(step, focusTarget) {
    if (saving) return;
    const arrive = () => {
      renderStep(step);
      announce(`Step ${step} of ${STEPS}. ${COPY[step].title}`);
      if (focusTarget) focusTarget.focus();
      else if (step === STEPS) finishBtn.focus();
    };
    if (step === STEPS) save({ category: category(), strictness }, nextBtn, '#step-next-label', arrive);
    else arrive();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => goTo(index + 1, tab));
    tab.addEventListener('keydown', (event) => {
      const next = { ArrowRight: (index + 1) % STEPS, ArrowLeft: (index + STEPS - 1) % STEPS, Home: 0, End: STEPS - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      goTo(next + 1, tabs[next]);
    });
  });
  nextBtn.addEventListener('click', () => { if (currentStep < STEPS) goTo(currentStep + 1); });
  intentInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (!event.metaKey && !event.ctrlKey) nextBtn.click();
  });
  pills.forEach((pill) => {
    pill.addEventListener('click', () => {
      budget = Number(pill.getAttribute('data-budget'));
      pills.forEach((other) => {
        other.setAttribute('aria-pressed', String(other === pill));
        swap(other, other === pill, PILL_ON, PILL_OFF);
      });
    });
  });
  const cards = root.querySelectorAll('.strength-option');
  cards.forEach((card) => {
    const radio = card.querySelector('input');
    radio.addEventListener('change', () => {
      strictness = radio.value;
      cards.forEach((other) => swap(other, other === card, CARD_ON, CARD_OFF));
    });
  });
  skipBtn.addEventListener('click', () => {
    // Skipping keeps rules that were already saved here; otherwise it stores the standard ones.
    if (savedChoice) { if (!saving) showNewSessionForm(container); return; }
    save({ category: DEFAULT_CATEGORY, strictness: DEFAULT_STRICTNESS }, skipBtn, '#skip-setup-label', () => showNewSessionForm(container));
  });
  finishBtn.addEventListener('click', () => {
    showNewSessionForm(container, { intent: intentInput.value.trim(), timeBudget: budget });
  });
  bindRehearsal(root, intentInput);

  container.textContent = '';
  container.appendChild(root);
  renderStep(1);
  void showShortcut(root);
  initDither(root);
}
