import { mergePolicyWithIntent, minimizeSessionEvent } from '../heuristic-policy.js';
import { clearDriftCache } from '../drift-cache.js';
import { clearLlmBackoff } from '../llm-backoff.js';
import {
  MAX_SESSION_HISTORY,
  SESSION_RETENTION_MS,
  sanitizeSessionHistory,
} from '../privacy-utils.js';
import {
  activeElapsedMs,
  budgetEndsAt,
  clockStoppedAt,
  createSessionMetrics,
  ensureMetrics,
  isSessionPaused,
  sessionPausedMs,
  settleLockHold,
} from '../session-metrics.js';
import { assertStorageCommit, getStorageGeneration, isStorageDeletionActive } from '../storage-queue.js';
import { BUDGET_REASON, INTERVENTION_STATE_KEY, OVERRIDE_COOLDOWN_MS } from './constants.js';

const EXTEND_MINUTES = [5, 10];
const MAX_INTENT_LENGTH = 4000;

function groupTitle(intent) {
  return intent.length > 24 ? intent.slice(0, 24) + '...' : intent;
}

export function installSession(s) {
  function traceSession(action, message, payload = {}) {
    void s.trace({ type: 'session', message, payload: { action, ...payload } });
  }

  // Runs `change` on the stored session inside one mutation. It must name the session it was meant for.
  function changeSession(sessionId, epoch, change) {
    return s.enqueueSessionMutation(async () => {
      const { activeSession: session } = await s.storageGet(['activeSession']);
      if (!session?.isActive || typeof sessionId !== 'string' || session.id !== sessionId) {
        throw new Error('This session is no longer active.');
      }
      await change(session);
      assertStorageCommit();
      s.currentSession = session;
      return session;
    }, epoch);
  }

  // Centralized Session Ending Logic
  s.finalizeActiveSession = async function finalizeActiveSession(reflection = null, expectedSessionId = null) {
    const result = await s.storageGet(['activeSession', 'sessionHistory']);
    const session = result.activeSession;
    if (!session || !session.isActive || (expectedSessionId && session.id !== expectedSessionId)) return null;

    session.isActive = false;
    session.endTime = Date.now();
    // A pause or a lock that was still open ends with the session.
    settleLockHold(session, session.endTime);
    if (Number.isFinite(session.pausedAt)) {
      session.pausedMs = sessionPausedMs(session) + Math.max(0, session.endTime - session.pausedAt);
      session.pausedAt = null;
    }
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
    session.minutes = entry.minutes;
    session.pausedMs = entry.pausedMs;
    if (Number.isFinite(entry.budgetLockCount)) session.budgetLockCount = entry.budgetLockCount;

    await s.storageSet({ sessionHistory: history });
    await s.storageRemove(['activeSession', INTERVENTION_STATE_KEY, 'interventionState', 'overrideCooldowns', 'relatedDomainMarks', 'sessionTabGroupId']);
    s.hideInterventionsFromTabs();
    s.ungroupTabs();
    s.currentSession = null;
    s.overrideCooldowns.clear();
    s.relatedDomainMarks = {};
    chrome.alarms.clear(s.timeBudgetAlarmName);
    traceSession('end', 'Session ended.');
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
    if (!session?.isActive || clockStoppedAt(session) !== null) return false;
    const endsAt = budgetEndsAt(session);
    if (endsAt === null) return false;
    if (endsAt <= Date.now()) return true;
    chrome.alarms.create(s.timeBudgetAlarmName, { when: endsAt });
    return false;
  };

  s.handleSessionStart = function handleSessionStart(session, epoch = getStorageGeneration()) {
    if (!session || typeof session.intent !== 'string' || !session.intent.trim() || session.intent.length > MAX_INTENT_LENGTH ||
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
      await s.storageRemove(['llmBackoffUntil', 'llmBackoffKind']);
      s.overrideCooldowns.clear(); // clear cooldowns on new session
      s.relatedDomainMarks = {}; // related exceptions belong only to this session
      await s.storageRemove(['overrideCooldowns', 'relatedDomainMarks']);
      await s.storageSet({ activeSession: session });
      assertStorageCommit();
      s.currentSession = session;

      s.scheduleBudgetAlarm(session);
      traceSession('start', session.timeBudget ? `Session started with a ${session.timeBudget} minute budget.` : 'Session started without a budget.',
        session.timeBudget ? { budgetMinutes: session.timeBudget } : {});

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
        settleLockHold(session, now);
        session.pausedAt = now;
        session.pausedMs = sessionPausedMs(session);
      } else {
        session.pausedMs = sessionPausedMs(session) + Math.max(0, now - session.pausedAt);
        session.pausedAt = null;
      }
      await s.storageSet({ activeSession: session });
      assertStorageCommit();
      s.currentSession = session;
      if (s.scheduleBudgetAlarm(session)) s.triggerIntervention(BUDGET_REASON);
      traceSession(message.paused ? 'pause' : 'resume', message.paused ? 'Session paused.' : 'Session resumed.');
      return session;
    }, epoch).then((session) => {
      void s.syncLockClock();
      return session;
    });
  };

  // Works while paused too: a paused timer has no alarm, and resuming schedules it from the new budget.
  s.extendSession = function extendSession({ sessionId, minutes }, epoch) {
    if (!EXTEND_MINUTES.includes(minutes)) return Promise.reject(new Error('A session can be extended by 5 or 10 minutes.'));
    return changeSession(sessionId, epoch, async (session) => {
      if (!Number.isFinite(session.timeBudget) || session.timeBudget <= 0) throw new Error('This session has no time budget to extend.');
      const elapsed = activeElapsedMs(session);
      // Past the budget the minutes count from now, so the extension is always the time the user asked for.
      session.timeBudget = (elapsed >= session.timeBudget * 60000 ? Math.ceil(elapsed / 60000) : session.timeBudget) + minutes;
      await s.storageSet({ activeSession: session });
      await s.releaseBudgetLocks(session.id);
      s.scheduleBudgetAlarm(session);
      traceSession('extend', `Budget extended by ${minutes} minutes.`, { minutes, budgetMinutes: session.timeBudget });
    });
  };

  s.refineIntent = function refineIntent({ sessionId, intent }, epoch) {
    const next = typeof intent === 'string' ? intent.trim() : '';
    if (!next || next.length > MAX_INTENT_LENGTH) return Promise.reject(new Error('Enter what you want to work on.'));
    return changeSession(sessionId, epoch, async (session) => {
      if (session.intent === next) return;
      session.intent = next;
      if (session.heuristicPolicy) {
        // An unclear intent falls back to the user's work mode, not to the category of the old wording.
        const stored = (await s.storageGet(['heuristicPolicy'])).heuristicPolicy;
        session.heuristicPolicy = mergePolicyWithIntent(next, { ...session.heuristicPolicy, intentCategoryId: stored?.intentCategoryId || null });
      }
      // Verdicts about the old wording say nothing about the new one.
      session.events = s.sessionEvents(session)
        .map(({ intentMatch: _old, ...event }) => minimizeSessionEvent(event, next)).filter(Boolean);
      delete session.lastCheck;
      clearDriftCache();
      s.lastEvaluatedUrl = null;
      s.lastEvaluatedTime = 0;
      await s.storageSet({ activeSession: session });
      traceSession('refine', 'Intent rewritten.');
      if (s.sessionTabGroupId) {
        await chrome.tabGroups.update(s.sessionTabGroupId, { title: groupTitle(next) })
          .catch(error => console.warn('Could not rename the tab group:', error));
      }
    });
  };

  // The same cooldown an override grants. A lock that is already up still needs its own answer.
  s.grantException = function grantException({ sessionId, host: rawHost, minutes }, epoch) {
    const host = s.cleanHost(rawHost);
    if (!host || minutes !== OVERRIDE_COOLDOWN_MS / 60000) return Promise.reject(new Error('Choose one site to allow for 5 minutes.'));
    return changeSession(sessionId, epoch, async (session) => {
      const now = Date.now();
      ensureMetrics(session).overrideCount += 1;
      session.events = s.sessionEvents(session);
      session.events.push({ timestamp: now, actionType: 'OVERRIDE', url: null, hostname: host, source: 'exception' });
      if (session.events.length > 50) session.events.shift();
      const cooldowns = new Map(s.overrideCooldowns).set(host, now + OVERRIDE_COOLDOWN_MS);
      await s.storageSet({ activeSession: session, overrideCooldowns: Array.from(cooldowns.entries()) });
      s.overrideCooldowns.set(host, cooldowns.get(host));
      s.traceGrace('exception', host);
    });
  };

  s.createTabGroup = async function createTabGroup(intent) {
    const generation = getStorageGeneration();
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tabs.length === 0) return;

      const groupId = await chrome.tabs.group({ tabIds: [tabs[0].id] });

      await chrome.tabGroups.update(groupId, {
        title: groupTitle(intent),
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
    // A tab in a group, the user's own or another extension's, stays where it is.
    const tab = await s.getTab(tabId);
    if (!tab || (tab.groupId ?? -1) !== -1) return;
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
