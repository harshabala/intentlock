import {
  buildDefaultPolicy,
  migrateLegacyDistractionSites,
} from '../heuristic-policy.js';
import { getEffectiveDistractionSites, DEFAULT_DISTRACTION_SITES } from '../distraction-sites.js';
import { BUDGET_REASON } from './constants.js';
import { clearDriftCache } from '../drift-cache.js';
import { clearLlmBackoff, setQuotaBackoff } from '../llm-backoff.js';
import { ensureMetrics } from '../session-metrics.js';
import { deleteStorageData, getStorageGeneration, isStorageDeletionActive } from '../storage-queue.js';

export function installConfig(s) {
  s.loadConfig = function loadConfig() {
    if (isStorageDeletionActive()) return Promise.resolve();
    if (s.configPromise) return s.configPromise;
    const generation = getStorageGeneration();
    const pending = new Promise((resolve) => {
      chrome.storage.local.get([
        'activeSession', 'trackingEnabled', 'customDistractionSites',
        'sessionTabGroupId', 'isCurrentlyIdle', 'lastIdleTime',
        'overrideCooldowns', 'heuristicPolicy', 'llmBackoffUntil', 'llmBackoffKind',
        'relatedDomainMarks', 'sessionHistory', 'iconDark'
      ], (result) => {
        const data = result || {};
        if (generation !== getStorageGeneration() || isStorageDeletionActive()) {
          if (s.configPromise === pending) s.configPromise = null;
          resolve();
          return;
        }
        // Startup enforces retention in storage, not only when a page displays it.
        void s.enqueueSessionMutation(async () => {
          if (generation !== getStorageGeneration() || isStorageDeletionActive()) return;
          await s.applyRetention();
        });
        if (s.isSessionExpired(data.activeSession)) {
          s.currentSession = null;
        } else if (data.activeSession && data.activeSession.isActive) {
          s.currentSession = data.activeSession;
          ensureMetrics(s.currentSession);

          // Restore the budget alarm from persisted state. A corrupted budget
          // is ignored and a paused timer has no alarm.
          if (s.scheduleBudgetAlarm(s.currentSession)) {
            s.triggerIntervention(BUDGET_REASON);
          }
        } else {
          s.currentSession = null;
        }
        // Chrome forgets a changed toolbar icon when the browser restarts.
        if (typeof data.iconDark === 'boolean') s.applyIcon(data.iconDark);
        s.trackingEnabled = data.trackingEnabled !== undefined ? data.trackingEnabled : true;
        s.customDistractionSites = getEffectiveDistractionSites(data.customDistractionSites);
        if (data.heuristicPolicy && data.heuristicPolicy.version === 1) {
          s.heuristicPolicy = data.heuristicPolicy;
        } else if (data.customDistractionSites) {
          s.heuristicPolicy = migrateLegacyDistractionSites(data.customDistractionSites);
          void s.enqueueSessionMutation(() => {
            if (generation !== getStorageGeneration() || isStorageDeletionActive()) return;
            return s.storageSet({ heuristicPolicy: s.heuristicPolicy });
          });
        } else {
          s.heuristicPolicy = buildDefaultPolicy('deep_work', 'balanced');
        }
        s.sessionTabGroupId = data.sessionTabGroupId !== undefined ? data.sessionTabGroupId : null;
        s.isCurrentlyIdle = data.isCurrentlyIdle !== undefined ? data.isCurrentlyIdle : false;
        s.lastIdleTime = data.lastIdleTime !== undefined ? data.lastIdleTime : 0;
        if (Array.isArray(data.overrideCooldowns)) {
          s.overrideCooldowns.clear();
          data.overrideCooldowns.forEach((entry) => {
            if (Array.isArray(entry) && entry.length === 2) {
              s.overrideCooldowns.set(entry[0], entry[1]);
            }
          });
        } else {
          s.overrideCooldowns.clear();
        }
        if (data.llmBackoffUntil && data.llmBackoffUntil > Date.now()) {
          setQuotaBackoff({ retryAfterMs: data.llmBackoffUntil - Date.now(), kind: data.llmBackoffKind });
        }
        s.relatedDomainMarks = (data.relatedDomainMarks && typeof data.relatedDomainMarks === 'object')
          ? data.relatedDomainMarks
          : {};
        resolve();
      });
    });
    s.configPromise = pending;
    return s.configPromise;
  };

  s.reloadConfig = function reloadConfig() {
    s.configPromise = null;
    return s.loadConfig();
  };

  s.applyIcon = function applyIcon(dark) {
    if (s.iconDark === dark || typeof chrome.action?.setIcon !== 'function') return;
    s.iconDark = dark;
    const folder = `icons/${dark ? 'dark' : 'light'}`;
    chrome.action.setIcon({ path: { 16: `${folder}/16.png`, 32: `${folder}/32.png`, 48: `${folder}/48.png`, 128: `${folder}/128.png` } },
      () => { void chrome.runtime.lastError; });
  };

  s.setIconTheme = async function setIconTheme(dark, epoch) {
    if (typeof dark !== 'boolean') throw new Error('Invalid icon theme.');
    s.applyIcon(dark);
    // Every page reports this when it opens; only a change is worth a write.
    await s.enqueueSessionMutation(async () => {
      if ((await s.storageGet(['iconDark'])).iconDark !== dark) await s.storageSet({ iconDark: dark });
    }, epoch);
  };

  s.fencePrivateState = function fencePrivateState() {
    s.hideInterventionsFromTabs();
    s.currentSession = null;
    s.trackingEnabled = false;
    s.customDistractionSites = [...DEFAULT_DISTRACTION_SITES];
    s.sessionTabGroupId = null;
    s.heuristicPolicy = null;
    s.isCurrentlyIdle = false;
    s.lastIdleTime = 0;
    s.relatedDomainMarks = {};
    s.overrideCooldowns.clear();
    s.contentEventBuckets.clear();
    s.pageSignals.clear();
    clearDriftCache();
    clearLlmBackoff();
    s.lastEvaluatedUrl = null;
    s.lastEvaluatedTime = 0;
    chrome.alarms.clear(s.timeBudgetAlarmName);
    s.configPromise = null;
  };

  s.handleSessionCleared = function handleSessionCleared(sendResponse) {
    chrome.runtime.sendMessage?.({ type: 'DATA_DELETION_STARTED' }, () => { void chrome.runtime.lastError; });
    deleteStorageData(s.fencePrivateState).then(async () => {
      s.fencePrivateState();
      s.authorityReady = Promise.resolve();
      await s.reloadConfig();
      chrome.runtime.sendMessage?.({ type: 'DATA_DELETED', epoch: getStorageGeneration() }, () => { void chrome.runtime.lastError; });
      sendResponse({ status: 'ok' });
    }, error => {
      sendResponse({ status: 'error', message: error.message || 'Unable to delete IntentLock data.' });
    });
  };
}
