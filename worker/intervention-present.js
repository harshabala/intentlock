import { minimizeSessionEvent } from '../heuristic-policy.js';
import { activeElapsedMs, ensureMetrics } from '../session-metrics.js';
import { assertStorageCommit, getStorageGeneration } from '../storage-queue.js';
import { BUDGET_REASON, INTERVENTION_STATE_KEY, OVERRIDE_COOLDOWN_MS } from './constants.js';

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

  // What the lock screen needs to explain itself, next to the reason text.
  function describeLock(session, reason, host, decision) {
    const kind = reason === BUDGET_REASON ? 'budget' : decision?.reason === 'blocked_category' ? 'policy' : 'drift';
    const rule = kind === 'policy' && host ? s.blockRule(host, session.heuristicPolicy || s.heuristicPolicy) : null;
    const timed = Number.isFinite(session.timeBudget) && session.timeBudget > 0;
    return {
      kind,
      category: kind === 'budget' || rule?.source === 'custom' ? null : s.siteCategoryLabel(host),
      ...(rule ? { rule } : {}),
      timeLeftMs: timed ? Math.max(0, session.timeBudget * 60000 - activeElapsedMs(session)) : null,
    };
  }

  function traceLock(state, host, check) {
    const { kind, category, rule } = state;
    void s.trace({
      type: 'screen_block', host, score: check?.score ?? null, verdict: check?.verdict ?? null,
      engine: check?.engine ?? null, ms: check?.ms ?? null, message: state.reason,
      payload: { action: 'screen_block', kind, ...(category ? { category } : {}), ...(rule ? { rule: rule.source, pattern: rule.pattern } : {}) },
    });
  }

  s.triggerIntervention = async function triggerIntervention(...args) {
    const state = await placeLock(...args);
    if (state) void s.syncLockClock();
    return state;
  };

  function placeLock(reason, tabId = null, { decision = null, check = null, test = false } = {}) {
    return s.enqueueSessionMutation(async () => {
      const result = await s.storageGet(['activeSession', INTERVENTION_STATE_KEY, 'trackingEnabled']);
      if (result.trackingEnabled === false) return null;
      const session = result.activeSession;
      if (!session?.isActive) return null;
      // "Continue anyway" stands until the budget changes, so neither a pause nor a worker restart brings the lock back.
      if (reason === BUDGET_REASON && session.budgetAccepted === session.timeBudget) return null;

      let targetTab;
      if (Number.isInteger(tabId)) {
        targetTab = await s.getTab(tabId);
        // Closing the tab is leaving the page. Nothing is left to lock.
        if (!targetTab) return null;
      } else {
        const tabs = await s.queryTabs({ active: true, currentWindow: true });
        targetTab = tabs.find((tab) => (
          Number.isInteger(tab.id) && s.isTrackableUrl(tab.url)
        )) || null;
      }

      // The tab can move on while a check is running. Never lock a page for what the previous one did.
      const host = s.tabHost(targetTab);
      if (check?.host && targetTab && host !== check.host) return null;

      const targetTabId = Number.isInteger(targetTab?.id) ? targetTab.id : null;
      const states = s.cloneInterventionStates(result[INTERVENTION_STATE_KEY]);
      let existing = s.stateForTab(states, targetTabId, session.id);
      if (s.hasLeftLock(existing, targetTab)) {
        delete states[s.findStateEntry(states, existing)];
        existing = null;
      }
      if (existing) {
        if (!shouldRetryInterventionDisplay(existing)) return existing;
        const key = s.findStateEntry(states, existing);
        if (!key) return existing;
        existing.intent = existing.intent || session.intent || '';
        return presentIntervention(existing, session, states, key);
      }

      ensureMetrics(session);
      // Trying the lock is not drifting.
      if (!test) session.metrics.interventionCount = (session.metrics.interventionCount || 0) + 1;

      // Part of interventionCount. A session started before this count existed stays without it: unknown, not zero.
      if (reason === BUDGET_REASON && Number.isFinite(session.metrics.budgetLockCount)) session.metrics.budgetLockCount++;

      let fallbackTabId = null;
      if (!targetTabId) {
        // Create a blank tab first so the state is persisted before extension-page code runs.
        const fallbackTab = await s.createTab({ url: 'about:blank' });
        fallbackTabId = Number.isInteger(fallbackTab?.id) ? fallbackTab.id : null;
      }

      const state = {
        ...describeLock(session, reason, host, decision),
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
      traceLock(state, host, check);

      return presentIntervention(state, session, states, key);
    });
  }

  s.traceGrace = function traceGrace(action, host) {
    const minutes = OVERRIDE_COOLDOWN_MS / 60000;
    const message = {
      override: `${minutes} minutes allowed after a written reflection.`,
      'mark-related': 'You said this site is related to your task.',
      exception: `You allowed this site for ${minutes} minutes.`,
    }[action];
    void s.trace({ type: 'user_block', host, message, payload: { action, minutes } });
  };

  // Ends the budget locks of a session whose budget was extended, and gives the tabs back.
  s.releaseBudgetLocks = async function releaseBudgetLocks(sessionId) {
    const states = s.cloneInterventionStates((await s.storageGet([INTERVENTION_STATE_KEY]))[INTERVENTION_STATE_KEY]);
    const released = Object.entries(states).filter(([, state]) => (
      state?.sessionId === sessionId && (state.kind === 'budget' || state.reason === BUDGET_REASON)
    ));
    if (!released.length) return;
    for (const [key] of released) delete states[key];
    await s.persistInterventionStates(states);
    for (const [, state] of released) {
      if (Number.isInteger(state.fallbackTabId)) {
        const url = s.isTrackableUrl(state.originalUrl) ? state.originalUrl : chrome.runtime.getURL('newtab.html');
        await s.updateTab(state.fallbackTabId, { url }).catch(() => {});
      } else if (Number.isInteger(state.originalTabId)) {
        void s.sendTabMessage(state.originalTabId, { type: 'HIDE_INTERVENTION' });
      }
    }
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
          s.traceGrace('override', domain);
        }
      }
    }, epoch);
  };
}
