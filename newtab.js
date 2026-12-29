// newtab.js — the Session page: reads the session and shows the screen that fits it.
// Each screen is a template in views/<name>.html and a module in views/<name>.js:
//   render(ctx, data) -> { el, destroy?, update?(session), focus?() }
//   update returns false when the screen no longer fits the session.
import { isPageDark } from './theme.js';
import { installShell, renderHeader } from './shell.js';
import { closeDialog, initDither, isModalOpen } from './ui.js';
import { sanitizeSessionHistory } from './privacy-utils.js';
import { activeElapsedMs, isSessionPaused } from './session-metrics.js';
import { initializeStorageClient, captureStorageEpoch, sendStorageAction, guardStorageContinuation } from './storage-client.js';
import { showOnboardingWizard } from './onboarding.js';
import { screenFor } from './views/session-parts.js';
import { render as renderDeclare } from './views/declare.js';
import { render as renderActive } from './views/active.js';
import { render as renderPaused } from './views/paused.js';
import { render as renderBudgetExceeded } from './views/budget-exceeded.js';
import { render as renderSessionEmpty } from './views/session-empty.js';
import { render as renderSessionComplete, summarize } from './views/session-complete.js';
import { render as renderSessionResult } from './views/session-result.js';
import { render as renderSystem } from './views/system.js';
import { render as renderTokenLimit } from './views/token-limit.js';

const SCREENS = {
  declare: renderDeclare,
  active: renderActive,
  paused: renderPaused,
  'budget-exceeded': renderBudgetExceeded,
  'session-empty': renderSessionEmpty,
  'session-complete': renderSessionComplete,
  'session-result': renderSessionResult,
  system: renderSystem,
  'token-limit': renderTokenLimit,
};
const SESSION_SCREENS = ['active', 'paused', 'budget-exceeded', 'session-empty', 'token-limit'];

let dataDeletionInProgress = false;
let privacyRevision = 0;
let cachedHeuristicPolicy = null;
let cachedHistory = [];
let trackingEnabled = true;
let interventionStates = {};
let activeSession = null;
let endedId = null;
let badge = null;
let current = { name: null, sessionId: null, instance: null, fields: [] };

function forgetPageData() {
  privacyRevision++;
  cachedHeuristicPolicy = null;
  cachedHistory = [];
  interventionStates = {};
  activeSession = null;
}

function sanitizeStoredHistory(rawHistory) {
  const raw = Array.isArray(rawHistory) ? rawHistory : [];
  return sanitizeSessionHistory(raw);
}

// True until data deletion makes what a callback read before it obsolete.
function revisionGuard() {
  const revision = privacyRevision;
  return () => !dataDeletionInProgress && revision === privacyRevision;
}

// ── Showing a screen ──────────────────────────────────────────────────

function setBadge(next) {
  if (next === badge) return;
  badge = next;
  renderHeader('session', { badge });
}

function leaveScreen(host) {
  host.querySelectorAll('[aria-modal="true"]').forEach((modal) => closeDialog(modal, { instant: true }));
  current.instance?.destroy?.();
  current.fields.forEach((field) => field.destroy());
  current = { name: null, sessionId: null, instance: null, fields: [] };
}

function show(name, data = {}) {
  const host = document.getElementById('view');
  const previous = current;
  const hadFocus = host.contains(document.activeElement);
  if (previous.name === 'token-limit' && name !== 'token-limit' && previous.backoffUntil) rememberDismissed(previous.backoffUntil);
  leaveScreen(host);
  const instance = SCREENS[name](ctx, data);
  host.replaceChildren(instance.el);
  const fields = [...instance.el.querySelectorAll('.dither-gravity')]
    .map((layer) => globalThis.IntentLock.dither.initGravityField(layer, { isDark: isPageDark }))
    .filter(Boolean);
  current = { name, sessionId: activeSession?.id ?? null, instance, fields };
  if (name !== 'budget-exceeded') setBadge(null);
  // Focus follows the change only when the person was working in the old screen.
  if (instance.focus) instance.focus();
  else if (previous.name && hadFocus) {
    const heading = [...instance.el.querySelectorAll('h1')].find((h1) => !h1.closest('[hidden]'));
    heading?.setAttribute('tabindex', '-1');
    heading?.classList.add('outline-none');
    heading?.focus();
  }
}

function showOnboarding() {
  const host = document.getElementById('view');
  leaveScreen(host);
  current.name = 'onboarding';
  setBadge(null);
  host.replaceChildren();
  showOnboardingWizard(host, {
    showNewSessionForm: (_host, answers) => show('declare', answers),
    isDeletionInProgress: () => dataDeletionInProgress,
  });
  initDither(host);
}

// ── Choosing a screen ─────────────────────────────────────────────────

// Storage events and worker replies report the same change; a screen that still fits is only updated.
function route(session) {
  activeSession = session;
  if (current.sessionId === session.id) {
    if (current.name === 'token-limit') return;
    if (current.instance?.update?.(session)) return;
  }
  openSession();
}

function openSession() {
  if (!activeSession) {
    show('declare');
    return;
  }
  const name = screenFor(activeSession);
  show(name, { session: activeSession });
  if (name === 'active') checkEngine();
}

// Zero drift, zero overrides, within budget, and at least a minute of tracked activity.
function isUnbroken(ended) {
  const spent = activeElapsedMs(ended, ended.endTime);
  const minutes = ended.minutes ?? ended.metrics?.minutes ?? '';
  return !ended.driftCount && !ended.interventionCount && !ended.overrideCount
    && !String(minutes).includes('d')
    && (ended.activeMs || 0) >= 60000
    && (!ended.timeBudget || spent <= ended.timeBudget * 60000);
}

function reportAddress(id) {
  return `history.html?session=${encodeURIComponent(id)}`;
}

function sessionEnded(ended) {
  if (endedId === ended.id) return; // the reply and the storage event both arrive
  endedId = ended.id;
  activeSession = null;
  const { percent } = summarize(ended);
  if (isUnbroken(ended) && (percent === 100 || percent === null)) show('session-complete', { session: ended });
  else if (percent !== null) show('session-result', { session: ended });
  else {
    leaveScreen(document.getElementById('view'));
    location.href = reportAddress(ended.id);
  }
}

function sessionRemoved(oldSession) {
  activeSession = null;
  const stillCurrent = revisionGuard();
  chrome.storage.local.get(['sessionHistory'], (result) => {
    if (!stillCurrent() || activeSession) return;
    cachedHistory = sanitizeStoredHistory(result.sessionHistory);
    const entry = cachedHistory.find((h) => h.id === oldSession.id);
    if (entry) sessionEnded({ ...oldSession, ...entry, isActive: false });
    else if (SESSION_SCREENS.includes(current.name)) show('declare');
  });
}

// ── Token limit: once for each time the provider asks IntentLock to wait ──

let dismissedBackoff = null;

// Kept for the browser session, so other new tabs stay quiet too. Data deletion clears it.
function rememberDismissed(backoffUntil) {
  dismissedBackoff = backoffUntil;
  if (!dataDeletionInProgress) chrome.storage.session?.set({ tokenLimitDismissed: backoffUntil });
}

function checkEngine() {
  const stillCurrent = revisionGuard();
  chrome.runtime.sendMessage({ type: 'GET_ENGINE_STATUS' }, (status) => {
    if (chrome.runtime.lastError || status?.state !== 'rate_limited') return;
    const until = status.backoffUntil || 0;
    if (until <= Date.now()) return;
    const present = (stored) => {
      if (!stillCurrent() || dismissedBackoff === until || stored?.tokenLimitDismissed === until) return;
      if (!activeSession || current.name !== 'active' || isModalOpen()) return;
      show('token-limit', { session: activeSession, engine: status, onContinue: openSession });
      current.backoffUntil = until;
    };
    if (chrome.storage.session) chrome.storage.session.get(['tokenLimitDismissed'], present);
    else present();
  });
}

// ── What the screens may do ───────────────────────────────────────────

function mutate(message, onSuccess, onError) {
  if (dataDeletionInProgress) {
    onError(new Error('Data deletion is in progress. Please try again afterward.'));
    return;
  }
  const epoch = captureStorageEpoch();
  sendStorageAction(message, epoch).then(guardStorageContinuation(onSuccess)).catch(onError);
}

function testLock(callback) {
  const stillCurrent = revisionGuard();
  chrome.runtime.sendMessage({ type: 'TEST_INTERVENTION' }, (response) => {
    const failure = chrome.runtime.lastError?.message;
    if (!stillCurrent()) return;
    if (response?.ok) callback(null);
    else callback({ code: response?.code || null, message: failure || response?.error || response?.message || 'The lock could not be shown.' });
  });
}

function recentIntents() {
  const seen = new Set();
  return [...cachedHistory].reverse()
    .map((entry) => (typeof entry.intent === 'string' ? entry.intent.trim() : ''))
    .filter((intent) => intent && !seen.has(intent.toLowerCase()) && seen.add(intent.toLowerCase()))
    .slice(0, 3);
}

const ctx = Object.freeze({
  show,
  route,
  openSession,
  sessionEnded,
  setBadge,
  mutate,
  testLock,
  recentIntents,
  revisionGuard,
  session: () => activeSession,
  policy: () => cachedHeuristicPolicy,
  isTracking: () => trackingEnabled,
  locks: () => interventionStates,
  isDeletionInProgress: () => dataDeletionInProgress,
  openReport: (id) => { location.href = reportAddress(id); },
  captureStorageEpoch,
  sendStorageAction,
  guardStorageContinuation,
});

// ── Start ─────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== 'DATA_DELETION_STARTED' && message?.type !== 'DATA_DELETED') return;
  dataDeletionInProgress = message.type === 'DATA_DELETION_STARTED';
  forgetPageData();
  if (dataDeletionInProgress) show('system', { kind: 'deleting' });
  else show('declare');
});

function showFirstScreen(result) {
  const params = new URLSearchParams(location.search);
  cachedHeuristicPolicy = result.heuristicPolicy || null;
  cachedHistory = sanitizeStoredHistory(result.sessionHistory);
  trackingEnabled = result.trackingEnabled !== false;
  interventionStates = result.interventionStates || {};
  if (result.activeSession?.isActive) {
    route(result.activeSession);
    return;
  }
  const last = cachedHistory.at(-1);
  if (params.get('report') === 'last' && last) sessionEnded(last);
  else if (params.get('view') === 'session') show('session-empty');
  else if (!result.hasSeenOnboarding) showOnboarding();
  else show('declare');
}

function onStorageChanged(changes, areaName) {
  if (areaName !== 'local') return;
  const changed = (key) => Object.prototype.hasOwnProperty.call(changes, key);
  // A deletion that fails sends no message; the marker going back is how the page hears of it.
  if (dataDeletionInProgress) {
    if (changed('privacyMutationState') && changes.privacyMutationState.newValue?.deleting === false) location.reload();
    return;
  }
  if (changed('heuristicPolicy')) cachedHeuristicPolicy = changes.heuristicPolicy.newValue || null;
  if (changed('sessionHistory')) cachedHistory = sanitizeStoredHistory(changes.sessionHistory.newValue);
  if (changed('trackingEnabled')) trackingEnabled = changes.trackingEnabled.newValue !== false;
  if (changed('interventionStates')) interventionStates = changes.interventionStates.newValue || {};
  if (changed('activeSession')) {
    const { oldValue, newValue } = changes.activeSession;
    if (newValue?.isActive) route(newValue);
    else if (oldValue?.isActive) sessionRemoved(oldValue);
    else if (SESSION_SCREENS.includes(current.name) && activeSession) show('declare');
  } else if (activeSession && current.sessionId === activeSession.id && (changed('interventionStates') || changed('trackingEnabled'))) {
    // Redraws the screen on show; it must not move away from one that has no update, such as the failed lock check.
    current.instance?.update?.(activeSession);
  }
  if (changed('llmBackoffUntil') && changes.llmBackoffUntil.newValue && activeSession && !isSessionPaused(activeSession)) checkEngine();
}

async function start() {
  installShell('session');
  try {
    await initializeStorageClient();
  } catch {
    show('system', { kind: 'load-error' });
    return;
  }
  const stillCurrent = revisionGuard();
  chrome.storage.onChanged.addListener(onStorageChanged);
  chrome.storage.local.get(['activeSession', 'hasSeenOnboarding', 'sessionHistory', 'heuristicPolicy', 'trackingEnabled', 'interventionStates'], (result) => {
    if (!stillCurrent()) return;
    if (chrome.runtime.lastError || !result) show('system', { kind: 'load-error' });
    else showFirstScreen(result);
  });
}

start();
