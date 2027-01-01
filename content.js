// content.js — Page-level tracking and intervention overlay host

const { createPageTracker } = globalThis.IntentLock.pageTracker;
const { createInterventionOverlay } = globalThis.IntentLock.interventionOverlay;

let pageTracker = null;
let overlay = null;
let checkin = null;
let trackingActive = false;
let pendingIntervention = null;
let privacyRevision = 0;
// Dwell stops accumulating while the system is idle or the session timer is paused.
let systemIdle = false;
let sessionPaused = false;

// Photosensitive safe mode ("Reduce dither" in Settings) applies to the lock and the check-in too.
function applySafeMode(reduced) {
  globalThis.IntentLock.dither?.setSafeMode(reduced === true);
  if (overlay) overlay.syncSafeMode();
  if (checkin) checkin.syncSafeMode();
}

function applyTrackerIdle() {
  if (pageTracker) pageTracker.setIdle(systemIdle || sessionPaused);
}

function setSessionPaused(session) {
  sessionPaused = Number.isFinite(session?.pausedAt);
  applyTrackerIdle();
}

// A page that was open while the extension was reloaded keeps this old script, and every call to the
// extension throws from then on.
const RELOADED_MESSAGE = 'IntentLock was updated. Reload this page.';

function sendRuntimeMessage(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        const error = chrome.runtime.lastError;
        resolve({ response, error: error ? new Error(error.message) : null });
      });
    } catch {
      resolve({ error: new Error(RELOADED_MESSAGE) });
    }
  });
}

function sendContentEvent(payload) {
  try {
    chrome.runtime.sendMessage({
      type: 'CONTENT_EVENT',
      payload,
    }, () => {
      void chrome.runtime.lastError;
    });
  } catch {
    stopTracking();
  }
}

// Page signals for the topic check. Only the title, the meta description or first heading
// (300 characters at most) and whether a video is playing; the worker keeps them in memory only.
// Single-page sites change the address first and the title a moment later, so the title is read after a
// short wait and once more in case it was late.
const SIGNALS_SETTLE_MS = 800;
const SIGNALS_LATE_MS = 4000;
let signalTimers = [];
let sentSignals = '';

// A page that merely contains a video is not being watched.
const isPlaying = (video) => !video.paused && !video.ended;

function stopPageSignals() {
  signalTimers.forEach(clearTimeout);
  signalTimers = [];
}

function watchPageSignals(settleMs) {
  stopPageSignals();
  if (settleMs) signalTimers.push(setTimeout(sendPageSignals, settleMs));
  else sendPageSignals();
  signalTimers.push(setTimeout(sendPageSignals, SIGNALS_LATE_MS));
}

function sendPageSignals() {
  try {
    const doc = globalThis.document;
    const url = globalThis.location?.href;
    if (!doc || !url) return;
    const hasVideo = Array.from(doc.querySelectorAll?.('video') || []).some(isPlaying);
    const seen = `${url}\n${doc.title}\n${hasVideo}`;
    if (seen === sentSignals) return;
    sentSignals = seen;
    const description = doc.querySelector?.('meta[name="description"]')?.content || '';
    const heading = doc.querySelector?.('h1')?.textContent || '';
    const snippet = `${heading} ${description}`.replace(/\s+/g, ' ').trim().slice(0, 300);
    sendContentEvent({
      actionType: 'PAGE_SIGNALS',
      url,
      pageTitle: String(doc.title || '').slice(0, 200),
      pageText: snippet,
      hasVideo,
    });
  } catch {
    // Signals are optional; the rules fall back to URL evidence.
  }
}

function ensureTracker() {
  if (pageTracker) return pageTracker;
  pageTracker = createPageTracker({
    onReport: (payload) => {
      sendContentEvent(payload);
      if (payload.actionType === 'SPA_NAVIGATION') watchPageSignals(SIGNALS_SETTLE_MS);
    },
  });
  applyTrackerIdle();
  return pageTracker;
}

async function sendTransition(transition, state, details = {}) {
  const result = await sendRuntimeMessage({
    type: 'INTERVENTION_TRANSITION',
    transition,
    sessionId: state?.sessionId,
    nonce: state?.nonce,
    ...details,
  });
  return { ok: result.response?.ok === true, error: result.response?.error || result.error?.message };
}

async function resolveLock(transition, state, details, fallbackError) {
  const result = await sendTransition(transition, state, details);
  // The overlay shows the message of a rejected action.
  if (!result.ok) throw new Error(result.error || fallbackError);
  pendingIntervention = null;
  overlay.hide();
}

function ensureOverlay() {
  if (!overlay) {
    overlay = createInterventionOverlay({
      onOverride: ({ state, reflection, markRelated }) => (
        resolveLock('override', state, { reflection, markRelated }, 'Unable to continue.')
      ),
      onCloseTab: (state) => resolveLock('close-tab', state, {}, 'Unable to close this lock.'),
      onEndSession: (state) => resolveLock('end-session', state, {}, 'Unable to end the session.'),
      onReturn: async (state) => {
        const result = await sendTransition('return-to-session', state);
        if (result.ok) return;
        // Closing the tab also leaves the blocked page for good.
        await resolveLock('close-tab', state, {}, 'Unable to return to your session.');
      },
      onEditPolicies: async () => {
        const { response } = await sendRuntimeMessage({ type: 'OPEN_SITE_POLICIES' });
        if (response?.status !== 'ok') throw new Error('Open Settings from the IntentLock toolbar button to edit your site policies.');
      },
    });
  }
  return overlay;
}

function startTracking() {
  if (trackingActive) return;
  trackingActive = true;
  sentSignals = '';
  ensureTracker().start();
  watchPageSignals(0);
  // Media events do not bubble, so this listens on the way down.
  globalThis.document?.addEventListener?.('play', sendPageSignals, true);
}

function ensureCheckin() {
  const api = globalThis.IntentLock?.checkinPrompt;
  if (!api) return null;
  if (!checkin) {
    checkin = api.createCheckinPrompt({
      onAnswer: async ({ id, answer, reason }) => {
        const result = await sendRuntimeMessage({ type: 'CHECKIN_ANSWER', id, answer, reason });
        if (!result.response?.ok) throw new Error(result.response?.error || result.error?.message || 'Unable to send your answer.');
      },
    });
  }
  return checkin;
}

function stopTracking() {
  if (!trackingActive) return;
  trackingActive = false;
  globalThis.document?.removeEventListener?.('play', sendPageSignals, true);
  stopPageSignals();
  if (pageTracker) pageTracker.stop();
}

function syncSessionState() {
  const revision = privacyRevision;
  chrome.storage.local.get(['activeSession', 'trackingEnabled', 'privacyMutationState', 'reduceDither'], (result) => {
    if (revision !== privacyRevision || result.privacyMutationState?.deleting) return;
    applySafeMode(result.reduceDither);
    setSessionPaused(result.activeSession);
    if (result.activeSession?.isActive && result.trackingEnabled !== false) {
      startTracking();
    } else {
      stopTracking();
    }

    if (result.trackingEnabled === false) {
      if (overlay) overlay.hide();
      pendingIntervention = null;
      return;
    }

    sendRuntimeMessage({ type: 'GET_INTERVENTION_STATE' }).then(({ response }) => {
      if (revision !== privacyRevision) return;
      if (response?.ok && response.state) {
        pendingIntervention = response.state;
        ensureOverlay().show({
          reason: response.state.reason,
          intent: response.state.intent || '',
          state: response.state,
          session: result.activeSession || null,
        });
      }
    });
  });
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  const sessionChanged = changes.activeSession && (
    changes.activeSession.oldValue?.id !== changes.activeSession.newValue?.id ||
    changes.activeSession.oldValue?.isActive !== changes.activeSession.newValue?.isActive
  );
  if (changes.privacyMutationState || sessionChanged || changes.trackingEnabled) privacyRevision++;
  if (changes.reduceDither) applySafeMode(changes.reduceDither.newValue);
  if (changes.activeSession) {
    setSessionPaused(changes.activeSession.newValue);
    if (changes.activeSession.newValue?.isActive) {
      if (overlay) overlay.setSession(changes.activeSession.newValue);
      if (checkin) checkin.setSession(changes.activeSession.newValue);
    }
  }
  if (changes.privacyMutationState?.newValue?.deleting) {
    stopTracking();
    if (overlay) overlay.hide();
    if (checkin) checkin.hide();
    pendingIntervention = null;
    return;
  }
  if (changes.trackingEnabled && changes.trackingEnabled.newValue === false) {
    stopTracking();
    if (overlay) overlay.hide();
    if (checkin) checkin.hide();
    pendingIntervention = null;
  }
  if (changes.trackingEnabled?.newValue === true) {
    const revision = privacyRevision;
    chrome.storage.local.get(['activeSession', 'privacyMutationState'], (result) => {
      if (revision !== privacyRevision || result.privacyMutationState?.deleting) return;
      if (result.activeSession?.isActive) startTracking();
    });
  } else if (changes.activeSession?.newValue?.isActive && changes.trackingEnabled?.newValue !== false) {
    startTracking();
  } else if (changes.activeSession && !changes.activeSession.newValue?.isActive) {
    stopTracking();
    if (checkin) checkin.hide();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'SHOW_INTERVENTION') {
    const revision = privacyRevision;
    chrome.storage.local.get(['activeSession', 'trackingEnabled', 'privacyMutationState'], (result) => {
      if (revision !== privacyRevision || result.privacyMutationState?.deleting) {
        sendResponse({ shown: false, reason: 'data_deleted' });
        return;
      }
      if (result.trackingEnabled === false || !result.activeSession?.isActive) {
        sendResponse({ shown: false, reason: 'tracking_disabled' });
        return;
      }
      pendingIntervention = message.state || pendingIntervention || {
        sessionId: message.sessionId,
        nonce: message.nonce,
        reason: message.reason,
      };
      if (checkin) checkin.hide();
      ensureOverlay().show({
        reason: message.reason,
        intent: message.intent,
        state: pendingIntervention,
        session: result.activeSession,
      });
      sendResponse({ shown: true });
    });
    return true;
  }

  if (message.type === 'HIDE_INTERVENTION' || message.type === 'DATA_DELETION_STARTED' || message.type === 'DATA_DELETED') {
    privacyRevision++;
    stopTracking();
    if (overlay) overlay.hide();
    if (checkin) checkin.hide();
    pendingIntervention = null;
    sendResponse({ hidden: true });
    return true;
  }

  if (message.type === 'SHOW_CHECKIN') {
    const revision = privacyRevision;
    chrome.storage.local.get(['activeSession', 'trackingEnabled', 'privacyMutationState'], (result) => {
      const prompt = ensureCheckin();
      if (!prompt || revision !== privacyRevision || result.privacyMutationState?.deleting
        || result.trackingEnabled === false || !result.activeSession?.isActive
        || (overlay && overlay.isVisible())) {
        sendResponse({ shown: false });
        return;
      }
      prompt.show({ id: message.id, intent: result.activeSession.intent || '', why: String(message.why || '').slice(0, 300), lockAt: message.lockAt, session: result.activeSession });
      sendResponse({ shown: true });
    });
    return true;
  }

  if (message.type === 'HIDE_CHECKIN') {
    if (checkin) checkin.hide();
    sendResponse({ hidden: true });
    return true;
  }

  if (message.type === 'STOP_TRACKING') {
    stopTracking();
    sendResponse({ status: 'ok' });
    return true;
  }

  if (message.type === 'IDLE_STATE') {
    systemIdle = Boolean(message.idle);
    applyTrackerIdle();
    sendResponse({ status: 'ok' });
    return true;
  }

  return false;
});

syncSessionState();
