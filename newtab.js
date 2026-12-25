import './theme.js';
import { mergePolicyWithIntent, INTENT_CATEGORIES } from './heuristic-policy.js';
import { getProvider, providerRequiresApiKey } from './providers.js';
import { logError, ERROR_TYPES } from './error-log.js';
import { sanitizeSessionHistory } from './privacy-utils.js';
import {
  ON_INTENT_METHOD_COPY,
  PRIVACY_COPY,
  activeElapsedMs,
  isSessionPaused,
} from './session-metrics.js';
import { initializeStorageClient, captureStorageEpoch, sendStorageAction, guardStorageContinuation } from './storage-client.js';
import { showOnboardingWizard } from './onboarding.js';
import { cancelPendingScreen, createLine, drawLine, icon, iconButton, setLabel, showScreen, statement, statementSize } from './ui.js';
import { createRuler } from './ruler.js';

let dataDeletionInProgress = false;
let privacyRevision = 0;
let cachedHeuristicPolicy = null;

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'DATA_DELETION_STARTED') {
    dataDeletionInProgress = true;
    privacyRevision++;
    cachedHeuristicPolicy = null;
  }
  if (message?.type === 'DATA_DELETED') {
    dataDeletionInProgress = false;
    privacyRevision++;
    cachedHeuristicPolicy = null;
  }
});

function sanitizeStoredHistory(rawHistory) {
  const raw = Array.isArray(rawHistory) ? rawHistory : [];
  const sanitized = sanitizeSessionHistory(raw);
  return sanitized;
}

document.addEventListener('DOMContentLoaded', async () => {
  try { await initializeStorageClient(); }
  catch (error) {
    const status = document.createElement('p');
    status.setAttribute('role', 'alert');
    status.textContent = error.message;
    document.body.appendChild(status);
    return;
  }
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function setFieldError(field, message, hintId) {
    let errorEl = field._errorEl;
    if (!errorEl) {
      errorEl = document.createElement('p');
      errorEl.className = 'field-error';
      errorEl.id = `${field.id}-error`;
      errorEl.setAttribute('role', 'alert');
      field.parentNode.appendChild(errorEl);
      field._errorEl = errorEl;
    }
    errorEl.textContent = message;
    field.setAttribute('aria-invalid', 'true');
    const describedBy = [hintId, errorEl.id].filter(Boolean).join(' ');
    field.setAttribute('aria-describedby', describedBy);
    field.focus();
  }

  function clearFieldError(field, hintId) {
    if (field._errorEl) {
      field._errorEl.textContent = '';
    }
    field.removeAttribute('aria-invalid');
    if (hintId) {
      field.setAttribute('aria-describedby', hintId);
    } else {
      field.removeAttribute('aria-describedby');
    }
  }

  function closeOverlay(overlay, callback) {
    let done = false;
    function finish() {
      if (done) return;
      done = true;
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (callback) callback();
    }
    if (reducedMotion) {
      finish();
      return;
    }
    overlay.classList.add('closing');
    overlay.addEventListener('transitionend', function handler(e) {
      if (e.target !== overlay) return;
      overlay.removeEventListener('transitionend', handler);
      finish();
    });
    // Fallback in case transitionend doesn't fire
    setTimeout(finish, 180);
  }

  function setupModalDialog({ overlay, dialog, heading, trigger }) {
    const previousFocus = trigger || document.activeElement;
    const headingId = `modal-title-${crypto.randomUUID()}`;
    heading.id = headingId;
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', headingId);

    requestAnimationFrame(() => {
      overlay.classList.add('is-open');
    });


    const FOCUSABLE_SELECTOR =
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

    function getFocusableElements() {
      return Array.from(dialog.querySelectorAll(FOCUSABLE_SELECTOR))
        .filter((el) => el.offsetParent !== null || el === document.activeElement);
    }

    function restoreFocus() {
      if (previousFocus && typeof previousFocus.focus === 'function') {
        previousFocus.focus();
      }
    }

    function handleKeydown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModal();
        return;
      }
      if (e.key !== 'Tab') return;

      const focusable = getFocusableElements();
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    function teardown() {
      document.removeEventListener('keydown', handleKeydown);
    }

    function closeModal(callback) {
      teardown();
      closeOverlay(overlay, () => {
        restoreFocus();
        if (callback) callback();
      });
    }

    document.addEventListener('keydown', handleKeydown);

    const focusable = getFocusableElements();
    if (focusable.length > 0) {
      focusable[0].focus();
    } else {
      dialog.setAttribute('tabindex', '-1');
      dialog.focus();
    }

    return { closeModal };
  }

  let timerInterval = null;
  let shownSession = null;

  function stopTimer() {
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = null;
    shownSession = null;
  }

  function createNav() {
    const nav = document.createElement('nav');
    nav.className = 'quiet-nav';
    nav.setAttribute('aria-label', 'IntentLock');
    for (const [label, iconName, href] of [
      ['History', 'clock-counter-clockwise', 'history.html'],
      ['This week', 'chart-line', 'analytics.html'],
      ['Settings', 'gear-six', 'options.html'],
    ]) {
      const link = document.createElement('a');
      link.href = href;
      link.className = 'quiet-link';
      const text = document.createElement('span');
      text.textContent = label;
      link.append(icon(iconName), text);
      nav.appendChild(link);
    }
    const shortcutsBtn = iconButton('Shortcuts', 'keyboard', 'quiet-link shortcuts-btn');
    shortcutsBtn.setAttribute('aria-label', 'Keyboard shortcuts');
    shortcutsBtn.addEventListener('click', (e) => showShortcutsModal(e.currentTarget));
    nav.appendChild(shortcutsBtn);
    return nav;
  }

  const wantReport = new URLSearchParams(location.search).get('report') === 'last';

  const initialRevision = privacyRevision;
  chrome.storage.local.get(['activeSession', 'hasSeenOnboarding', 'sessionHistory', 'heuristicPolicy'], (result) => {
    if (dataDeletionInProgress || initialRevision !== privacyRevision) return;
    cachedHeuristicPolicy = result.heuristicPolicy || null;
    const container = document.querySelector('.lock-container');
    if (result.activeSession && result.activeSession.isActive) {
      showActiveState(result.activeSession);
      return;
    }
    if (wantReport) {
      const history = sanitizeStoredHistory(result.sessionHistory);
      const last = history.length > 0 ? history[history.length - 1] : null;
      if (last) {
        showSummary(container, last);
        return;
      }
    }
    if (!result.hasSeenOnboarding) {
      showOnboardingWizard(container, {
        showNewSessionForm,
        isDeletionInProgress: () => dataDeletionInProgress,
      });
    } else {
      showNewSessionForm(container);
    }
  });

  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === 'DATA_DELETION_STARTED' || message?.type === 'DATA_DELETED') {
      stopTimer();
      document.querySelectorAll('.confirm-overlay').forEach(el => el.remove());
      showNewSessionForm(document.querySelector('.lock-container'));
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (dataDeletionInProgress) return;
    if (areaName === 'local' && Object.prototype.hasOwnProperty.call(changes, 'heuristicPolicy')) {
      cachedHeuristicPolicy = changes.heuristicPolicy.newValue || null;
    }
    if (areaName === 'local' && changes.activeSession) {
      const session = changes.activeSession.newValue;
      if (session && session.isActive) {
        showActiveState(session);
      } else {
        stopTimer();
        document.querySelectorAll('.confirm-overlay').forEach(el => el.remove());
        
        const oldSession = changes.activeSession.oldValue;
        if (oldSession && oldSession.isActive) {
          const revision = privacyRevision;
          chrome.storage.local.get(['sessionHistory'], (result) => {
            if (dataDeletionInProgress || revision !== privacyRevision) return;
            const history = sanitizeStoredHistory(result.sessionHistory);
            const lastSession = history.find(h => h.id === oldSession.id);
            if (lastSession) {
              const endedSession = {
                ...oldSession,
                isActive: false,
                endTime: lastSession.endTime || Date.now()
              };
              showSummary(document.querySelector('.lock-container'), endedSession);
            } else {
              showNewSessionForm(document.querySelector('.lock-container'));
            }
          });
        } else {
          showNewSessionForm(document.querySelector('.lock-container'));
        }
      }
    }
  });

  // ── Live session timer ──────────────────────────────────────────────


  function formatTime(ms) {
    const totalSeconds = Math.floor(ms / 1000);
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function createTimer(session, parent, line) {
    const timerEl = document.createElement('div');
    timerEl.className = 'session-timer';

    const timeLabel = document.createElement('span');
    timeLabel.className = 'timer-label';

    const timeValue = document.createElement('span');
    timeValue.className = 'timer-value';

    timerEl.append(timeValue, timeLabel);
    parent.appendChild(timerEl);

    function getElapsed() {
      return activeElapsedMs(session);
    }

    function tick() {
      const elapsed = getElapsed();
      timerEl.classList.toggle('timer-paused', isSessionPaused(session));
      if (isSessionPaused(session)) {
        timeLabel.textContent = session.timeBudget && elapsed < session.timeBudget * 60000 ? 'left, paused' : 'paused';
        timeValue.textContent = formatTime(session.timeBudget
          ? Math.abs(session.timeBudget * 60000 - elapsed)
          : elapsed);
        drawLine(line, { fill: session.timeBudget ? 1 - elapsed / (session.timeBudget * 60000) : 1, state: 'paused' });
        return;
      }
      if (session.timeBudget) {
        const budgetMs = session.timeBudget * 60000;
        const remaining = budgetMs - elapsed;
        if (remaining > 0) {
          timeLabel.textContent = 'left';
          timeValue.textContent = formatTime(remaining);
          timerEl.classList.remove('timer-exceeded');
          drawLine(line, { fill: remaining / budgetMs });
        } else {
          timeLabel.textContent = 'over budget';
          timeValue.textContent = formatTime(Math.abs(remaining));
          timerEl.classList.add('timer-exceeded');
          drawLine(line, { hatch: 1, state: 'exceeded' });
        }
      } else {
        timeLabel.textContent = 'so far';
        timeValue.textContent = formatTime(elapsed);
        drawLine(line, { fill: 1 });
      }
    }

    tick();
    timerInterval = setInterval(tick, 1000);
    return timerEl;
  }

  // ── Active session state ────────────────────────────────────────────

  function showActiveState(session) {
    // The storage event and the worker's reply both report the same change. Draw it once.
    const key = `${session.id}:${isSessionPaused(session)}:${session.timeBudget || 0}`;
    if (timerInterval && shownSession === key) return;
    showScreen(() => renderActiveState(session, key));
  }

  function renderActiveState(session, key) {
    stopTimer();
    shownSession = key;
    const container = document.querySelector('.lock-container');
    container.textContent = '';
    container.setAttribute('data-screen', 'active');

    const line = createLine();
    const header = document.createElement('header');
    header.className = 'above-line';
    const kicker = document.createElement('h1');
    kicker.className = 'kicker';
    kicker.textContent = 'Locked in';
    header.append(kicker, statement(session.intent));
    container.append(header, line);

    const below = document.createElement('div');
    below.className = 'below-line';
    container.appendChild(below);
    createTimer(session, below, line);

    const nextStep = document.createElement('p');
    nextStep.className = 'next-step';
    nextStep.textContent = 'Use the address bar to go to your work. Drift locks the page.';
    const tryLock = document.createElement('button');
    tryLock.type = 'button';
    tryLock.className = 'text-btn try-lock-btn';
    tryLock.textContent = 'Try the lock';
    const tryLockStatus = document.createElement('p');
    tryLockStatus.className = 'try-lock-status hidden';
    tryLockStatus.setAttribute('role', 'alert');
    tryLockStatus.setAttribute('aria-live', 'polite');
    tryLock.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'TEST_INTERVENTION' }, (response) => {
        if (chrome.runtime.lastError) {
          tryLockStatus.textContent = chrome.runtime.lastError.message;
          tryLockStatus.classList.remove('hidden');
          return;
        }
        if (!response?.ok) {
          tryLockStatus.textContent = response?.error || 'Could not trigger intervention.';
          tryLockStatus.classList.remove('hidden');
          return;
        }
        tryLockStatus.textContent = '';
        tryLockStatus.classList.add('hidden');
      });
    });
    const actions = document.createElement('div');
    actions.className = 'session-actions';

    // Pausing stops the timer, the budget and dwell-based locks until resumed.
    const paused = isSessionPaused(session);
    const pauseBtn = iconButton(paused ? 'Resume timer' : 'Pause timer', paused ? 'play' : 'pause', 'btn--ghost pause-btn');
    const pauseStatus = document.createElement('p');
    pauseStatus.className = 'pause-status';
    pauseStatus.setAttribute('role', 'status');
    pauseStatus.textContent = paused ? 'Timer paused. Dwell locks and the time budget wait until you resume.' : '';
    pauseBtn.addEventListener('click', () => {
      if (dataDeletionInProgress || pauseBtn.disabled) return;
      const epoch = captureStorageEpoch();
      pauseBtn.disabled = true;
      sendStorageAction({ type: 'PAUSE_SESSION', sessionId: session.id, paused: !paused }, epoch)
        .then(guardStorageContinuation(response => {
          if (response.session?.isActive) showActiveState(response.session);
        }))
        .catch(error => {
          pauseBtn.disabled = false;
          pauseStatus.setAttribute('role', 'alert');
          pauseStatus.textContent = error.message;
        });
    });

    const btn = iconButton('End session', 'stop', 'complete-btn');
    btn.addEventListener('click', (e) => showConfirmEndDialog(container, session, e.currentTarget));
    actions.append(pauseBtn, btn);

    below.appendChild(actions);

    const note = document.createElement('div');
    note.className = 'session-note';
    note.append(pauseStatus, nextStep, tryLock, tryLockStatus);
    nextStep.hidden = paused;
    container.append(note, createNav());
  }

  // ── Confirmation dialog ─────────────────────────────────────────────

  function showConfirmEndDialog(container, session, trigger) {
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';

    const dialog = document.createElement('div');
    dialog.className = 'confirm-dialog';

    const h3 = document.createElement('h3');
    h3.textContent = 'End session?';

    const p = document.createElement('p');
    const elapsed = Math.round(activeElapsedMs(session) / 60000);
    const events = Array.isArray(session.events) ? session.events : [];
    const overrides = typeof session.overrideCount === 'number'
      ? session.overrideCount
      : events.filter(e => e?.actionType === 'OVERRIDE').length;
    p.textContent = `${elapsed} minutes. ${overrides} override${overrides !== 1 ? 's' : ''}. End this session?`;

    const actions = document.createElement('div');
    actions.className = 'confirm-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'complete-btn';
    cancelBtn.textContent = 'Cancel';

    const confirmBtn = document.createElement('button');
    confirmBtn.className = 'primary-btn';
    confirmBtn.textContent = 'End session';

    actions.append(cancelBtn, confirmBtn);
    dialog.append(h3, p, actions);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    const { closeModal } = setupModalDialog({ overlay, dialog, heading: h3, trigger });

    cancelBtn.addEventListener('click', () => closeModal());
    confirmBtn.addEventListener('click', () => closeModal(() => endSession(container, session)));
  }

  // ── Session summary ─────────────────────────────────────────────────

  function endSession(container, session) {
    const epoch = captureStorageEpoch();
    sendStorageAction({ type: 'END_ACTIVE_SESSION', sessionId: session.id }, epoch).then(guardStorageContinuation(response => {
      if (!response.session) throw new Error('The session could not be ended.');
      showSummary(container, response.session);
    })).catch(error => {
      const status = document.createElement('p');
      status.setAttribute('role', 'alert');
      status.textContent = error.message;
      container.appendChild(status);
    });
  }

  function showSummary(container, session) {
    stopTimer();
    showScreen(() => renderSummary(container, session));
  }

  function renderSummary(container, session) {
    container.textContent = '';
    container.setAttribute('data-screen', 'report');

    const events = Array.isArray(session.events) ? session.events : [];
    const storedOverrides = Array.isArray(session.overrides) ? session.overrides : [];
    const eventOverrides = events.filter(e => e?.actionType === 'OVERRIDE');
    const overrideRecords = storedOverrides.length > 0 ? storedOverrides : eventOverrides;
    const durationMin = Math.max(
      0,
      Math.round(((session.endTime || Date.now()) - (session.startTime || Date.now())) / 60000)
    );
    const ratio =
      typeof session.onIntentRatio === 'number'
        ? session.onIntentRatio
        : null;
    const activeMin = Math.round((session.activeMs || 0) / 60000);
    const alignedMin = Math.round((session.alignedActiveMs || 0) / 60000);
    const interventions =
      typeof session.interventionCount === 'number'
        ? session.interventionCount
        : 0;
    const overridesCount =
      typeof session.overrideCount === 'number'
        ? session.overrideCount
        : overrideRecords.length;

    const header = document.createElement('header');
    header.className = 'above-line';
    const h1 = document.createElement('h1');
    h1.className = 'kicker';
    h1.textContent = 'Session report';
    header.append(h1, statement(session.intent));

    // The line is the session: solid for time on the intent, hatched for drift.
    const line = ratio == null ? createLine() : createLine({ fill: ratio, hatch: 1 - ratio });
    container.append(header, line);

    const below = document.createElement('div');
    below.className = 'below-line report';
    const hero = document.createElement('div');
    hero.className = 'report-score';
    const heroValue = document.createElement('span');
    heroValue.className = 'timer-value';
    heroValue.textContent = ratio == null ? '—' : `${Math.round(ratio * 100)}%`;
    const heroLabel = document.createElement('span');
    heroLabel.className = 'timer-label';
    heroLabel.textContent = ratio == null ? 'Not enough activity data to score this session.' : 'on intent';
    hero.append(heroValue, heroLabel);
    below.appendChild(hero);

    const facts = [
      `${durationMin} min in total`,
      `${interventions} lock${interventions === 1 ? '' : 's'}`,
      `${overridesCount} override${overridesCount === 1 ? '' : 's'}`,
    ];
    if (ratio != null) facts.unshift(`${alignedMin} of ${activeMin} active min matched`);
    if (session.timeBudget) {
      const diff = durationMin - session.timeBudget;
      facts.push(diff <= 0 ? `${Math.abs(diff)} min under budget` : `${diff} min over budget`);
    }
    const stats = document.createElement('ul');
    stats.className = 'report-facts';
    facts.forEach((fact) => {
      const item = document.createElement('li');
      item.textContent = fact;
      stats.appendChild(item);
    });
    below.appendChild(stats);
    container.appendChild(below);

    // Where the time went: each site is a line in proportion to the longest one.
    const domains = Array.isArray(session.topDomains) ? session.topDomains : [];
    if (domains.length > 0) {
      const section = document.createElement('section');
      section.className = 'report-section';
      const title = document.createElement('h2');
      title.textContent = 'Where the time went';
      section.appendChild(title);
      const longest = Math.max(1, ...domains.map((d) => d.activeMs || 0));
      domains.forEach((d) => {
        const share = (d.activeMs || 0) / longest;
        const row = document.createElement('div');
        row.className = 'site-row';
        const name = document.createElement('span');
        name.className = 'site-name';
        name.textContent = d.hostname;
        const val = document.createElement('span');
        val.className = 'site-time';
        const mins = Math.max(1, Math.round((d.activeMs || 0) / 60000));
        val.textContent = `${mins} min${d.aligned ? '' : ', drift'}`;
        row.append(name, val, createLine(d.aligned ? { fill: share } : { hatch: share }));
        section.appendChild(row);
      });
      container.appendChild(section);
    }

    // Mark report viewed → activation metric
    if (session.id) {
      chrome.runtime.sendMessage({ type: 'REPORT_VIEWED', sessionId: session.id }, () => {
        void chrome.runtime.lastError;
      });
    }

    // Override reflections (if any) — prefer session.overrides after sanitization
    const reflections = overrideRecords.filter((o) => o.reflection);
    if (reflections.length > 0) {
      const reflSection = document.createElement('div');
      reflSection.className = 'report-section';
      const reflTitle = document.createElement('h2');
      reflTitle.textContent = 'Why you continued';
      reflSection.appendChild(reflTitle);

      reflections.forEach((o) => {
        const p = document.createElement('p');
        p.className = 'reflection-text';
        p.textContent = o.reflection;
        reflSection.appendChild(p);
      });
      container.appendChild(reflSection);
    }

    const actions = document.createElement('div');
    actions.className = 'session-actions';
    const skipBtn = iconButton('Start new session', 'plus', 'primary-btn');
    skipBtn.addEventListener('click', () => showScreen(() => showNewSessionForm(container)));
    const histLink = iconButton('View in history', 'clock-counter-clockwise', 'btn--ghost');
    histLink.addEventListener('click', () => {
      chrome.tabs.create({ url: chrome.runtime.getURL('history.html') });
    });
    actions.append(skipBtn, histLink);
    container.appendChild(actions);

    const how = document.createElement('details');
    how.className = 'how-counted';
    const summary = document.createElement('summary');
    summary.textContent = 'How this is counted';
    const method = document.createElement('p');
    method.textContent = ON_INTENT_METHOD_COPY;
    const privacy = document.createElement('p');
    privacy.textContent = PRIVACY_COPY;
    how.append(summary, method, privacy);
    container.append(how, createNav());
  }

  // ── New session form (post-session) ─────────────────────────────────

  function showNewSessionForm(container) {
    cancelPendingScreen(); // a deleted session must never be drawn after this form
    stopTimer();
    container.textContent = '';
    container.setAttribute('data-screen', 'declare');

    const form = document.createElement('form');
    form.id = 'intent-form';
    form.noValidate = true;

    const intentGroup = document.createElement('div');
    intentGroup.className = 'above-line';
    const h1 = document.createElement('h1');
    h1.className = 'kicker';
    const intentLabel = document.createElement('label');
    intentLabel.setAttribute('for', 'intent-input');
    intentLabel.textContent = 'What are you trying to achieve?';
    h1.appendChild(intentLabel);
    const intentInput = document.createElement('textarea');
    intentInput.id = 'intent-input';
    intentInput.className = 'intent-statement';
    intentInput.placeholder = 'Enter your task';
    intentInput.required = true;
    intentInput.autofocus = true;
    intentInput.maxLength = 250;
    intentInput.rows = 1;
    intentInput.setAttribute('data-size', 'l');
    intentInput.addEventListener('input', () => {
      intentInput.setAttribute('data-size', statementSize(intentInput.value));
      if (intentInput.getAttribute('aria-invalid')) clearFieldError(intentInput);
    });
    // The statement is one sentence, so Enter locks in rather than starting a second line.
    intentInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      form.requestSubmit();
    });
    intentGroup.append(h1, intentInput);

    const timeInput = document.createElement('input');
    const ruler = createRuler(timeInput);

    const below = document.createElement('div');
    below.className = 'below-line';
    const timeGroup = document.createElement('div');
    timeGroup.className = 'minutes-field';
    const timeLabel = document.createElement('label');
    timeLabel.setAttribute('for', 'time-budget');
    timeLabel.textContent = 'Minutes (optional)';
    timeInput.type = 'text';
    timeInput.inputMode = 'numeric';
    timeInput.pattern = '[0-9]*';
    timeInput.id = 'time-budget';
    timeInput.autocomplete = 'off';
    timeInput.placeholder = '–';
    timeInput.addEventListener('input', () => clearFieldError(timeInput));
    timeGroup.append(timeInput, timeLabel);

    const btn = iconButton('Lock in', 'lock-simple', 'primary-btn');
    btn.type = 'submit';
    btn.id = 'start-btn';
    below.append(timeGroup, btn);

    // Show the rules this session will actually use before it starts: the
    // same merged policy the worker enforces, the budget, and AI status.
    const rulesSummary = document.createElement('p');
    rulesSummary.id = 'effective-rules';
    rulesSummary.className = 'field-hint effective-rules';
    rulesSummary.setAttribute('aria-live', 'polite');
    let aiStatus = 'AI second opinion: off (local rules only).';
    const renderRules = () => {
      const policy = mergePolicyWithIntent(intentInput.value.trim(), cachedHeuristicPolicy);
      const category = INTENT_CATEGORIES.find(c => c.id === policy.intentCategoryId)?.label || 'General';
      const blocks = Array.isArray(policy.customBlockDomains) ? policy.customBlockDomains.length : 0;
      const allows = Array.isArray(policy.customAllowDomains) ? policy.customAllowDomains.length : 0;
      const rawBudget = timeInput.value.trim();
      const budget = /^[0-9]+$/.test(rawBudget) && Number(rawBudget) >= 1 && Number(rawBudget) <= 480
        ? `${Number(rawBudget)}-minute budget`
        : 'no time budget';
      rulesSummary.textContent = `Rules: ${category}, ${policy.strictness || 'balanced'} strictness; `
        + `${blocks} custom block${blocks === 1 ? '' : 's'}, ${allows} custom allow${allows === 1 ? '' : 's'}; `
        + `${budget}. ${aiStatus}`;
    };
    intentInput.addEventListener('input', renderRules);
    timeInput.addEventListener('input', renderRules);
    renderRules();
    const aiRevision = privacyRevision;
    chrome.storage.local.get(['llmProviderConfig'], (local) => {
      const provider = getProvider(local?.llmProviderConfig?.providerId);
      const finish = (hasKey) => {
        if (aiRevision !== privacyRevision || !provider) return;
        const needsKey = providerRequiresApiKey(provider.id, local.llmProviderConfig);
        aiStatus = needsKey && !hasKey
          ? `AI second opinion: off (${provider.label} key not saved in this browser session).`
          : `AI second opinion: ${provider.label}. Local rules still decide first.`;
        renderRules();
      };
      if (!provider) return;
      if (chrome.storage.session) chrome.storage.session.get(['llmApiKey'], (s) => finish(Boolean(s?.llmApiKey)));
      else finish(false);
    });

    // The rules stay in the DOM for the existing assertion. They are not a setup wall before Lock in.
    rulesSummary.hidden = true;
    rulesSummary.setAttribute('aria-hidden', 'true');
    rulesSummary.removeAttribute('aria-live');
    form.append(intentGroup, ruler, below, rulesSummary);
    container.appendChild(form);

    container.appendChild(createNav());

    bindForm();
  }

  // ── Keyboard shortcuts modal ─────────────────────────────────────────

  function showShortcutsModal(trigger) {
    const modal = document.createElement('div');
    modal.className = 'shortcuts-modal';

    const content = document.createElement('div');
    content.className = 'shortcuts-content';

    const h3 = document.createElement('h3');
    h3.textContent = 'Keyboard shortcuts';
    content.appendChild(h3);

    const platform = navigator.userAgentData?.platform || navigator.platform || '';
    const modKey = /mac|iphone|ipad|ipod/i.test(platform) ? '⌘' : 'Ctrl';
    const shortcuts = [
      { keys: [modKey, 'Shift', 'L'], desc: 'Start/End session' },
      { keys: ['Tab'], desc: 'Next field' },
      { keys: ['Enter'], desc: 'Lock in' },
      { keys: ['Esc'], desc: 'Close this window' }
    ];

    shortcuts.forEach(shortcut => {
      const row = document.createElement('div');
      row.className = 'shortcut-row';

      const keys = document.createElement('div');
      keys.className = 'shortcut-keys';
      shortcut.keys.forEach(key => {
        const kbd = document.createElement('span');
        kbd.className = 'shortcut-key';
        kbd.textContent = key;
        keys.appendChild(kbd);
      });

      const desc = document.createElement('span');
      desc.className = 'shortcut-desc';
      desc.textContent = shortcut.desc;

      row.append(keys, desc);
      content.appendChild(row);
    });

    const closeBtn = document.createElement('button');
    closeBtn.className = 'complete-btn';
    closeBtn.textContent = 'Close';
    content.appendChild(closeBtn);

    modal.appendChild(content);
    document.body.appendChild(modal);

    const { closeModal } = setupModalDialog({ overlay: modal, dialog: content, heading: h3, trigger });

    closeBtn.addEventListener('click', () => closeModal());

    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
  }

  // ── Form binding ────────────────────────────────────────────────────

  function bindForm() {
    const form = document.getElementById('intent-form');
    if (!form) return;

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const epoch = captureStorageEpoch();
      epoch.catch(() => {});
      const intentInput = document.getElementById('intent-input');
      const timeBudgetInput = document.getElementById('time-budget');
      const startBtn = document.getElementById('start-btn');
      const intent = intentInput.value.trim();
      // Whole minutes only: parseInt would silently read "12abc" as 12 and
      // "abc" as no budget at all.
      const rawBudget = timeBudgetInput.value.trim();
      const timeBudget = rawBudget === '' ? null : (/^[0-9]+$/.test(rawBudget) ? Number(rawBudget) : NaN);

      if (!intent) {
        setFieldError(intentInput, 'Please declare your intent.');
        return;
      }

      clearFieldError(timeBudgetInput);

      if (timeBudget !== null && !(Number.isInteger(timeBudget) && timeBudget >= 1 && timeBudget <= 480)) {
        const budgetError = 'Time budget must be whole minutes between 1 and 480, or blank.';
        setFieldError(timeBudgetInput, budgetError);
        timeBudgetInput.focus?.();
        logError({
          type: ERROR_TYPES.VALIDATION,
          message: budgetError,
          details: { value: timeBudgetInput.value.trim() },
          source: 'session_start',
        });
        return;
      }

      startBtn.disabled = true;
      setLabel(startBtn, 'Starting session…');

      const sessionData = {
        id: crypto.randomUUID(),
        intent: intent,
        startTime: Date.now(),
        timeBudget,
        isActive: true,
        events: [],
        plan: []
      };

      if (typeof mergePolicyWithIntent === 'function') {
        sessionData.heuristicPolicy = mergePolicyWithIntent(intent, cachedHeuristicPolicy);
      }

      const startSession = () => {
        if (dataDeletionInProgress) {
          setFieldError(intentInput, 'Data deletion is in progress. Please try again afterward.');
          startBtn.disabled = false;
          setLabel(startBtn, 'Lock in');
          return;
        }
        sendStorageAction({ type: 'SESSION_STARTED', session: sessionData }, epoch).then(guardStorageContinuation(() => {
          showActiveState(sessionData);
        }), error => {
          setFieldError(intentInput, error.message);
          startBtn.disabled = false;
          setLabel(startBtn, 'Lock in');
        });
      };

      startSession();
    });
  }
});
