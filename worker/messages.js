import { clearDriftCache } from '../drift-cache.js';
import { logError } from '../error-log.js';
import { clearLlmBackoff } from '../llm-backoff.js';
import { applyStorageCommand, isExtensionPage } from '../storage-authority.js';
import { assertStorageEpoch, getStorageGeneration, isStorageDeletionActive } from '../storage-queue.js';
import {
  COMPLETED_TRANSITION_KEY,
  INTERVENTION_STATE_KEY,
} from './constants.js';

const HANDLED_MESSAGES = new Set([
  'SESSION_STARTED', 'OVERRIDE_INTERVENTION', 'GET_SESSION',
  'CONFIG_UPDATED', 'SESSION_CLEARED', 'DELETE_ALL_DATA', 'END_ACTIVE_SESSION', 'LOG_ERROR',
  'CONTENT_EVENT', 'GET_INTERVENTION_STATE', 'INTERVENTION_TRANSITION',
  'TEST_INTERVENTION', 'REPORT_VIEWED', 'STORAGE_MUTATION', 'PAUSE_SESSION', 'CHECKIN_ANSWER',
  'EXTEND_SESSION', 'REFINE_INTENT', 'GRANT_EXCEPTION', 'SAVE_OUTCOME', 'GET_TRACE', 'CLEAR_TRACE',
  'GET_ENGINE_STATUS', 'TEST_ENGINE', 'LIST_MODELS', 'ICON_THEME', 'OPEN_SITE_POLICIES',
]);
const CONTENT_MESSAGES = new Set(['CONTENT_EVENT', 'GET_INTERVENTION_STATE', 'INTERVENTION_TRANSITION', 'LOG_ERROR', 'CHECKIN_ANSWER', 'OPEN_SITE_POLICIES']);
const MUTATION_MESSAGES = new Set([
  'STORAGE_MUTATION', 'SESSION_STARTED', 'END_ACTIVE_SESSION', 'SESSION_CLEARED', 'OVERRIDE_INTERVENTION', 'PAUSE_SESSION',
  'EXTEND_SESSION', 'REFINE_INTENT', 'GRANT_EXCEPTION', 'SAVE_OUTCOME', 'CLEAR_TRACE',
]);

function replyOk(sendResponse, extra = {}) {
  sendResponse({ status: 'ok', ...extra });
}

function replyError(sendResponse, error, fallback) {
  sendResponse({ status: 'error', message: error?.message || fallback });
}

export function installMessages(s) {
  // From one of our own tabs the active tab is that page, which cannot show the lock. The last used
  // website tab of the window stands in for it, if its content script answers.
  async function testLockTab(sender) {
    const active = await s.queryTabs({ active: true, currentWindow: true });
    const current = active.find((tab) => tab.id && tab.url && s.isTrackableUrl(tab.url));
    if (current) return current;
    // A new tab reports chrome://newtab/ as its address, so the sender's tab id is checked too.
    const ownPage = sender?.tab && active.find((tab) => (
      tab.id === sender.tab.id || tab.url?.startsWith(chrome.runtime.getURL(''))
    ));
    if (!ownPage) return null;
    const tabs = await s.queryTabs(Number.isInteger(ownPage.windowId) ? { windowId: ownPage.windowId } : { currentWindow: true });
    const [recent] = tabs
      .filter((tab) => Number.isInteger(tab.id) && !tab.incognito && s.isTrackableUrl(tab.url))
      .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    if (!recent) return null;
    // The lock replaces any check-in prompt, so hiding one is a harmless way to see if the page answers.
    const { response, error } = await s.sendTabMessage(recent.id, { type: 'HIDE_CHECKIN' });
    return !error && response ? { ...recent, bringForward: true } : null;
  }

  const messageHandlers = {
    STORAGE_MUTATION(message, _sender, sendResponse, epoch) {
      applyStorageCommand(message.command, message.payload, epoch).then(async value => {
        // A pause belongs to the provider and model that caused it.
        if (message.command === 'saveProvider') {
          clearLlmBackoff();
          await s.enqueueSessionMutation(() => s.storageRemove(['llmBackoffUntil', 'llmBackoffKind']), epoch);
        }
        sendResponse({ status: 'ok', value });
      }).catch(
        error => sendResponse({ status: 'error', message: error.message }),
      );
    },
    SESSION_STARTED(message, _sender, sendResponse, epoch) {
      s.handleSessionStart(message.session, epoch).then(
        () => replyOk(sendResponse),
        (error) => replyError(sendResponse, error, 'Unable to start the session.'),
      );
    },
    OVERRIDE_INTERVENTION(message, _sender, sendResponse, epoch) {
      s.handleOverride(message.sessionData, epoch).then(
        () => replyOk(sendResponse),
        (error) => replyError(sendResponse, error, 'Unable to apply the override.'),
      );
    },
    GET_SESSION(_message, _sender, sendResponse, epoch) {
      if (s.currentSession) {
        sendResponse({ session: s.currentSession });
        return;
      }
      chrome.storage.local.get(['activeSession'], (result) => {
        if (epoch !== getStorageGeneration() || isStorageDeletionActive()) {
          sendResponse({ status: 'error', session: null, message: 'Data changed while reading the session.' });
          return;
        }
        sendResponse({ session: result.activeSession || null });
      });
    },
    GET_INTERVENTION_STATE(message, sender, sendResponse, epoch) {
      const requestedTabId = Number.isInteger(sender.tab?.id) ? sender.tab.id : message.tabId;
      s.getInterventionStateForTab(requestedTabId, epoch).then((state) => {
        assertStorageEpoch(epoch);
        sendResponse({ ok: true, state });
      }).catch((error) => {
        sendResponse({ ok: false, error: error.message || 'Unable to read intervention state.' });
      });
    },
    CONFIG_UPDATED(_message, _sender, sendResponse) {
      s.reloadConfig()
        .then(() => replyOk(sendResponse))
        .catch((err) => {
          console.error('CONFIG_UPDATED reload failed:', err);
          sendResponse({ status: 'error', message: err?.message || 'reload failed' });
        });
    },
    SESSION_CLEARED(_message, _sender, sendResponse) {
      s.enqueueSessionMutation(async () => {
        s.ungroupTabs();
        s.currentSession = null;
        clearDriftCache();
        clearLlmBackoff();
        s.overrideCooldowns.clear();
        await s.storageRemove([
          INTERVENTION_STATE_KEY,
          'interventionState',
          'overrideCooldowns',
          COMPLETED_TRANSITION_KEY,
          'sessionTabGroupId',
        ]);
        s.configPromise = null;
        await s.loadConfig();
        return { status: 'ok' };
      }).then(sendResponse, () => {
        sendResponse({ status: 'error', message: 'Unable to clear the completed session state.' });
      });
    },
    END_ACTIVE_SESSION(message, _sender, sendResponse, epoch) {
      s.endActiveSession(message.reflection, (endedSession, error) => {
        sendResponse(error ? { status: 'error', message: error.message } : { status: 'ok', session: endedSession });
      }, message.sessionId || null, epoch);
    },
    PAUSE_SESSION(message, _sender, sendResponse, epoch) {
      s.handleSessionPause(message, epoch).then(
        session => sendResponse({ status: 'ok', session }),
        (error) => replyError(sendResponse, error, 'Unable to change the session timer.'),
      );
    },
    EXTEND_SESSION(message, _sender, sendResponse, epoch) {
      s.extendSession(message, epoch).then(
        session => replyOk(sendResponse, { session }),
        (error) => replyError(sendResponse, error, 'Unable to extend the session.'),
      );
    },
    REFINE_INTENT(message, _sender, sendResponse, epoch) {
      s.refineIntent(message, epoch).then(
        session => replyOk(sendResponse, { session }),
        (error) => replyError(sendResponse, error, 'Unable to change the intent.'),
      );
    },
    GRANT_EXCEPTION(message, _sender, sendResponse, epoch) {
      s.grantException(message, epoch).then(
        () => replyOk(sendResponse),
        (error) => replyError(sendResponse, error, 'Unable to allow this site.'),
      );
    },
    SAVE_OUTCOME(message, _sender, sendResponse, epoch) {
      s.saveOutcome(message, epoch).then(
        () => replyOk(sendResponse),
        (error) => replyError(sendResponse, error, 'Unable to save the note.'),
      );
    },
    GET_TRACE(_message, _sender, sendResponse, epoch) {
      s.readTrace().then((entries) => {
        assertStorageEpoch(epoch);
        replyOk(sendResponse, { entries });
      }).catch((error) => replyError(sendResponse, error, 'Unable to read the decision trace.'));
    },
    CLEAR_TRACE(_message, _sender, sendResponse, epoch) {
      s.clearTrace(epoch).then(
        () => replyOk(sendResponse),
        (error) => replyError(sendResponse, error, 'Unable to clear the decision trace.'),
      );
    },
    GET_ENGINE_STATUS(_message, _sender, sendResponse, epoch) {
      s.getEngineStatus().then((status) => {
        assertStorageEpoch(epoch);
        sendResponse(status);
      }).catch((error) => replyError(sendResponse, error, 'Unable to read the engine status.'));
    },
    TEST_ENGINE(message, _sender, sendResponse, epoch) {
      s.testEngine(message.config, epoch).then(
        sendResponse,
        (error) => replyError(sendResponse, error, 'The connection could not be tested.'),
      );
    },
    LIST_MODELS(message, _sender, sendResponse, epoch) {
      s.listModels(message.config, epoch).then(
        sendResponse,
        (error) => replyError(sendResponse, error, 'The models could not be loaded.'),
      );
    },
    ICON_THEME(message, _sender, sendResponse, epoch) {
      s.setIconTheme(message.dark, epoch).then(
        () => replyOk(sendResponse),
        (error) => replyError(sendResponse, error, 'Unable to change the toolbar icon.'),
      );
    },
    // Only a tab that is locked right now may ask, so no other page can make tabs appear.
    OPEN_SITE_POLICIES(_message, sender, sendResponse, epoch) {
      s.getInterventionStateForTab(sender?.tab?.id, epoch).then((state) => {
        assertStorageEpoch(epoch);
        if (!state) throw new Error('This tab has no active lock.');
        return s.createTab({ url: chrome.runtime.getURL('options.html#sites') });
      }).then(
        () => replyOk(sendResponse),
        (error) => replyError(sendResponse, error, 'Unable to open the site policies.'),
      );
    },
    REPORT_VIEWED(message, _sender, sendResponse) {
      s.handleReportViewed(message.sessionId, sendResponse);
    },
    LOG_ERROR(message, _sender, sendResponse) {
      logError(message.payload || {}).then(() => replyOk(sendResponse));
    },
    CONTENT_EVENT(message, sender, sendResponse) {
      s.handleContentEvent(message.payload, sender.tab?.id);
      replyOk(sendResponse);
    },
    CHECKIN_ANSWER(message, sender, sendResponse) {
      s.checkins.answer(message, sender).then(sendResponse, (error) => {
        sendResponse({ ok: false, error: error.message || 'Check-in answer failed.' });
      });
    },
    INTERVENTION_TRANSITION(message, sender, sendResponse) {
      s.handleInterventionTransition(message, sender).then((result) => {
        sendResponse(result);
        void s.syncLockClock();
      }, (error) => {
        sendResponse({ ok: false, error: error.message || 'Intervention transition failed.' });
      });
    },
    TEST_INTERVENTION(_message, sender, sendResponse, epoch) {
      chrome.storage.local.get(['activeSession', 'trackingEnabled'], (result) => {
        if (result.trackingEnabled === false) {
          sendResponse({ ok: false, code: 'ERR_TRACKING_OFF', error: 'Tracking is disabled.' });
          return;
        }
        const session = result.activeSession;
        if (!session?.isActive) {
          sendResponse({ ok: false, code: 'ERR_NO_SESSION', error: 'Start a session first (Lock in on the new tab).' });
          return;
        }
        const restricted = { ok: false, code: 'ERR_TAB_RESTRICTED', error: 'Open a website first, then try the lock.' };
        testLockTab(sender).then(async (tab) => {
          if (epoch !== getStorageGeneration() || isStorageDeletionActive()) throw new Error('Data changed.');
          if (!tab) {
            sendResponse(restricted);
            return;
          }
          const lock = s.triggerIntervention('Test intervention — drift detection is working.', tab.id, { test: true });
          if (tab.bringForward) {
            if (!(await lock)?.displayed) {
              sendResponse(restricted);
              return;
            }
            await s.updateTab(tab.id, { active: true });
          }
          sendResponse({ ok: true });
        }).catch(() => sendResponse(restricted));
      });
    },
  };

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== 'object' || !HANDLED_MESSAGES.has(message.type)) {
      return false;
    }

    const page = isExtensionPage(sender);
    if ((sender?.id && sender.id !== chrome.runtime.id) || (!page && !(sender?.tab && CONTENT_MESSAGES.has(message.type)))) {
      sendResponse({ status: 'error', message: 'This operation requires an extension page.' });
      return false;
    }
    // Capture on receipt, before config reads or other callbacks. Page payloads
    // carry their original epoch; classic content events are bound on receipt.
    const epoch = message.epoch === undefined ? getStorageGeneration() : message.epoch;
    if (MUTATION_MESSAGES.has(message.type) && !Number.isSafeInteger(message.epoch)) {
      sendResponse({ status: 'error', message: 'A mutation epoch is required.' });
      return false;
    }

    if (message.type === 'DELETE_ALL_DATA') {
      s.handleSessionCleared(sendResponse);
      return true;
    }

    const handler = messageHandlers[message.type];
    s.authorityReady.then(() => {
      assertStorageEpoch(epoch);
      return s.loadConfig();
    }).then(() => {
      assertStorageEpoch(epoch);
      handler?.(message, sender, sendResponse, epoch);
    }).catch(error => sendResponse({ status: 'error', message: error.message }));
    return true; // Keep channel open for async response
  });
}
