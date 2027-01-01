import { minimizeSessionEvent } from '../heuristic-policy.js';
import { ensureMetrics } from '../session-metrics.js';
import { assertStorageEpoch, getStorageGeneration } from '../storage-queue.js';
import {
  BUDGET_REASON,
  COMPLETED_TRANSITION_KEY,
  INTERVENTION_STATE_KEY,
  MAX_COMPLETED_TRANSITIONS,
  OVERRIDE_COOLDOWN_MS,
} from './constants.js';

export function installInterventionState(s) {
  s.interventionKey = function interventionKey(sessionId, tabId) {
    return `${sessionId}:${tabId ?? 'fallback'}`;
  };

  function cloneInterventionStates(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return { ...value };
  }

  function stateTabIds(state) {
    return [state?.originalTabId, state?.fallbackTabId].filter((id) => Number.isInteger(id));
  }

  function stateOwnsTab(state, tabId) {
    if (!state || !Number.isInteger(tabId)) return false;
    if (state.mode === 'fallback' && Number.isInteger(state.fallbackTabId)) {
      return state.fallbackTabId === tabId;
    }
    if (state.mode === 'pending' && Number.isInteger(state.fallbackTabId)) {
      return state.fallbackTabId === tabId || state.originalTabId === tabId;
    }
    return state.originalTabId === tabId;
  }

  function stateForTab(states, tabId, sessionId = null, nonce = null) {
    return Object.values(states).find((state) => (
      state &&
      (!sessionId || state.sessionId === sessionId) &&
      (!nonce || state.nonce === nonce) &&
      stateTabIds(state).includes(tabId)
    )) || null;
  }

  // A lock belongs to the site it was placed on. Once its tab shows another site, that page gets a check of
  // its own. Only the lock for a spent budget goes along.
  function hasLeftLock(state, tab) {
    if (!state || state.kind === 'budget' || state.reason === BUDGET_REASON || !/^https?:/i.test(tab?.url || '')) return false;
    const host = s.extractDomain(state.originalUrl);
    const hostname = s.extractDomain(tab.url);
    return Boolean(host && hostname) && host !== hostname;
  }

  s.persistInterventionStates = async function persistInterventionStates(states) {
    const entries = Object.keys(states);
    if (entries.length === 0) {
      await s.storageRemove(INTERVENTION_STATE_KEY);
    } else {
      await s.storageSet({ [INTERVENTION_STATE_KEY]: states });
    }
  };

  function transitionKey(sessionId, nonce, transition) {
    return `${sessionId}:${nonce}:${transition}`;
  }

  function pruneOldestEntries(record, max, timeKey) {
    const keys = Object.keys(record);
    if (keys.length <= max) return record;
    keys
      .sort((a, b) => (record[a][timeKey] || 0) - (record[b][timeKey] || 0))
      .slice(0, keys.length - max)
      .forEach((oldKey) => delete record[oldKey]);
    return record;
  }

  function rememberCompletedTransition(completed, key, tabId, closeTab = false) {
    const next = {
      ...completed,
      [key]: { tabId, closeTab, completedAt: Date.now() },
    };
    return pruneOldestEntries(next, MAX_COMPLETED_TRANSITIONS, 'completedAt');
  }

  function findStateEntry(states, state) {
    return Object.entries(states).find(([, candidate]) => candidate === state)?.[0] || null;
  }

  s.getInterventionStateForTab = async function getInterventionStateForTab(tabId, epoch = getStorageGeneration()) {
    if (!Number.isInteger(tabId)) return null;
    const result = await s.storageGet(['activeSession', INTERVENTION_STATE_KEY, 'trackingEnabled']);
    assertStorageEpoch(epoch);
    if (result.trackingEnabled === false) return null;
    if (!result.activeSession?.isActive) return null;
    const find = (stored) => stateForTab(cloneInterventionStates(stored[INTERVENTION_STATE_KEY]), tabId, result.activeSession.id);
    const state = find(result);
    if (!state || !hasLeftLock(state, await s.getTab(tabId))) return state;
    await s.enqueueSessionMutation(async () => {
      const states = cloneInterventionStates((await s.storageGet([INTERVENTION_STATE_KEY]))[INTERVENTION_STATE_KEY]);
      const key = Object.keys(states).find((candidate) => states[candidate]?.nonce === state.nonce);
      if (!key) return;
      delete states[key];
      await s.persistInterventionStates(states);
    }, epoch);
    void s.syncLockClock();
    return null;
  };

  s.handleInterventionTransition = async function handleInterventionTransition(message, sender) {
    const tabId = Number.isInteger(sender?.tab?.id) ? sender.tab.id : message.tabId;
    if (!Number.isInteger(tabId)) {
      return { ok: false, error: 'Intervention transitions require a tab.' };
    }

    return s.enqueueSessionMutation(async () => {
      const result = await s.storageGet([
        'activeSession',
        INTERVENTION_STATE_KEY,
        'relatedDomainMarks',
        COMPLETED_TRANSITION_KEY,
        'trackingEnabled',
      ]);
      const session = result.activeSession;
      const states = cloneInterventionStates(result[INTERVENTION_STATE_KEY]);
      const completed = cloneInterventionStates(result[COMPLETED_TRANSITION_KEY]);
      if (result.trackingEnabled === false) {
        return { ok: false, error: 'Tracking is disabled.' };
      }
      const transition = message.transition;
      const completedKey = transitionKey(message.sessionId, message.nonce, transition);
      if (!session?.isActive && completed[completedKey]?.tabId === tabId) {
        return { ok: true, transition, idempotent: true, closeTab: Boolean(completed[completedKey].closeTab) };
      }
      const state = stateForTab(states, tabId, message.sessionId, message.nonce);
      if (!session?.isActive || !state || session.id !== message.sessionId || !stateOwnsTab(state, tabId)) {
        return { ok: false, error: 'This intervention is stale or belongs to another tab.' };
      }

      const stateEntry = findStateEntry(states, state);
      if (!stateEntry) return { ok: false, error: 'This intervention is no longer pending.' };

      if (!['override', 'mark-related', 'end-session', 'close-tab', 'return-to-session'].includes(transition)) {
        return { ok: false, error: 'Unsupported intervention transition.' };
      }

      const reflection = typeof message.reflection === 'string' ? message.reflection.trim().slice(0, 2000) : '';
      if ((transition === 'override' || transition === 'mark-related') && !reflection) {
        return { ok: false, error: 'A reflection is required to continue.' };
      }

      if (transition === 'end-session') {
        const endedSession = await s.finalizeActiveSession(null, state.sessionId);
        if (!endedSession) return { ok: false, error: 'The session has already ended.' };
        const nextCompleted = rememberCompletedTransition(
          completed,
          completedKey,
          tabId,
          state.mode === 'fallback',
        );
        await s.storageSet({ [COMPLETED_TRANSITION_KEY]: nextCompleted });
        return {
          ok: true,
          transition,
          session: endedSession,
          closeTab: state.mode === 'fallback',
        };
      }

      if (transition === 'close-tab' || transition === 'return-to-session') {
        const closing = transition === 'close-tab';
        try {
          if (closing) await s.removeTab(tabId);
          else await s.updateTab(tabId, { url: chrome.runtime.getURL('newtab.html') });
        } catch (error) {
          return { ok: false, error: error.message || (closing ? 'Unable to close the locked tab.' : 'Unable to open your session in this tab.') };
        }
        delete states[stateEntry];
        await s.persistInterventionStates(states);
        const host = s.extractDomain(state.originalUrl);
        void s.trace({
          type: 'user_block', host,
          message: closing ? 'You closed the locked tab.' : 'You went back to your session.', payload: { action: transition },
        });
        return closing ? { ok: true, transition, closeTab: true } : { ok: true, transition };
      }

      delete states[stateEntry];

      ensureMetrics(session);
      const originalUrl = state.originalUrl || null;
      session.metrics.overrideCount = (session.metrics.overrideCount || 0) + 1;
      session.events = s.sessionEvents(session);
      session.events.push(minimizeSessionEvent({
        timestamp: Date.now(),
        actionType: 'OVERRIDE',
        url: originalUrl,
        hostname: s.extractDomain(originalUrl),
        reflection: reflection || null,
        source: 'intervention',
      }, session.intent));

      const pastBudget = state.kind === 'budget' || state.reason === BUDGET_REASON;
      if (pastBudget) session.budgetAccepted = session.timeBudget;

      const values = { activeSession: session };
      if (message.markRelated || transition === 'mark-related') {
        const host = s.extractDomain(originalUrl);
        if (host) {
          const marks = { ...(result.relatedDomainMarks || s.relatedDomainMarks || {}) };
          const previous = marks[host] || { count: 0, lastMarkedAt: 0 };
          marks[host] = { count: (previous.count || 0) + 1, lastMarkedAt: Date.now() };
          pruneOldestEntries(marks, 200, 'lastMarkedAt');
          s.relatedDomainMarks = marks;
          values.relatedDomainMarks = marks;
        }
      }

      const domain = s.extractDomain(originalUrl);
      if (domain) {
        s.overrideCooldowns.set(domain, Date.now() + OVERRIDE_COOLDOWN_MS);
        values.overrideCooldowns = Array.from(s.overrideCooldowns.entries());
      }

      await s.storageSet(values);
      await s.persistInterventionStates(states);
      if (pastBudget) await s.releaseBudgetLocks(session.id);
      s.currentSession = session;
      s.traceGrace(values.relatedDomainMarks ? 'mark-related' : 'override', domain);
      return { ok: true, transition, session, state };
    });
  };

  s.cloneInterventionStates = cloneInterventionStates;
  s.stateOwnsTab = stateOwnsTab;
  s.stateForTab = stateForTab;
  s.hasLeftLock = hasLeftLock;
  s.findStateEntry = findStateEntry;
}
