// popup.js — the 380px toolbar popup: the running session at a glance, pause and end, and links to the full pages.
import './theme.js';
import { initializeStorageClient, captureStorageEpoch, sendStorageAction, guardStorageContinuation } from './storage-client.js';
import { sanitizeSessionHistory } from './privacy-utils.js';
import { activeElapsedMs, isSessionPaused } from './session-metrics.js';
import { announce, formatClock, installPage, setDisclosure } from './ui.js';
import { isWaiting, lockedHost } from './views/session-parts.js';

const CIRCUMFERENCE = 427.26;
const VERDICTS = { aligned: 'Aligned', uncertain: 'Uncertain', drift: 'Drift', blocked: 'Blocked' };
const KEYS = ['activeSession', 'sessionHistory', 'llmBackoffUntil', 'llmBackoffKind', 'trackingEnabled', 'privacyMutationState', 'interventionStates'];

const el = (id) => document.getElementById(id);

let dataDeletionInProgress = false;
let privacyRevision = 0;
let current = null; // the running session, or null
let trackingOff = false;
let waiting = false;
let justEnded = false;
let busy = false;

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== 'DATA_DELETION_STARTED' && message?.type !== 'DATA_DELETED') return;
  privacyRevision++;
  dataDeletionInProgress = message.type === 'DATA_DELETION_STARTED';
  justEnded = false;
  busy = false;
  if (el('popup')) renderIdle([]);
});

function setText(id, text) {
  el(id).textContent = text;
}

// An empty readout is not shown at all.
function setReadout(id, text) {
  setText(id, text || '');
  el(id).hidden = !text;
}

function setStatus(text, dot, border = 'border-light-outline-variant') {
  setText('popup-status-text', text);
  el('popup-status-dot').className = `${dot} inline-block w-2 h-2 rounded-none`;
  for (const name of ['border-light-outline-variant', 'border-light-outline', 'border-signal']) el('popup-status-badge').classList.toggle(name, name === border);
}

// A strip with a dot keeps its mark, so only its sentence is replaced.
function setStrip(id, text) {
  el(id).querySelector('p').textContent = text || '';
  el(id).hidden = !text;
}

function setExplain(explain) {
  el('popup-explain').hidden = !explain;
  if (!explain) return;
  el('popup-explain-icon').className = `ph ${explain.icon} text-[16px] text-light-on-surface shrink-0`;
  setText('popup-explain-title', explain.title);
  setText('popup-explain-copy', explain.copy);
}

function setIntent(label, text) {
  setText('popup-intent-label', label);
  setText('popup-intent-title', text);
  el('popup-intent-title').title = text;
}

function setTelemetry(host, vec) {
  setReadout('popup-host-readout', host);
  setReadout('popup-vec-readout', vec);
  el('popup-telemetry').hidden = !host && !vec;
}

function setTimer(label, clock, note, ratio, over = false, locked = false) {
  setText('popup-timer-label', label);
  setText('popup-timer', clock);
  // An hour or more needs seven characters inside the same 104px disc.
  el('popup-timer').classList.toggle('text-[30px]', clock.length <= 5);
  el('popup-timer').classList.toggle('text-[22px]', clock.length > 5);
  setReadout('popup-elapsed-pct', note);
  el('popup-progress-arc').setAttribute('stroke-dashoffset', (CIRCUMFERENCE * (1 - ratio)).toFixed(2));
  el('popup-progress-arc').setAttribute('data-over', String(over));
  el('popup-progress-arc').setAttribute('data-waiting', String(locked));
}

// Chrome already animates the popup open; a second entrance only makes it feel late.
function showPopup() {
  el('popup').hidden = false;
}

function showError(message) {
  setStrip('popup-error', message);
  if (message) setStrip('popup-notice', null);
}

function hostOf(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return /^https?:$/.test(protocol) ? hostname.replace(/^www\./, '').toLowerCase() : null;
  } catch {
    return null;
  }
}

async function activeTabHost() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return hostOf(tab?.url);
  } catch {
    return null;
  }
}

// ── The running session ───────────────────────────────────────────────

function renderTimer() {
  if (!current) return;
  const elapsed = activeElapsedMs(current);
  const budget = current.timeBudget * 60000;
  const held = waiting ? 'Waiting' : isSessionPaused(current) ? 'On hold' : null;
  if (!(budget > 0)) {
    setTimer(held || 'Elapsed', formatClock(elapsed), 'NO BUDGET', 0);
    return;
  }
  const note = `${Math.round((elapsed / budget) * 100)}% ELAPSED`;
  if (elapsed >= budget) setTimer('Over by', formatClock(elapsed - budget), note, 1, true);
  else setTimer(held || 'Remaining', formatClock(budget - elapsed), note, elapsed / budget, waiting);
}

// The last check describes one site, so it is shown only while that site is the active tab.
function checkFor(session, host) {
  const check = session.lastCheck;
  if (trackingOff || !host || check?.host !== host || !VERDICTS[check.verdict] || !Number.isFinite(check.score)) return null;
  return check;
}

function renderActive(session, host, locks) {
  current = session;
  const paused = isSessionPaused(session);
  waiting = isWaiting(session);
  const locked = waiting ? lockedHost(locks, session.id) || 'a page' : null;
  const check = waiting ? null : checkFor(session, host);
  el('popup-fui-core').setAttribute('data-fui-state', paused || waiting ? 'paused' : 'active');
  if (waiting) setStatus('Waiting', 'signal-pulse bg-signal', 'border-signal');
  else if (paused) setStatus('Paused', 'bg-light-primary', 'border-light-outline');
  else setStatus('Active', 'signal-pulse bg-signal');
  setIntent('01 // Intent', session.intent || '');
  let readout = check && `${VERDICTS[check.verdict]} · ${Math.round(check.score * 100)}%`;
  if (paused) readout = 'PAUSED · HOLD';
  setReadout('popup-align-readout', readout);
  setTelemetry(waiting ? locked : host, check && `VEC +${check.score.toFixed(2)}`);
  renderTimer();

  let explain = null;
  if (waiting) {
    explain = {
      icon: 'ph-lock-simple',
      title: `${session.timeBudget > 0 ? 'Budget' : 'Timer'} waiting · Page locked`,
      copy: `Timer stopped while ${locked} is locked in front. Resumes when you leave.`,
    };
  } else if (paused) {
    explain = { icon: 'ph-pause', title: 'Session paused · User hold', copy: 'Timer on hold. Sites you block stay locked while paused.' };
  }
  setExplain(explain);

  const filled = paused || waiting;
  const button = el('popup-pause-btn');
  for (const name of ['bg-light-primary', 'text-light-on-primary']) button.classList.toggle(name, filled);
  for (const name of ['bg-light-surface', 'text-light-on-surface', 'hover:bg-light-surface-container-low']) button.classList.toggle(name, !filled);
  el('popup-pause-icon').className = `ph ${waiting ? 'ph-arrow-u-up-left' : paused ? 'ph-play' : 'ph-pause'} text-[16px]`;
  setText('popup-pause-label', waiting ? 'Return' : paused ? 'Resume' : 'Pause');
  if (waiting && isOpen(button)) setDisclosure(button, false);
  el('popup-fullpage-btn').setAttribute('aria-label', paused ? 'Open paused session view' : 'Open full extension view');
  el('popup-actions').hidden = false;
  el('popup-ended-panel').hidden = true;
  showPopup();
}

// ── No session ────────────────────────────────────────────────────────

function endedAt(time) {
  if (!Number.isFinite(time)) return null;
  const date = new Date(time);
  return `ENDED ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function sessionMinutes(session) {
  const range = Math.round(((session.endTime || 0) - (session.startTime || 0)) / 60000);
  return range > 0 ? range : Math.max(0, Math.round((session.activeMs || 0) / 60000));
}

function renderIdle(history) {
  current = null;
  waiting = false;
  closeRows();
  setExplain(null);
  const last = history[history.length - 1];
  el('popup-fui-core').setAttribute('data-fui-state', 'idle');
  setStatus('Idle', 'bg-light-on-surface-variant');
  if (last) {
    const ratio = last.onIntentRatio;
    setIntent('01 // Last session', last.intent || '');
    setReadout('popup-align-readout', justEnded ? 'ENDED · SAVED'
      : typeof ratio === 'number' && `${Math.round(ratio * 100)}% on intent`);
    setTelemetry(`${sessionMinutes(last)} min`, endedAt(last.endTime));
  } else {
    setIntent('01 // Intent', 'No active session.');
    setReadout('popup-align-readout', null);
    setTelemetry(null, null);
  }
  setTimer('Idle', '--:--', 'READY', 0);
  setText('popup-idle-note', justEnded ? 'Session ended and saved to History.' : 'Declare an intent to start a session.');
  el('popup-fullpage-btn').setAttribute('aria-label', 'Open full extension view');
  el('popup-actions').hidden = true;
  el('popup-ended-panel').hidden = false;
  setStrip('popup-notice', null);
  showPopup();
}

// One notice at a time; a failed action has the strip above it to itself.
function renderNotice(backoffUntil, kind) {
  const minutesLeft = Math.ceil((backoffUntil - Date.now()) / 60000);
  let text = null;
  if (trackingOff) text = 'Tracking is turned off in Settings. Turn it on to monitor tabs.';
  else if (minutesLeft > 0) {
    const what = { unreachable: 'AI provider unreachable', slow: 'AI model too slow to answer' }[kind] || 'AI rate limit reached';
    text = kind === 'model_gone'
      ? 'Your AI model is no longer offered. Pick another in Settings. Built-in rules check pages until then.'
      : `${what}. Built-in rules check pages for ~${minutesLeft} min. Local lock still active.`;
  }
  setStrip('popup-notice', el('popup-error').hidden ? text : null);
}

function refresh() {
  const revision = privacyRevision;
  const activeHost = activeTabHost();
  chrome.storage.local.get(KEYS, async (result) => {
    const stale = () => dataDeletionInProgress || revision !== privacyRevision;
    if (stale() || result.privacyMutationState?.deleting) return;
    const session = result.activeSession;
    trackingOff = result.trackingEnabled === false;
    if (!session?.isActive) {
      const rawHistory = Array.isArray(result.sessionHistory) ? result.sessionHistory : [];
      renderIdle(sanitizeSessionHistory(rawHistory));
      renderNotice(Number(result.llmBackoffUntil) || 0, result.llmBackoffKind);
      return;
    }
    justEnded = false;
    const host = await activeHost;
    if (stale()) return;
    renderActive(session, host, result.interventionStates);
    renderNotice(Number(result.llmBackoffUntil) || 0, result.llmBackoffKind);
  });
}

// ── Pause, resume and end, each confirmed in place ────────────────────

const ROWS = [
  ['popup-pause-btn', 'popup-cancel-pause'],
  ['popup-end-btn', 'popup-cancel-end'],
];

function isOpen(trigger) {
  return trigger.getAttribute('aria-expanded') === 'true';
}

function closeRows() {
  for (const [id] of ROWS) if (isOpen(el(id))) setDisclosure(el(id), false);
}

function toggleRow(triggerId, cancelId) {
  const trigger = el(triggerId);
  const open = !isOpen(trigger);
  closeRows();
  if (!open) return;
  setDisclosure(trigger, true);
  el(cancelId).focus();
}

// Chrome closes the popup on Escape unless the page handles it, so an open confirmation takes it first.
function onEscape(event) {
  if (event.key !== 'Escape') return;
  const row = ROWS.find(([id]) => isOpen(el(id)));
  if (!row) return;
  event.preventDefault();
  event.stopPropagation();
  closeRows();
  el(row[0]).focus();
}

const FAILED = { PAUSE_SESSION: 'Could not change the timer.', END_ACTIVE_SESSION: 'Could not end the session.' };

function run(message, onDone) {
  if (dataDeletionInProgress || busy || !current) return;
  const epoch = captureStorageEpoch();
  busy = true;
  showError(null);
  sendStorageAction({ ...message, sessionId: current.id }, epoch).then(guardStorageContinuation((response) => {
    busy = false;
    onDone(response);
  })).catch((error) => {
    busy = false;
    closeRows();
    showError(`${FAILED[message.type]} ${error.message}`);
  });
}

function setPaused(paused) {
  run({ type: 'PAUSE_SESSION', paused }, () => {
    closeRows();
    el('popup-pause-btn').focus();
    announce(paused ? 'Session paused.' : 'Session resumed.');
    refresh();
  });
}

function endSession() {
  run({ type: 'END_ACTIVE_SESSION' }, (response) => {
    if (!response.session) throw new Error('The session could not be ended.');
    justEnded = true;
    renderIdle([response.session]);
    chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html?report=last') });
    window.close();
  });
}

function bind() {
  el('popup-pause-btn').addEventListener('click', () => {
    if (current && isWaiting(current)) {
      // Leaving the locked tab is what starts the clock again.
      chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html') });
      window.close();
    } else if (current && isSessionPaused(current)) setPaused(false);
    else toggleRow('popup-pause-btn', 'popup-cancel-pause');
  });
  el('popup-end-btn').addEventListener('click', () => toggleRow('popup-end-btn', 'popup-cancel-end'));
  for (const [triggerId, cancelId] of ROWS) {
    el(cancelId).addEventListener('click', () => {
      closeRows();
      el(triggerId).focus();
    });
  }
  el('popup-confirm-pause').addEventListener('click', () => setPaused(true));
  el('popup-confirm-end').addEventListener('click', endSession);
  document.addEventListener('keydown', onEscape, true);
}

document.addEventListener('DOMContentLoaded', async () => {
  installPage();
  try {
    await initializeStorageClient();
  } catch (error) {
    renderIdle([]);
    showError(error.message);
    return;
  }
  bind();
  refresh();
  setInterval(renderTimer, 1000);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && KEYS.some((key) => key in changes)) refresh();
  });
});
