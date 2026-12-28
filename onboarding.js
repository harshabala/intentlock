import { captureStorageEpoch, mutateStorage, guardStorageContinuation } from './storage-client.js';
import {
  INTENT_CATEGORIES,
  buildDefaultPolicy,
} from './heuristic-policy.js';
import { createLine, icon, iconButton, setLabel, showScreen } from './ui.js';

export function showOnboardingWizard(container, { showNewSessionForm, isDeletionInProgress }) {
  function openStep(title, text) {
    container.textContent = '';
    container.setAttribute('data-screen', 'onboarding');
    const header = document.createElement('header');
    header.className = 'above-line';
    const h1 = document.createElement('h1');
    h1.className = 'step-title';
    h1.textContent = title;
    header.appendChild(h1);
    const desc = document.createElement('p');
    desc.className = 'step-text';
    desc.textContent = text;
    container.append(header, createLine({ fill: 1 }), desc);
  }

  function showStep1() {
    openStep(
      'Declare your intent.',
      'Declare an intent before you browse. If you drift, IntentLock locks the page until you reflect or leave.',
    );
    const nextBtn = iconButton('Continue', 'arrow-right', 'primary-btn onboarding-btn');
    nextBtn.addEventListener('click', () => showScreen(showStep2));
    container.appendChild(nextBtn);
  }

  function showStep2() {
    openStep(
      'How hard should the lock be?',
      'Works on this device with no account. You can add optional AI later in Settings.',
    );

    // Intent category selector
    const categoryGroup = document.createElement('div');
    categoryGroup.className = 'input-group onboarding-input-group';
    const categoryLabel = document.createElement('label');
    categoryLabel.setAttribute('for', 'onboarding-category');
    categoryLabel.textContent = 'What kind of work is this usually?';
    const categorySelect = document.createElement('select');
    categorySelect.id='onboarding-category';
    INTENT_CATEGORIES.forEach(cat => {
      const option = document.createElement('option');
      option.value = cat.id;
      option.textContent = cat.label;
      if (cat.id === 'deep_work') option.selected = true;
      categorySelect.appendChild(option);
    });
    categoryGroup.append(categoryLabel, categorySelect);
    container.appendChild(categoryGroup);

    // Each choice names what it locks, so all three stay in view instead of behind a menu.
    let strictness = 'balanced';
    const strictnessGroup = document.createElement('fieldset');
    strictnessGroup.id='onboarding-strictness';
    strictnessGroup.className = 'choices';
    const strictnessLegend = document.createElement('legend');
    strictnessLegend.textContent = 'How often should it lock?';
    strictnessGroup.appendChild(strictnessLegend);
    [
      { value: 'relaxed', text: 'Relaxed — only lock short video' },
      { value: 'balanced', text: 'Balanced — lock social, short video, streaming' },
      { value: 'strict', text: 'Strict — lock social, video, gaming, forums' },
    ].forEach(({ value, text }) => {
      const row = document.createElement('label');
      row.className = 'choice';
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'strictness';
      radio.value = value;
      radio.checked = value === strictness;
      radio.addEventListener('change', () => { strictness = value; });
      const [name, detail] = text.split(' — ');
      const nameEl = document.createElement('span');
      nameEl.className = 'choice-name';
      nameEl.textContent = name;
      const detailEl = document.createElement('span');
      detailEl.className = 'choice-detail';
      detailEl.textContent = `${detail[0].toUpperCase()}${detail.slice(1)}`;
      row.append(radio, nameEl, detailEl, icon('check'));
      strictnessGroup.appendChild(row);
    });
    container.appendChild(strictnessGroup);

    const statusEl = document.createElement('p');
    statusEl.className = 'onboarding-status hidden';
    statusEl.setAttribute('role', 'alert');
    statusEl.setAttribute('aria-live', 'polite');
    container.appendChild(statusEl);

    const saveBtn = iconButton('Save and continue', 'arrow-right', 'primary-btn onboarding-lock-btn');
    saveBtn.addEventListener('click', () => {
      const epoch = captureStorageEpoch();
      epoch.catch(() => {});
      const policy = buildDefaultPolicy(categorySelect.value, strictness);
      policy.setupCompleted = true;
      saveBtn.disabled = true;
      setLabel(saveBtn, 'Saving...');
      if (isDeletionInProgress()) {
        saveBtn.disabled = false;
        setLabel(saveBtn, 'Save and continue');
        return;
      }
      mutateStorage('onboarding', { category: categorySelect.value, strictness: strictness }, epoch).then(guardStorageContinuation(() => {
        chrome.runtime.sendMessage({ type: 'CONFIG_UPDATED' }, () => { void chrome.runtime.lastError; });
        showScreen(showLockRehearsal);
      }), error => {
        statusEl.textContent = error.message;
        statusEl.classList.remove('hidden');
        saveBtn.disabled = false;
        setLabel(saveBtn, 'Save and continue');
      });
    });

    container.appendChild(saveBtn);
    categorySelect.focus();
  }

  function showLockRehearsal() {
    openStep('This is the lock.', 'When you drift, the page looks like this. Write why to continue, or leave.');

    // A small page the real lock closes over: two black panels meet at the line.
    const card = document.createElement('div');
    card.className = 'lock-rehearsal rehearsal-lock lock-surface';
    for (const side of ['rehearsal-page', 'shutter shutter-top', 'shutter shutter-bottom']) {
      const part = document.createElement('div');
      part.className = side;
      part.setAttribute('aria-hidden', 'true');
      card.appendChild(part);
    }
    const lock = document.createElement('div');
    lock.className = 'rehearsal-content';
    const lockHeading = document.createElement('h2');
    lockHeading.textContent = 'You are drifting from your intent.';

    const actions = document.createElement('div');
    actions.className = 'lock-rehearsal-actions';
    const gotIt = iconButton('Got it', 'check', 'primary-btn btn--primary');
    gotIt.addEventListener('click', () => showScreen(() => showNewSessionForm(container)));
    const continueBtn = document.createElement('button');
    continueBtn.type = 'button';
    continueBtn.className = 'override-btn btn--ghost';
    continueBtn.textContent = 'Continue anyway';
    continueBtn.disabled = true;
    actions.append(gotIt, continueBtn);

    lock.append(lockHeading, createLine({ fill: 1 }), actions);
    card.appendChild(lock);
    container.appendChild(card);
    gotIt.focus({ preventScroll: true });
  }

  showStep1();
}
