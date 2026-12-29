// background.js — service worker entry. Behavior lives in worker/.
import { CHECKIN_GRACE_MS, createCheckinController } from './checkin-controller.js';
import { minimizeSessionEvent } from './heuristic-policy.js';
import { registerBackoffCallback } from './llm-backoff.js';
import { registerErrorLogAuthority } from './error-log.js';
import { applyStorageCommand, migrateKeys } from './storage-authority.js';
import {
  getStorageGeneration,
  initializeStorageAuthority,
  isStorageDeletionActive,
} from './storage-queue.js';
import { createWorkerState } from './worker/state.js';
import { installChrome } from './worker/chrome.js';
import { installDomain } from './worker/domain.js';
import { installHistory } from './worker/history.js';
import { installInterventionState } from './worker/intervention-state.js';
import { installInterventionPresent } from './worker/intervention-present.js';
import { installLockClock } from './worker/lock-clock.js';
import { installLockWarning } from './worker/lock-warning.js';
import { installSession } from './worker/session.js';
import { installRetention } from './worker/retention.js';
import { installConfig } from './worker/config.js';
import { installDrift } from './worker/drift.js';
import { installContentEvents } from './worker/content-events.js';
import { installTrace } from './worker/trace.js';
import { installEngine } from './worker/engine.js';
import { installMessages } from './worker/messages.js';
import { installListeners } from './worker/listeners.js';

const s = createWorkerState();
installChrome(s);
installDomain(s);
installHistory(s);
installInterventionState(s);
installInterventionPresent(s);
installSession(s);
installLockClock(s);
installLockWarning(s);
installRetention(s);
installConfig(s);
installDrift(s);
installContentEvents(s);
installTrace(s);
installEngine(s);

registerBackoffCallback((until, kind) => {
  const generation = getStorageGeneration();
  void s.enqueueSessionMutation(() => {
    if (generation !== getStorageGeneration() || isStorageDeletionActive()) return;
    return s.storageSet({ llmBackoffUntil: until, llmBackoffKind: kind });
  });
});

s.checkins = createCheckinController({
  enqueue: (operation) => s.enqueueSessionMutation(operation),
  storageGet: s.storageGet,
  storageSet: s.storageSet,
  sendTabMessage: s.sendTabMessage,
  getTab: s.getTab,
  removeTab: s.removeTab,
  goBack: s.goBackTab,
  minimizeEvent: minimizeSessionEvent,
  extractDomain: s.extractDomain,
  createId: s.createNonce,
  onAnswer: (result) => {
    s.traceCheckinAnswer(result);
    if (!result.warned || result.answer !== 'quick') return;
    // A quick check must hold back the lock it was warned about, not only the next check-in.
    s.overrideCooldowns.set(result.host, Date.now() + CHECKIN_GRACE_MS);
    void s.enqueueSessionMutation(() => s.storageSet({ overrideCooldowns: Array.from(s.overrideCooldowns.entries()) }));
  },
});

installMessages(s);
installListeners(s);

export function getInMemoryState() {
  return {
    currentSession: s.currentSession,
    trackingEnabled: s.trackingEnabled,
    customDistractionSites: s.customDistractionSites,
    heuristicPolicy: s.heuristicPolicy,
    sessionTabGroupId: s.sessionTabGroupId,
    isCurrentlyIdle: s.isCurrentlyIdle,
    lastIdleTime: s.lastIdleTime,
    overrideCooldowns: s.overrideCooldowns,
  };
}

export function reloadConfig() {
  return s.reloadConfig();
}

export function loadConfig() {
  return s.loadConfig();
}

export function createHistoryEntry(session) {
  return s.createHistoryEntry(session);
}

export function triggerIntervention(reason, tabId = null) {
  return s.triggerIntervention(reason, tabId);
}

export function isTrackableUrl(url) {
  return s.isTrackableUrl(url);
}

// Revival must finish an interrupted deletion before configuration or migration
// can collect, restore an alarm, or write anything personal.
registerErrorLogAuthority(applyStorageCommand);
s.authorityReady = initializeStorageAuthority(s.fencePrivateState);
s.authorityReady.then(async () => {
  await migrateKeys(getStorageGeneration());
  await s.loadConfig();
}).catch(() => { s.fencePrivateState(); });
