import { DRIFT_CONFIDENCE_THRESHOLD } from '../drift.js';
import { alignedKeys, answeredMap, driftedHosts } from '../checkin-controller.js';
import { alignmentOf, alignmentOfModel, decideDrift } from '../drift-decision.js';
import { buildDefaultPolicy, matchesRelatedHostname } from '../heuristic-policy.js';
import { checkDriftLLM } from '../llm.js';
import { getStorageGeneration, isStorageDeletionActive } from '../storage-queue.js';
import { engineOf } from './engine.js';
import { apiMessage } from './trace.js';
import { DRIFT_DEBOUNCE_MS, SIGNALS_WAIT_MS } from './constants.js';
import { isSessionPaused } from '../session-metrics.js';

// Expected refusals to run, not provider failures.
const NOT_API_ERRORS = new Set(['quota_backoff', 'provider_busy', 'tracking_disabled', 'data_deletion', 'not_configured', 'ai_off']);

const roundMs = (ms) => Math.round(ms * 10) / 10;

export function installDrift(s) {
  // Off-intent time counts as drift on a site the last check or the user called one; otherwise it is uncertain.
  s.isDrifting = function isDrifting(session, host) {
    const last = session.lastCheck;
    if (last?.host === host && ['drift', 'blocked'].includes(last.verdict)) return true;
    return Boolean(host) && matchesRelatedHostname(host, driftedHosts(session));
  };

  function ruleMessage(host, { verdict }, decision) {
    if (decision.reasonLabel) return decision.reasonLabel;
    if (decision.reason === 'allowed_category' || decision.reason === 'explicit_allow') return `Your site rules allow ${host}.`;
    if (verdict === 'aligned') return `${host} matches your intent.`;
    return `The site rules could not judge ${host}.`;
  }

  function ruleEntry(host, check, decision) {
    const { verdict, score } = check;
    return {
      type: 'ai_trace', ...check, message: ruleMessage(host, check, decision),
      payload: { host, ...(score === null ? {} : { intentMatch: score }), verdict, reason: decision.reason, action: decision.outcome === 'checkin' ? 'check_in' : 'none' },
    };
  }

  function recordModelCheck({ session, host, startedAt, ms, result, details }, epoch) {
    const { config, error, tokens = null } = details;
    const engine = engineOf(config);
    const model = config?.model || null;
    const entries = [];
    let check = null;
    if (details.decided) {
      check = { host, ...alignmentOfModel(result, DRIFT_CONFIDENCE_THRESHOLD), engine, ms };
      const reading = { aligned: 'matches your intent', drift: 'does not match your intent', uncertain: 'could go either way' }[check.verdict];
      entries.push({
        type: 'ai_trace', ...check, model, message: `The AI check says ${host} ${reading}.`,
        payload: { host, intentMatch: check.score, verdict: check.verdict, ...(details.cached ? { cached: true } : {}) },
      });
    } else if (error && !NOT_API_ERRORS.has(error.code)) {
      entries.push({ type: 'api', host, engine, model, ms, message: apiMessage(error.message), payload: { code: error.code, ...(error.status ? { status: error.status } : {}) } });
    }
    if (entries.length || tokens) void s.recordCheck({ session, check, startedAt, entries, tokens }, epoch);
  }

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
      const checkStarted = performance.now();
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
      const ruleMs = roundMs(performance.now() - checkStarted);

      // Inferred outcomes wait a moment for the page's own title and snippet, which may show the topic.
      if (decision.outcome !== 'silent' && !decision.explicit && !signals && !signalsWaited && !dwellCheck) {
        setTimeout(() => s.evaluateDrift(url, tabId, { dwellCheck: true, signalsWaited: true }), SIGNALS_WAIT_MS);
        return;
      }
      const check = evaluatedDomain && { host: evaluatedDomain, ...alignmentOf(decision), engine: 'rules', ms: ruleMs };
      if (check) {
        // A lock is traced once, when it is actually placed.
        const entries = decision.outcome === 'lock' ? [] : [ruleEntry(evaluatedDomain, check, decision)];
        void s.recordCheck({ session, check, startedAt: now, recheck: dwellCheck, entries }, epoch);
      }
      if (decision.outcome === 'lock') {
        s.triggerIntervention(decision.reasonLabel || 'Your recent browsing no longer matches your declared intent.', tabId, { decision, check });
        return;
      }
      if (decision.outcome === 'checkin') {
        void s.checkins.maybeShow({ tabId, url, decision });
        return;
      }
      // Optional AI is a second opinion; it never overrules an explicit allow
      // or a session-related correction, and it can only ask, never lock.
      if (decision.explicit || dwellCheck) return;

      const details = {};
      const askedAt = Date.now();
      const modelStarted = performance.now();
      checkDriftLLM(session.intent, url, s.sessionEvents(session), details).then(res => {
        if (epoch !== getStorageGeneration() || isStorageDeletionActive()) return;
        if (evaluatedDomain) {
          recordModelCheck({ session, host: evaluatedDomain, startedAt: askedAt, ms: roundMs(performance.now() - modelStarted), result: res, details }, epoch);
        }
        if (!res.isAligned && res.confidence >= DRIFT_CONFIDENCE_THRESHOLD) {
          s.getLocalIfCurrent(['activeSession', 'overrideCooldowns'], epoch, (storageResult) => {
            const current = storageResult.activeSession;
            if (current && current.isActive && current.id === session.id && current.intent === session.intent) {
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
