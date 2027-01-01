import { checkinState } from '../checkin-controller.js';
import { sessionAlignKey } from '../drift-decision.js';
import { INTERVENTION_STATE_KEY, LOCK_WARNING_ALARM, LOCK_WARNING_MS } from './constants.js';

// Balanced lock strength: a check-in card counts down before a drift lock. The deadline is stored with the
// session and carried by an alarm, so it survives a worker restart, and reloading the page does not reset it.
export function installLockWarning(s) {
  // Sites the user blocks lock at once, in every lock strength.
  function wantsWarning(session, tabId, decision) {
    const policy = session.heuristicPolicy || s.heuristicPolicy;
    return Number.isInteger(tabId) && (policy?.strictness || 'balanced') === 'balanced' && decision?.reason !== 'blocked_category';
  }

  // Returns true while a warning stands in for the lock.
  function warn(reason, tabId, { decision, check }) {
    return s.enqueueSessionMutation(async () => {
      const result = await s.storageGet(['activeSession', INTERVENTION_STATE_KEY, 'trackingEnabled']);
      const session = result.activeSession;
      if (result.trackingEnabled === false || !session?.isActive || !wantsWarning(session, tabId, decision)) return false;
      const tab = await s.getTab(tabId);
      const lock = s.stateForTab(s.cloneInterventionStates(result[INTERVENTION_STATE_KEY]), tabId, session.id);
      if (lock && !s.hasLeftLock(lock, tab)) return false;

      const host = s.tabHost(tab);
      // The tab moved on while the check ran; its new page gets its own check.
      if (check?.host && check.host !== host) return true;
      if (!host) return false;

      const now = Date.now();
      const warnings = { ...session.lockWarnings };
      const known = warnings[host];
      const state = checkinState(session);
      const save = () => s.storageSet({ activeSession: { ...session, checkins: state, lockWarnings: warnings } });
      if (known && known.lockAt <= now) {
        delete warnings[host];
        await save();
        return false;
      }
      if (known && state.pending[tabId]?.lockAt && state.pending[tabId].host === host) return true;

      const lockAt = known?.lockAt ?? now + LOCK_WARNING_MS;
      const id = s.createNonce();
      warnings[host] = { lockAt, reason, check: check || { host }, tabIds: [...new Set([...(known?.tabIds || []), tabId])] };
      state.pending = { ...state.pending, [tabId]: { id, key: sessionAlignKey(tab.url), host, url: tab.url, at: now, lockAt } };
      await save();
      const shown = await s.sendTabMessage(tabId, { type: 'SHOW_CHECKIN', id, why: reason, lockAt });
      if (shown.error || !shown.response?.shown) {
        delete state.pending[tabId];
        delete warnings[host];
        await save();
        return false;
      }
      chrome.alarms.create(`${LOCK_WARNING_ALARM}${host}`, { when: lockAt });
      return true;
    });
  }

  /** The page in this tab turned out to fit the task, so its countdown stops. Other tabs keep theirs. */
  s.cancelLockWarning = function cancelLockWarning(tabId, host) {
    return s.enqueueSessionMutation(async () => {
      const { activeSession: session } = await s.storageGet(['activeSession']);
      const warning = session?.isActive ? session.lockWarnings?.[host] : null;
      if (!warning?.tabIds?.includes(tabId)) return;
      warning.tabIds = warning.tabIds.filter((id) => id !== tabId);
      if (!warning.tabIds.length) {
        delete session.lockWarnings[host];
        chrome.alarms.clear(`${LOCK_WARNING_ALARM}${host}`);
      }
      if (session.checkins?.pending?.[tabId]?.lockAt) delete session.checkins.pending[tabId];
      await s.storageSet({ activeSession: session });
      await s.sendTabMessage(tabId, { type: 'HIDE_CHECKIN' });
    });
  };

  s.lockOrWarn = async function lockOrWarn(reason, tabId, details = {}) {
    if (await warn(reason, tabId, details)) return null;
    return s.triggerIntervention(reason, tabId, details);
  };

  /** The countdown for a site ran out: lock each warned tab that is still on it. */
  s.handleLockWarningDue = async function handleLockWarningDue(host) {
    const due = await s.enqueueSessionMutation(async () => {
      const { activeSession: session } = await s.storageGet(['activeSession']);
      const warning = session?.isActive ? session.lockWarnings?.[host] : null;
      if (!warning) return null;
      if (warning.lockAt > Date.now() + 1000) {
        chrome.alarms.create(`${LOCK_WARNING_ALARM}${host}`, { when: warning.lockAt });
        return null;
      }
      delete session.lockWarnings[host];
      for (const [tabId, pending] of Object.entries(session.checkins?.pending || {})) {
        if (pending.lockAt && pending.host === host) delete session.checkins.pending[tabId];
      }
      await s.storageSet({ activeSession: session });
      return warning;
    });
    for (const tabId of due?.tabIds || []) await s.triggerIntervention(due.reason, tabId, { check: due.check });
  };
}
