import { isSessionPaused, settleLockHold } from '../session-metrics.js';
import { INTERVENTION_STATE_KEY } from './constants.js';

// The time budget waits while a lock is on screen. A locked tab in the background does not stop it,
// and neither does the lock that says the budget ran out.
export function installLockClock(s) {
  async function lockOnScreen(states, sessionId) {
    const locks = Object.values(states).filter(state => state?.sessionId === sessionId && state.displayed && state.kind !== 'budget');
    if (!locks.length) return false;
    const tabs = await s.queryTabs({ active: true, lastFocusedWindow: true });
    return tabs.some(tab => locks.some(state => s.stateOwnsTab(state, tab.id)));
  }

  s.syncLockClock = function syncLockClock() {
    return s.enqueueSessionMutation(async () => {
      const result = await s.storageGet(['activeSession', INTERVENTION_STATE_KEY]);
      const session = result.activeSession;
      if (!session?.isActive) return;
      const held = Number.isFinite(session.lockedAt);
      const hold = !isSessionPaused(session) && await lockOnScreen(s.cloneInterventionStates(result[INTERVENTION_STATE_KEY]), session.id);
      if (hold === held) return;
      if (hold) session.lockedAt = Date.now();
      else settleLockHold(session);
      await s.storageSet({ activeSession: session });
      s.currentSession = session;
      s.scheduleBudgetAlarm(session);
    });
  };
}
