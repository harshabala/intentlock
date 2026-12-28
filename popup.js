// popup.js — the 380px toolbar popup: the running session at a glance, pause and end, and links to the full pages.
import './theme.js';
import { initializeStorageClient, captureStorageEpoch, sendStorageAction, guardStorageContinuation } from './storage-client.js';
import { sanitizeSessionHistory } from './privacy-utils.js';
import { activeElapsedMs, isSessionPaused } from './session-metrics.js';
import { announce, formatClock, installPage, isStill, setDisclosure } from './ui.js';

const CIRCUMFERENCE = 427.26;
const VERDICTS = { aligned: 'Aligned', uncertain: 'Uncertain', drift: 'Drift', blocked: 'Blocked' };
const KEYS = ['activeSession', 'sessionHistory', 'llmBackoffUntil', 'trackingEnabled', 'privacyMutationState'];

const el = (id) => document.getElementById(id);

let dataDeletionInProgress = false;
let privacyRevision = 0;
let current = null; // the running session, or null
let trackingOff = false;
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

function setStatus(text, dot) {
  setText('popup-status-text', text);
  el('popup-status-dot').className = `${dot} inline-block w-2 h-2 rounded-none`;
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

function setTimer(label, clock, note, ratio, over = false) {
  setText('popup-timer-label', label);
  setText('popup-timer', clock);
  // An hour or more needs seven characters inside the same 104px disc.
  el('popup-timer').classList.toggle('text-[30px]', clock.length <= 5);
  el('popup-timer').classList.toggle('text-[22px]', clock.length > 5);
  setReadout('popup-elapsed-pct', note);
  el('popup-progress-arc').setAttribute('stroke-dashoffset', (CIRCUMFERENCE * (1 - ratio)).toFixed(2));
  el('popup-progress-arc').setAttribute('data-over', String(over));
}

function showPopup() {
  const popup = el('popup');
  if (!popup.hidden) return;
  popup.hidden = false;
  if (!isStill()) popup.classList.add('spring-enter');
}

function showError(message) {
  setReadout('popup-error', message);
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
  if (!(budget > 0)) {
    setTimer('Elapsed', formatClock(elapsed), 'NO BUDGET', 0);
    return;
  }
  const note = `${Math.round((elapsed / budget) * 100)}% ELAPSED`;
  if (elapsed >= budget) setTimer('Over by', formatClock(elapsed - budget), note, 1, true);
  else setTimer('Remaining', formatClock(budget - elapsed), note, elapsed / budget);
}

// The last check describes one site, so it is shown only while that site is the active tab.
function checkFor(session, host) {
  const check = session.lastCheck;
  if (trackingOff || !host || check?.host !== host || !VERDICTS[check.verdict] || !Number.isFinite(check.score)) return null;
  return check;
}

function renderActive(session, host) {
  current = session;
  const paused = isSessionPaused(session);
  const check = checkFor(session, host);
  el('popup-fui-core').setAttribute('data-fui-state', paused ? 'paused' : 'active');
  setStatus(paused ? 'Paused' : 'Active', paused ? 'bg-light-on-surface-variant' : 'signal-pulse bg-signal');
  setIntent('01 // Intent', session.intent || '');
  setReadout('popup-align-readout', paused ? 'PAUSED · HOLD'
    : check && `${VERDICTS[check.verdict]} · ${Math.round(check.score * 100)}%`);
  setTelemetry(host, check && `VEC +${check.score.toFixed(2)}`);
  renderTimer();

  el('popup-pause-icon').className = `ph ${paused ? 'ph-play' : 'ph-pause'} text-[16px]`;
  setText('popup-pause-label', paused ? 'Resume' : 'Pause');
  el('popup-fullpage-btn').setAttribute('aria-label', paused ? 'Open paused session view' : 'Open full extension view');
  el('popup-actions').hidden = false;
  el('popup-ended-panel').hidden = true;
  showPopup();
}

// ── No session ────────────────────────────────────────────────────────

function sessionMinutes(session) {
  const range = Math.round(((session.endTime || 0) - (session.startTime || 0)) / 60000);
  return range > 0 ? range : Math.max(0, Math.round((session.activeMs || 0) / 60000));
}

function renderIdle(history) {
  current = null;
  closeRows();
  const last = history[history.length - 1];
  el('popup-fui-core').setAttribute('data-fui-state', 'idle');
  setStatus('Idle', 'bg-light-outline-variant');
  if (last) {
    const ratio = last.onIntentRatio;
    setIntent('01 // Last session', last.intent || '');
    setReadout('popup-align-readout', justEnded ? 'ENDED · SAVED'
      : typeof ratio === 'number' && `${Math.round(ratio * 100)}% on intent`);
    setTelemetry(`${sessionMinutes(last)} min`, null);
  } else {
    setIntent('01 // Intent', 'No active session.');
    setReadout('popup-align-readout', null);
    setTelemetry(null, null);
  }
  setTimer('Idle', '--:--', null, 0);
  setText('popup-idle-note', justEnded ? 'Session ended and saved to History.' : 'Declare an intent to start a session.');
  el('popup-fullpage-btn').setAttribute('aria-label', 'Open full extension view');
  el('popup-actions').hidden = true;
  el('popup-ended-panel').hidden = false;
  setReadout('popup-notice', null);
  showPopup();
}

function renderNotice(backoffUntil) {
  const minutesLeft = Math.ceil((backoffUntil - Date.now()) / 60000);
  setReadout('popup-notice', trackingOff
    ? 'Tracking is off, so pages are not checked. Turn it on in Settings.'
    : minutesLeft > 0 && `AI check paused (~${minutesLeft} min). Local lock still active.`);
}

function refresh() {
  const revision = privacyRevision;
  chrome.storage.local.get(KEYS, async (result) => {
    const stale = () => dataDeletionInProgress || revision !== privacyRevision;
    if (stale() || result.privacyMutationState?.deleting) return;
    const session = result.activeSession;
    trackingOff = result.trackingEnabled === false;
    if (!session?.isActive) {
      const rawHistory = Array.isArray(result.sessionHistory) ? result.sessionHistory : [];
      renderIdle(sanitizeSessionHistory(rawHistory));
      renderNotice(0);
      return;
    }
    justEnded = false;
    const host = await activeTabHost();
    if (stale()) return;
    renderActive(session, host);
    renderNotice(Number(result.llmBackoffUntil) || 0);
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
    showError(error.message);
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
    if (current && isSessionPaused(current)) setPaused(false);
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
