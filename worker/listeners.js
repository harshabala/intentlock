import { budgetEndsAt, clockStoppedAt, isSessionPaused } from '../session-metrics.js';
import { getStorageGeneration, isStorageDeletionActive } from '../storage-queue.js';
import { BUDGET_REASON, IDLE_SWITCH_WINDOW_MS, INTERVENTION_STATE_KEY, LOCK_WARNING_ALARM, RETENTION_ALARM } from './constants.js';

export function installListeners(s) {
  chrome.idle.setDetectionInterval(180); // 3 minutes

  function broadcastIdleState(isIdle) {
    const epoch = getStorageGeneration();
    if (typeof chrome.tabs?.query === 'function') {
      chrome.tabs.query({}, (tabs) => {
        (tabs || []).forEach((tab) => {
          if (epoch !== getStorageGeneration() || isStorageDeletionActive()) return;
          if (!Number.isInteger(tab.id)) return;
          chrome.tabs.sendMessage?.(tab.id, { type: 'IDLE_STATE', idle: isIdle }, () => {
            void chrome.runtime.lastError;
          });
        });
      });
    }
  }

  chrome.idle.onStateChanged.addListener((newState) => {
    const epoch = getStorageGeneration();
    const isIdle = (newState === 'idle' || newState === 'locked');
    s.getLocalIfCurrent(['trackingEnabled'], epoch, (result) => {
      if (result.trackingEnabled === false) {
        s.isCurrentlyIdle = false;
        s.lastIdleTime = 0;
        void s.enqueueSessionMutation(() => s.storageRemove(['isCurrentlyIdle', 'lastIdleTime']));
        broadcastIdleState(false);
        return;
      }

      // lastIdleTime marks the return from idle, so the next tab switch can be
      // checked as a context switch. It is 0 while idle and once that switch is seen.
      const now = Date.now();
      void s.enqueueSessionMutation(async () => {
        const latest = await s.storageGet(['trackingEnabled', 'isCurrentlyIdle']);
        if (latest.trackingEnabled === false) return;
        const wasIdle = latest.isCurrentlyIdle === true || s.isCurrentlyIdle;
        const returnedAt = !isIdle && wasIdle ? now : 0;
        s.isCurrentlyIdle = isIdle;
        s.lastIdleTime = returnedAt;
        await s.storageSet({
          isCurrentlyIdle: isIdle,
          lastIdleTime: returnedAt,
        });
      });
      broadcastIdleState(isIdle);
    });
  });

  chrome.commands.onCommand.addListener((command) => {
    const epoch = getStorageGeneration();
    if (command === 'toggle-session') {
      s.getLocalIfCurrent(['activeSession'], epoch, (result) => {
        const session = result.activeSession;
        if (session && session.isActive) {
          s.endActiveSession(null, (ended, error) => {
            if (ended && !error) s.openSessionReportTab();
          }, session.id, epoch);
        } else {
          chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html') });
        }
      });
    }
  });

  chrome.storage.onChanged?.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes.trackingEnabled) return;
    if (changes.trackingEnabled.newValue === false) {
      s.trackingEnabled = false;
      s.isCurrentlyIdle = false;
      s.lastIdleTime = 0;
      s.hideInterventionsFromTabs();
      void s.enqueueSessionMutation(async () => {
        await s.storageRemove([
          'isCurrentlyIdle',
          'lastIdleTime',
          INTERVENTION_STATE_KEY,
          'interventionState',
        ]);
      }).then(s.syncLockClock);
    } else if (changes.trackingEnabled.newValue !== undefined) {
      s.trackingEnabled = changes.trackingEnabled.newValue !== false;
      void s.reloadConfig();
    }
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    const epoch = getStorageGeneration();
    if (alarm.name === RETENTION_ALARM) {
      s.authorityReady.then(() => {
        void s.enqueueSessionMutation(async () => {
          await s.applyRetention();
          if (!(await s.storageGet(['activeSession'])).activeSession?.isActive) s.currentSession = null;
        }, epoch);
      }, () => {});
      return;
    }
    if (alarm.name.startsWith(LOCK_WARNING_ALARM)) {
      s.loadConfig().then(() => s.handleLockWarningDue(alarm.name.slice(LOCK_WARNING_ALARM.length))).catch(() => {});
      return;
    }
    if (alarm.name === s.timeBudgetAlarmName) {
      s.loadConfig().then(() => {
        s.getLocalIfCurrent(['activeSession', 'trackingEnabled'], epoch, (result) => {
          if (result.trackingEnabled === false) return;
          const session = result.activeSession;
          // A stopped clock cannot expire; starting it again reschedules the alarm.
          if (session && session.isActive && clockStoppedAt(session) === null) {
            const endsAt = budgetEndsAt(session);
            if (endsAt !== null && endsAt <= Date.now() + 1000) {
              s.triggerIntervention(BUDGET_REASON);
            } else {
              s.scheduleBudgetAlarm(session);
            }
          }
        });
      });
    }
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    const epoch = getStorageGeneration();
    if (changeInfo.status === 'loading') {
      s.pageSignals.delete(tabId);
      void s.checkins.forgetTab(tabId);
    }
    if (changeInfo.status === 'complete') void s.syncLockClock();
    if (changeInfo.status === 'complete' && s.isTrackableUrl(tab.url)) {
      s.loadConfig().then(() => {
        s.getLocalIfCurrent(['activeSession', 'trackingEnabled'], epoch, (result) => {
          if (result.trackingEnabled === false) return;
          const session = result.activeSession;
          if (session && session.isActive) {
            s.logEvent('PAGE_LOAD', tab.url);
            s.addTabToGroup(tabId);
            s.evaluateDrift(tab.url, tabId);
          }
        });
      });
    }
  });

  chrome.windows?.onFocusChanged?.addListener((windowId) => {
    if (windowId >= 0) void s.syncLockClock();
  });

  chrome.tabs.onActivated.addListener((activeInfo) => {
    void s.syncLockClock();
    const epoch = getStorageGeneration();
    s.loadConfig().then(() => {
      s.getLocalIfCurrent(['trackingEnabled', 'activeSession', 'isCurrentlyIdle', 'lastIdleTime'], epoch, (result) => {
        if (result.trackingEnabled === false) return;
        const session = result.activeSession;
        if (session && session.isActive) {
          chrome.tabs.get(activeInfo.tabId, (tab) => {
            if (epoch !== getStorageGeneration() || isStorageDeletionActive()) return;
            if (chrome.runtime.lastError) return;
            if (tab && s.isTrackableUrl(tab.url)) {
              s.logEvent('TAB_SWITCH', tab.url);
              const host = s.extractDomain(tab.url);

              const isCurrentlyIdleVal = result.isCurrentlyIdle || false;
              const lastIdleTimeVal = result.lastIdleTime || 0;
              if (!isCurrentlyIdleVal && lastIdleTimeVal > 0 && (Date.now() - lastIdleTimeVal < IDLE_SWITCH_WINDOW_MS)) {
                s.lastIdleTime = 0;
                // Returning to on-intent work, a paused timer or an overridden site is not drift. A blocked site has its own lock.
                const offIntent = !isSessionPaused(session)
                  && !s.isDomainOnCooldown(host, s.overrideCooldowns)
                  && !s.isOnIntent(session, tab.url)
                  && !s.isBlocked(session, tab.url);
                s.enqueueSessionMutation(() => s.storageSet({ lastIdleTime: 0 }), epoch).then(() => {
                  if (offIntent) {
                    void s.lockOrWarn('You switched context after being idle.', activeInfo.tabId, { check: { host } });
                  } else {
                    s.evaluateDrift(tab.url, activeInfo.tabId);
                  }
                }).catch(() => {});
                return;
              }

              s.evaluateDrift(tab.url, activeInfo.tabId);
            }
          });
        }
      });
    });
  });

  chrome.tabs.onRemoved?.addListener((tabId) => {
    s.contentEventBuckets.delete(tabId);
    s.pageSignals.delete(tabId);
    void s.checkins.forgetTab(tabId);
    void s.enqueueSessionMutation(async () => {
      const result = await s.storageGet([INTERVENTION_STATE_KEY]);
      const states = s.cloneInterventionStates(result[INTERVENTION_STATE_KEY]);
      let changed = false;
      for (const [key, state] of Object.entries(states)) {
        if (s.stateOwnsTab(state, tabId)) {
          delete states[key];
          changed = true;
        }
      }
      if (changed) await s.persistInterventionStates(states);
    }).then(s.syncLockClock, () => {});
  });
}
