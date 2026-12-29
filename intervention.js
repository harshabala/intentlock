// intervention.js — the lock as an extension page, for pages that cannot host the overlay.
// The card and its behaviour are intervention-overlay.js; this file talks to the worker and the tab.

const { buildOverlayStyles, createLockView, registerOverlayFonts } = globalThis.IntentLock.interventionOverlay;

let interventionState = null;
let currentTabId = null;
let privacyRevision = 0;
let view = null;

function sendRuntimeMessage(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      const error = chrome.runtime.lastError;
      resolve({ response, error: error ? new Error(error.message) : null });
    });
  });
}

function closeCurrentTab() {
  return new Promise((resolve, reject) => {
    chrome.tabs.getCurrent((tab) => {
      if (chrome.runtime.lastError || !tab?.id) {
        reject(new Error(chrome.runtime.lastError?.message || 'The lock was updated. Close this tab to continue.'));
        return;
      }
      chrome.tabs.remove(tab.id, () => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve();
      });
    });
  });
}

function showMessage(message) {
  view.showMessage(message);
  view.startMotion();
}

function openSession() {
  globalThis.location.href = chrome.runtime.getURL('newtab.html');
}

const sessionAction = (session) => ({ label: session?.isActive ? 'Return to session' : 'Start a new session', onClick: openSession });
const closeAction = { label: 'Close this tab', onClick: closeCurrentTab };
const SESSION_ENDED = { badge: 'Session ended', heading: 'Your focus session has ended.', body: 'This lock is cleared. Start a new session when you are ready.' };
const TURNED_OFF = { badge: 'Lock turned off', heading: 'Locking is turned off.' };
const pageUrl = (state) => (/^https?:\/\//i.test(state?.originalUrl || '') ? state.originalUrl : null);

function showEnded() {
  showMessage({ ...SESSION_ENDED, actions: [closeAction, { label: 'Start a new session', onClick: openSession }] });
}

function closeAfterMessage() {
  closeCurrentTab().catch((error) => view.setError(error.message));
}

// The worker dismisses this lock when the data is deleted, tracking is turned off or the session ends.
function dismissFallbackLock(deleting) {
  const revision = ++privacyRevision;
  const url = pageUrl(interventionState);
  interventionState = null;
  if (!view) return;
  if (deleting) {
    showMessage({ ...TURNED_OFF, body: 'Your IntentLock data is being deleted. This tab will close.', actions: [closeAction] });
    closeAfterMessage();
    return;
  }
  chrome.storage.local.get(['activeSession', 'trackingEnabled'], (result) => {
    if (revision !== privacyRevision) return;
    if (result?.trackingEnabled !== false && !result?.activeSession?.isActive) {
      showEnded();
    } else {
      const open = url ? [{ label: 'Open page now', onClick: () => { globalThis.location.href = url; } }] : [];
      showMessage({ ...TURNED_OFF, body: 'This page is no longer locked.', actions: [...open, sessionAction(result?.activeSession)] });
    }
    closeAfterMessage();
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'HIDE_INTERVENTION' || message?.type === 'DATA_DELETION_STARTED') {
    dismissFallbackLock(message.type === 'DATA_DELETION_STARTED');
    sendResponse?.({ hidden: true });
    return true;
  }
  return false;
});

// Resolves with the worker's reply, or null when the data was deleted meanwhile. Rejects with what to show.
async function submitTransition(transition, details = {}) {
  if (!interventionState?.sessionId || !interventionState?.nonce) {
    throw new Error('This intervention is no longer active. Reload the tab to re-check.');
  }
  const revision = privacyRevision;
  const result = await sendRuntimeMessage({
    type: 'INTERVENTION_TRANSITION',
    transition,
    sessionId: interventionState.sessionId,
    nonce: interventionState.nonce,
    tabId: currentTabId,
    ...details,
  });
  if (revision !== privacyRevision) return null;
  if (!result.response?.ok) {
    throw new Error(result.response?.error || result.error?.message || 'Unable to update the lock.');
  }
  return result.response;
}

async function closeTab() {
  if (await submitTransition('close-tab')) {
    showMessage({ badge: 'Tab closed', heading: 'Tab closed.', body: 'The locked tab was closed.' });
  }
}

async function returnToSession() {
  let result;
  try {
    result = await submitTransition('return-to-session');
  } catch {
    result = await submitTransition('close-tab');
  }
  if (result) openSession();
}

async function endSession() {
  const result = await submitTransition('end-session');
  if (!result) return;
  if (!result.closeTab) {
    showEnded();
    return;
  }
  try {
    await closeCurrentTab();
  } catch {
    showMessage({
      ...SESSION_ENDED,
      body: 'Your session has been recorded. Close this tab to finish.',
      actions: [closeAction, { label: 'Start a new session', onClick: openSession }],
    });
    view.setError('The tab could not be closed automatically.');
  }
}

async function override({ reflection, markRelated }) {
  const state = interventionState;
  const originalUrl = state?.originalUrl;
  if (!await submitTransition('override', { reflection, markRelated })) return;
  const { sanitizeUrl } = await import('./privacy-utils.js');
  const accepted = { badge: 'Override accepted', heading: 'Override accepted.' };
  if (!sanitizeUrl(originalUrl)) {
    showMessage({ ...accepted, body: 'You may continue your session.', actions: [{ label: 'Return to session', onClick: openSession }] });
    return;
  }
  const budget = state.kind === 'budget' || state.reason === 'Time budget exceeded.';
  const open = () => { window.location.href = originalUrl; };
  let body = 'Returning you to the page. Your 5-minute grace window is now active.';
  if (budget) body = 'Returning you to the page. Continuing does not add time to your budget.';
  else if (markRelated) body = 'Returning you to the page. You marked this site as related to your intent.';
  showMessage({
    ...accepted,
    meta: budget || markRelated ? '' : '5 min grace',
    body,
    actions: [{ label: 'Open page now', onClick: open }, { label: 'Return to session', onClick: openSession }],
  });
  open();
}

function mountLock() {
  const host = document.getElementById('lock-root');
  const shadow = host.attachShadow({ mode: 'open' });
  registerOverlayFonts(document);
  const style = document.createElement('style');
  style.textContent = buildOverlayStyles();
  view = createLockView({
    onOverride: override,
    onCloseTab: closeTab,
    onEndSession: endSession,
    onReturn: returnToSession,
    onEditPolicies: () => new Promise((resolve, reject) => {
      chrome.tabs.create({ url: chrome.runtime.getURL('options.html#sites') }, () => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve();
      });
    }),
  });
  shadow.append(style, view.el);
}

document.addEventListener('DOMContentLoaded', async () => {
  mountLock();
  const revision = privacyRevision;
  chrome.storage?.local.get(['reduceDither'], (result) => {
    globalThis.IntentLock.dither?.setSafeMode(result?.reduceDither === true);
    view.syncSafeMode();
  });
  chrome.storage?.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.reduceDither) {
      globalThis.IntentLock.dither?.setSafeMode(changes.reduceDither.newValue === true);
      view.syncSafeMode();
    }
    if (changes.activeSession?.newValue?.isActive && interventionState) view.setSession(changes.activeSession.newValue);
  });

  const tab = await new Promise((resolve) => { chrome.tabs.getCurrent(resolve); });
  currentTabId = tab?.id ?? null;
  const [sessionResult, stateResult] = await Promise.all([
    sendRuntimeMessage({ type: 'GET_SESSION' }),
    sendRuntimeMessage({ type: 'GET_INTERVENTION_STATE', tabId: currentTabId }),
  ]);
  if (revision !== privacyRevision) return;
  const session = sessionResult.response?.session;
  interventionState = stateResult.response?.state || null;

  // A failed lookup is not an expired lock: offer a retry, not a dead end.
  if (stateResult.error || stateResult.response?.ok !== true) {
    showMessage({
      badge: 'Load failed',
      heading: 'Lock details could not load.',
      body: `The page state is unavailable right now. Reload this tab or ${session?.isActive ? 'return to your session' : 'close it'}.`,
      alert: true,
      actions: [
        { label: 'Reload this tab', onClick: () => globalThis.location.reload() },
        session?.isActive ? sessionAction(session) : closeAction,
      ],
    });
    view.setError(stateResult.error?.message || stateResult.response?.error || 'The lock lookup failed.');
    return;
  }
  if (!interventionState) {
    showMessage({
      badge: 'Lock expired',
      heading: 'This lock is no longer active.',
      body: 'The session ended or this lock was already resolved.',
      actions: [closeAction, sessionAction(session)],
    });
    return;
  }

  const intent = session?.intent || interventionState?.intent || '';
  view.show({ reason: interventionState.reason, intent, state: interventionState, session: session || null });
  view.startMotion();
  view.focus();
});
