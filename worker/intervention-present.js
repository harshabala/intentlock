import { minimizeSessionEvent } from '../heuristic-policy.js';
import { ensureMetrics } from '../session-metrics.js';
import { assertStorageCommit, getStorageGeneration } from '../storage-queue.js';
import { INTERVENTION_STATE_KEY, OVERRIDE_COOLDOWN_MS } from './constants.js';

export function installInterventionPresent(s) {
  function shouldRetryInterventionDisplay(state) {
    if (!state) return false;
    if (state.mode === 'pending') return true;
    return state.displayed === false;
  }

  s.hideInterventionsFromTabs = function hideInterventionsFromTabs() {
    chrome.runtime.sendMessage?.({ type: 'HIDE_INTERVENTION' }, () => {
      void chrome.runtime.lastError;
    });
    if (typeof chrome.tabs?.query !== 'function') return;
    chrome.tabs.query({}, (tabs) => {
      (tabs || []).forEach((tab) => {
        if (!Number.isInteger(tab.id)) return;
        chrome.tabs.sendMessage?.(tab.id, { type: 'HIDE_INTERVENTION' }, () => {
          void chrome.runtime.lastError;
        });
      });
    });
  };

  async function presentIntervention(state, session, states, key) {
    assertStorageCommit();
    const targetTabId = Number.isInteger(state.originalTabId) ? state.originalTabId : null;
    if (targetTabId) {
      const shown = await s.sendTabMessage(targetTabId, {
        type: 'SHOW_INTERVENTION',
        reason: state.reason,
        intent: session.intent || state.intent || '',
        sessionId: state.sessionId,
        nonce: state.nonce,
        state,
      });
      assertStorageCommit();
      if (!shown.error && shown.response?.shown) {
        state.mode = 'overlay';
        state.displayed = true;
        states[key] = state;
        await s.persistInterventionStates(states);
        return state;
      }
      if (shown.response?.reason === 'tracking_disabled') {
        delete states[key];
        await s.persistInterventionStates(states);
        return null;
      }
      try {
        await s.updateTab(targetTabId, { url: chrome.runtime.getURL('intervention.html') });
      } catch {
        return state;
      }
      state.mode = 'fallback';
      state.displayed = true;
      state.fallbackTabId = targetTabId;
      states[key] = state;
      await s.persistInterventionStates(states);
      return state;
    }

    if (Number.isInteger(state.fallbackTabId)) {
      try {
        await s.updateTab(state.fallbackTabId, { url: chrome.runtime.getURL('intervention.html') });
      } catch {
        return state;
      }
      state.mode = 'fallback';
      state.displayed = true;
      states[key] = state;
      await s.persistInterventionStates(states);
    }
    return state;
  }

  s.triggerIntervention = function triggerIntervention(reason, tabId = null) {
    return s.enqueueSessionMutation(async () => {
      const result = await s.storageGet(['activeSession', INTERVENTION_STATE_KEY, 'trackingEnabled']);
      if (result.trackingEnabled === false) return null;
      const session = result.activeSession;
      if (!session?.isActive) return null;

      let targetTab;
      if (Number.isInteger(tabId)) {
        targetTab = await s.getTab(tabId);
      } else {
        const tabs = await s.queryTabs({ active: true, currentWindow: true });
        targetTab = tabs.find((tab) => (
          Number.isInteger(tab.id) && s.isTrackableUrl(tab.url)
        )) || null;
      }

      const targetTabId = Number.isInteger(targetTab?.id) ? targetTab.id : null;
      const states = s.cloneInterventionStates(result[INTERVENTION_STATE_KEY]);
      const existing = s.stateForTab(states, targetTabId, session.id);
      if (existing) {
        if (!shouldRetryInterventionDisplay(existing)) return existing;
        const key = s.findStateEntry(states, existing);
        if (!key) return existing;
        existing.intent = existing.intent || session.intent || '';
        return presentIntervention(existing, session, states, key);
      }

      ensureMetrics(session);
      session.metrics.interventionCount = (session.metrics.interventionCount || 0) + 1;

      let fallbackTabId = null;
      if (!targetTabId) {
        // Create a blank tab first so the state is persisted before extension-page code runs.
        const fallbackTab = await s.createTab({ url: 'about:blank' });
        fallbackTabId = Number.isInteger(fallbackTab?.id) ? fallbackTab.id : null;
      }

      const state = {
        sessionId: session.id,
        nonce: s.createNonce(),
        reason,
        intent: session.intent || '',
        originalTabId: targetTabId,
        fallbackTabId,
        originalUrl: targetTab?.url || null,
        mode: 'pending',
        displayed: false,
        timestamp: Date.now(),
      };
      const key = s.interventionKey(session.id, targetTabId ?? fallbackTabId);
      states[key] = state;
      await s.storageSet({ activeSession: session, [INTERVENTION_STATE_KEY]: states });
      s.currentSession = session;

      return presentIntervention(state, session, states, key);
    });
  };

  s.handleOverride = function handleOverride(sessionData, epoch = getStorageGeneration()) {
    if (!sessionData) return Promise.resolve();
    if (typeof sessionData === 'object') {
      sessionData.events = s.sessionEvents(sessionData)
        .map(event => minimizeSessionEvent(event, sessionData.intent)).filter(Boolean);
    }
    return s.enqueueSessionMutation(async () => {
      await s.storageSet({ activeSession: sessionData });
      assertStorageCommit();
      s.currentSession = sessionData;

      // Set per-domain override cooldown from the most recent override event
      const events = s.sessionEvents(sessionData);
      const lastOverride = events
        .filter(e => e.actionType === 'OVERRIDE' && e.url)
        .at(-1);
      if (lastOverride && lastOverride.url) {
        const domain = s.extractDomain(lastOverride.url);
        if (domain) {
          s.overrideCooldowns.set(domain, Date.now() + OVERRIDE_COOLDOWN_MS);
          await s.storageSet({ overrideCooldowns: Array.from(s.overrideCooldowns.entries()) });
        }
      }
    }, epoch);
  };
}
