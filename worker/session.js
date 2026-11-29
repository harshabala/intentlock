import { clearDriftCache } from '../drift-cache.js';
import { clearLlmBackoff } from '../llm-backoff.js';
import {
  MAX_SESSION_HISTORY,
  SESSION_RETENTION_MS,
  sanitizeSessionHistory,
} from '../privacy-utils.js';
import {
  budgetEndsAt,
  createSessionMetrics,
  ensureMetrics,
  isSessionPaused,
  sessionPausedMs,
} from '../session-metrics.js';
import { assertStorageCommit, getStorageGeneration, isStorageDeletionActive } from '../storage-queue.js';
import { INTERVENTION_STATE_KEY } from './constants.js';

export function installSession(s) {
  // Centralized Session Ending Logic
  s.finalizeActiveSession = async function finalizeActiveSession(reflection = null, expectedSessionId = null) {
    const result = await s.storageGet(['activeSession', 'sessionHistory']);
    const session = result.activeSession;
    if (!session || !session.isActive || (expectedSessionId && session.id !== expectedSessionId)) return null;

    session.isActive = false;
    session.endTime = Date.now();
    ensureMetrics(session);
    if (reflection) {
      session.events = s.sessionEvents(session);
      session.events.push({
        timestamp: Date.now(),
        actionType: 'OVERRIDE',
        reflection,
      });
      session.metrics.overrideCount = (session.metrics.overrideCount || 0) + 1;
    }

    const entry = s.createHistoryEntry(session);
    const history = sanitizeSessionHistory([
      ...(Array.isArray(result.sessionHistory) ? result.sessionHistory : []),
      entry,
    ], { retentionMs: SESSION_RETENTION_MS, maxEntries: MAX_SESSION_HISTORY });

    session.onIntentRatio = entry.onIntentRatio;
    session.activeMs = entry.activeMs;
    session.alignedActiveMs = entry.alignedActiveMs;
    session.interventionCount = entry.interventionCount;
    session.overrideCount = entry.overrideCount;
    session.topDomains = entry.topDomains;

    await s.storageSet({ sessionHistory: history });
    await s.storageRemove(['activeSession', INTERVENTION_STATE_KEY, 'interventionState', 'overrideCooldowns', 'relatedDomainMarks', 'sessionTabGroupId']);
    s.hideInterventionsFromTabs();
    s.ungroupTabs();
    s.currentSession = null;
    s.overrideCooldowns.clear();
    s.relatedDomainMarks = {};
    chrome.alarms.clear(s.timeBudgetAlarmName);
    return session;
  };

  s.endActiveSession = function endActiveSession(reflection = null, callback = null, expectedSessionId = null, epoch = getStorageGeneration()) {
    const operation = s.enqueueSessionMutation(() => s.finalizeActiveSession(reflection, expectedSessionId), epoch);
    if (callback) operation.then(callback, error => callback(null, error));
    return operation;
  };

  // Returns true when the running budget is already exhausted. Alarms, not
  // in-memory timers, carry the deadline across service-worker restarts.
  s.scheduleBudgetAlarm = function scheduleBudgetAlarm(session) {
    chrome.alarms.clear(s.timeBudgetAlarmName);
    if (!session?.isActive || isSessionPaused(session)) return false;
    const endsAt = budgetEndsAt(session);
    if (endsAt === null) return false;
    if (endsAt <= Date.now()) return true;
    chrome.alarms.create(s.timeBudgetAlarmName, { when: endsAt });
    return false;
  };

  s.handleSessionStart = function handleSessionStart(session, epoch = getStorageGeneration()) {
    if (!session || typeof session.intent !== 'string' || !session.intent.trim() || session.intent.length > 4000 ||
        typeof session.id !== 'string' || session.id.length > 200 || !Number.isFinite(session.startTime) || session.isActive !== true ||
        (session.timeBudget != null && (!Number.isFinite(session.timeBudget) || session.timeBudget < 1 || session.timeBudget > 480))) {
      return Promise.reject(new Error('Invalid session fields.'));
    }
    return s.enqueueSessionMutation(async () => {
      ensureMetrics(session);
      if (!session.metrics || session.metrics.activeMs == null) {
        session.metrics = createSessionMetrics();
      }
      clearDriftCache();
      clearLlmBackoff();
      // A new session must evaluate even a URL checked in the previous session.
      s.lastEvaluatedUrl = null;
      s.lastEvaluatedTime = 0;
      await s.storageRemove(['llmBackoffUntil']);
      s.overrideCooldowns.clear(); // clear cooldowns on new session
      s.relatedDomainMarks = {}; // related exceptions belong only to this session
      await s.storageRemove(['overrideCooldowns', 'relatedDomainMarks']);
      await s.storageSet({ activeSession: session });
      assertStorageCommit();
      s.currentSession = session;

      s.scheduleBudgetAlarm(session);

      await s.createTabGroup(session.intent);
      return session;
    }, epoch);
  };

  s.handleSessionPause = function handleSessionPause(message, epoch) {
    if (typeof message.paused !== 'boolean') return Promise.reject(new Error('Invalid pause request.'));
    return s.enqueueSessionMutation(async () => {
      const { activeSession: session } = await s.storageGet(['activeSession']);
      if (!session?.isActive || (message.sessionId && session.id !== message.sessionId)) {
        throw new Error('There is no active session to pause.');
      }
      const now = Date.now();
      const paused = isSessionPaused(session);
      if (message.paused === paused) return session; // Repeated clicks are harmless.
      if (message.paused) {
        session.pausedAt = now;
        session.pausedMs = sessionPausedMs(session);
      } else {
        session.pausedMs = sessionPausedMs(session) + Math.max(0, now - session.pausedAt);
        session.pausedAt = null;
      }
      await s.storageSet({ activeSession: session });
      assertStorageCommit();
      s.currentSession = session;
      if (s.scheduleBudgetAlarm(session)) s.triggerIntervention("Time budget exceeded.");
      return session;
    }, epoch);
  };

  s.createTabGroup = async function createTabGroup(intent) {
    const generation = getStorageGeneration();
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tabs.length === 0) return;

      const groupId = await chrome.tabs.group({ tabIds: [tabs[0].id] });
      const groupTitle = intent.length > 24 ? intent.slice(0, 24) + '...' : intent;

      await chrome.tabGroups.update(groupId, {
        title: groupTitle,
        collapsed: false,
        color: 'grey'
      });

      if (generation !== getStorageGeneration() || isStorageDeletionActive()) return;
      s.sessionTabGroupId = groupId;
      await s.storageSet({ sessionTabGroupId: groupId });
    } catch (e) {
      console.warn("Could not create tab group:", e);
    }
  };

  s.addTabToGroup = async function addTabToGroup(tabId) {
    if (!s.sessionTabGroupId) return;
    try {
      // Verify the group still exists
      await chrome.tabGroups.get(s.sessionTabGroupId);
    } catch {
      s.ungroupTabs(); // Group closed, cleanup state
      return;
    }
    try {
      await chrome.tabs.group({ tabIds: [tabId], groupId: s.sessionTabGroupId });
    } catch (e) {
      console.warn("Could not group tab (likely closed):", e);
    }
  };

  s.ungroupTabs = function ungroupTabs() {
    s.sessionTabGroupId = null;
    // The caller owns the mutation, including cleanup of this storage key.
  };
}
