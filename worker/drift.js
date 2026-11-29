import { DRIFT_CONFIDENCE_THRESHOLD } from '../drift.js';
import { alignedKeys, answeredMap, driftedHosts } from '../checkin-controller.js';
import { decideDrift } from '../drift-decision.js';
import { buildDefaultPolicy } from '../heuristic-policy.js';
import { checkDriftLLM } from '../llm.js';
import { getStorageGeneration, isStorageDeletionActive } from '../storage-queue.js';
import { DRIFT_DEBOUNCE_MS, SIGNALS_WAIT_MS } from './constants.js';
import { isSessionPaused } from '../session-metrics.js';

export function installDrift(s) {
  s.pageSignalsFor = function pageSignalsFor(tabId, url) {
    const signals = s.pageSignals.get(tabId);
    if (!signals) return null;
    try {
      const a = new URL(signals.url);
      const b = new URL(url);
      return a.origin === b.origin && a.pathname === b.pathname ? signals : null;
    } catch {
      return null;
    }
  };

  s.evaluateDrift = function evaluateDrift(url, tabId, { dwellCheck = false, signalsWaited = false } = {}) {
    const epoch = getStorageGeneration();
    s.getLocalIfCurrent(['activeSession', 'customDistractionSites', 'trackingEnabled'], epoch, (result) => {
      if (result.trackingEnabled === false) return;
      const session = result.activeSession;
      if (!session || !session.isActive) return;
      // A paused timer fires no dwell-based lock.
      if (dwellCheck && isSessionPaused(session)) return;

      const now = Date.now();
      // Dwell checks are paced by the tracker (one per 30 s report) and never
      // reach the provider; the debounce guards navigation checks.
      if (!dwellCheck) {
        // Debounce per tab: the same URL opened in another tab or window is a
        // separate page and must get its own check.
        const debounceKey = `${tabId ?? ''}|${url}`;
        if (debounceKey === s.lastEvaluatedUrl && (now - s.lastEvaluatedTime) < DRIFT_DEBOUNCE_MS) {
          return;
        }
        s.lastEvaluatedUrl = debounceKey;
        s.lastEvaluatedTime = now;
      }

      const evaluatedDomain = s.extractDomain(url);
      if (evaluatedDomain) {
        const mapChanged = s.pruneExpiredCooldowns(now);
        if (mapChanged) {
          void s.enqueueSessionMutation(() => s.storageSet({ overrideCooldowns: Array.from(s.overrideCooldowns.entries()) }), epoch);
        }
        if (s.isDomainOnCooldown(evaluatedDomain, s.overrideCooldowns, now)) {
          return;
        }
      }

      try {
        new URL(url);
      } catch {
        console.warn("Could not parse URL:", url);
        return;
      }

      const activePolicy = session.heuristicPolicy || s.heuristicPolicy || buildDefaultPolicy('deep_work', 'balanced');
      const signals = s.pageSignalsFor(tabId, url);
      const decision = decideDrift({
        intent: session.intent,
        url,
        title: signals?.title || '',
        snippet: signals?.snippet || '',
        signals: { video: signals?.video === true },
        events: s.sessionEvents(session),
        policy: activePolicy,
        now: Date.now(),
        relatedHostnames: s.relatedHostnamesList(),
        sessionAligned: alignedKeys(session),
        driftedHosts: driftedHosts(session),
        answered: answeredMap(session),
      });

      // Inferred outcomes wait a moment for the page's own title and snippet, which may show the topic.
      if (decision.outcome !== 'silent' && !decision.explicit && !signals && !signalsWaited && !dwellCheck) {
        setTimeout(() => s.evaluateDrift(url, tabId, { dwellCheck: true, signalsWaited: true }), SIGNALS_WAIT_MS);
        return;
      }
      if (decision.outcome === 'lock') {
        s.triggerIntervention(decision.reasonLabel || 'Your recent browsing no longer matches your declared intent.', tabId);
        return;
      }
      if (decision.outcome === 'checkin') {
        void s.checkins.maybeShow({ tabId, url, decision });
        return;
      }
      // Optional AI is a second opinion; it never overrules an explicit allow
      // or a session-related correction, and it can only ask, never lock.
      if (decision.explicit || dwellCheck) return;

      checkDriftLLM(session.intent, url, s.sessionEvents(session)).then(res => {
        if (epoch !== getStorageGeneration() || isStorageDeletionActive()) return;
        if (!res.isAligned && res.confidence >= DRIFT_CONFIDENCE_THRESHOLD) {
          s.getLocalIfCurrent(['activeSession', 'overrideCooldowns'], epoch, (storageResult) => {
            const current = storageResult.activeSession;
            if (current && current.isActive && current.id === session.id) {
              const cooldowns = new Map(storageResult.overrideCooldowns || []);
              if (s.isDomainOnCooldown(s.extractDomain(url), cooldowns)) return;

              const fire = () => s.checkins.maybeShow({
                tabId, url, decision: { reasonLabel: 'The AI second opinion thinks this page may not be related to your task.' },
              });
              if (!tabId) return;
              chrome.tabs.get(tabId, (tab) => {
                if (epoch !== getStorageGeneration() || isStorageDeletionActive()) return;
                if (chrome.runtime.lastError || !tab) return;
                if (tab.url === url) fire();
              });
            }
          });
        }
      });
    });
  };
}
