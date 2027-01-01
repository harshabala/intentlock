import { DRIFT_CONFIDENCE_THRESHOLD } from '../drift.js';
import { alignedKeys, driftedHosts, inGrace } from '../checkin-controller.js';
import { alignmentOf, alignmentOfModel, decideDrift, sessionAlignKey } from '../drift-decision.js';
import { buildDefaultPolicy, matchesRelatedHostname } from '../heuristic-policy.js';
import { isBareTitle, judgedTitle } from '../drift-cache.js';
import { checkDriftLLM } from '../llm.js';
import { getLlmConfig, isLlmConfigured } from '../providers.js';
import { getStorageGeneration, isStorageDeletionActive } from '../storage-queue.js';
import { engineOf } from './engine.js';
import { apiMessage } from './trace.js';
import { DRIFT_DEBOUNCE_MS, LATE_TITLE_WAIT_MS, SIGNALS_WAIT_MS } from './constants.js';
import { isSessionPaused } from '../session-metrics.js';

// Expected refusals to run, not provider failures.
const NOT_API_ERRORS = new Set(['quota_backoff', 'provider_busy', 'tracking_disabled', 'data_deletion', 'not_configured', 'ai_off']);
// The AI is working but did not take this one; the next check of the page asks again.
const ASK_LATER = new Set(['provider_busy', 'tracking_disabled', 'data_deletion']);
const AI_DRIFT_REASON = "This page feels like a drift from your goal.";
// Pages that are never a question for the AI.
const RULES_ONLY_REASONS = new Set(['sign_in', 'invalid_url']);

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
    if (decision.reason === 'allowed_category' || decision.reason === 'explicit_allow') return `Your rules allow ${host}.`;
    if (verdict === 'aligned') return `${host} feels right for your goal.`;
    return `I can't tell if ${host} fits your goal, so I stayed quiet.`;
  }

  function ruleEntry(host, check, decision) {
    const { verdict, score } = check;
    return {
      type: 'ai_trace', ...check, message: ruleMessage(host, check, decision),
      payload: { host, ...(score === null ? {} : { intentMatch: score }), verdict, reason: decision.reason, action: decision.outcome === 'checkin' ? 'check_in' : 'none' },
    };
  }

  function recordModelCheck({ session, host, startedAt, ms, result, details, recheck }, epoch) {
    const { config, error, tokens = null } = details;
    const engine = engineOf(config);
    const model = config?.model || null;
    const entries = [];
    let check = null;
    if (details.decided) {
      check = { host, ...alignmentOfModel(result, DRIFT_CONFIDENCE_THRESHOLD), engine, ms };
      const reading = { aligned: 'feels right for your goal', drift: 'feels like a drift from your goal', uncertain: 'could go either way, so I stayed quiet' }[check.verdict];
      entries.push({
        type: 'ai_trace', ...check, model, message: `${host} ${reading}.`,
        payload: { host, intentMatch: check.score, verdict: check.verdict, ...(details.cached ? { cached: true } : {}) },
      });
    } else if (error && !NOT_API_ERRORS.has(error.code)) {
      entries.push({ type: 'api', host, engine, model, ms, message: apiMessage(error.message), payload: { code: error.code, ...(error.status ? { status: error.status } : {}) } });
    }
    if (entries.length || tokens) void s.recordCheck({ session, check, startedAt, recheck, entries, tokens }, epoch);
    return check;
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

  s.evaluateDrift = function evaluateDrift(url, tabId, { dwellCheck = false, pageCheck = false, rulesOnly = false, titleSettled = false } = {}) {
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
      });
      const ruleMs = roundMs(performance.now() - checkStarted);

      const check = evaluatedDomain && { host: evaluatedDomain, ...alignmentOf(decision), engine: 'rules', ms: ruleMs };
      // The first look at a page waits a moment for its title, which usually shows the topic.
      const waitForSignals = () => {
        if (signals || dwellCheck) return false;
        setTimeout(() => s.evaluateDrift(url, tabId, { dwellCheck: true, pageCheck: true }), SIGNALS_WAIT_MS);
        return true;
      };
      const followRules = () => {
        if (decision.outcome !== 'silent' && !decision.explicit && waitForSignals()) return;
        if (check) {
          // A lock is traced once, when it is actually placed.
          const entries = decision.outcome === 'lock' ? [] : [ruleEntry(evaluatedDomain, check, decision)];
          void s.recordCheck({ session, check, startedAt: now, recheck: dwellCheck, entries }, epoch);
        }
        if (decision.outcome === 'lock') {
          void s.lockOrWarn(decision.reasonLabel || 'This feels like a drift from your goal.', tabId, { decision, check });
        } else if (decision.outcome === 'checkin') {
          void s.checkins.maybeShow({ tabId, url, decision });
        }
      };

      // What the user said about a site always stands. Everything else is the AI's call while one is
      // set up and answering; the rules decide only without it.
      if (rulesOnly || !evaluatedDomain || decision.explicit || RULES_ONLY_REASONS.has(decision.reason)) {
        followRules();
        return;
      }
      getLlmConfig().then((config) => {
        if (epoch !== getStorageGeneration() || isStorageDeletionActive()) return;
        if (!isLlmConfigured(config)) followRules();
        else if (!inGrace(session, url) && !waitForSignals()) {
          void judge({ session, url, tabId, host: evaluatedDomain, title: signals?.title, dwellCheck, pageCheck, titleSettled, policy: activePolicy }, epoch);
        }
      }, followRules);
    });
  };

  async function judge({ session, url, tabId, host, title: signalTitle, dwellCheck, pageCheck, titleSettled, policy }, epoch) {
    const last = session.lastCheck;
    // The 30 second reports repeat a known verdict. After a worker restart the verdict is gone from
    // memory; a page on a site the AI had no objection to is not worth another request.
    if (dwellCheck && !pageCheck && last?.host === host && last.engine !== 'rules' && last.verdict !== 'drift') return;

    // A tab that closed or moved on is not worth a request. Its title stands in for the signals, which
    // are lost when the worker restarts.
    const open = Number.isInteger(tabId) ? await s.getTab(tabId) : { url };
    if (open?.url !== url) return;
    const title = judgedTitle(signalTitle || open.title);
    // "YouTube" alone says nothing about the video. Such a page gets a moment to set its real title.
    if (!titleSettled && (!dwellCheck || pageCheck) && isBareTitle(title, host)) {
      setTimeout(() => s.evaluateDrift(url, tabId, { dwellCheck: true, pageCheck: true, titleSettled: true }), LATE_TITLE_WAIT_MS);
      return;
    }
    const details = {};
    const startedAt = Date.now();
    const clock = performance.now();
    const result = await checkDriftLLM(session.intent, url, title, details);
    if (epoch !== getStorageGeneration() || isStorageDeletionActive()) return;
    const check = recordModelCheck({
      session, host, startedAt, ms: roundMs(performance.now() - clock), result, details, recheck: dwellCheck && details.cached === true,
    }, epoch);
    if (!details.decided) {
      // The AI could not answer: the rules take this page, on a fresh look at the session.
      if (!ASK_LATER.has(details.error?.code) && !result.llmSkipped?.startsWith('tracking')) {
        s.evaluateDrift(url, tabId, { dwellCheck: true, rulesOnly: true });
      }
      return;
    }
    if (check?.verdict === 'aligned' && Number.isInteger(tabId)) void s.cancelLockWarning(tabId, host);
    if (check?.verdict !== 'drift' || !Number.isInteger(tabId)) return;

    // The answer took a moment. Act only if it is still about this page, this title and this intent,
    // and the user has not settled the site meanwhile.
    const tab = await s.getTab(tabId);
    if (!tab || tab.url !== url || judgedTitle(s.pageSignalsFor(tabId, url)?.title || title) !== title) return;
    s.getLocalIfCurrent(['activeSession', 'overrideCooldowns', 'trackingEnabled'], epoch, (stored) => {
      const current = stored.activeSession;
      if (stored.trackingEnabled === false || !current?.isActive || current.id !== session.id || current.intent !== session.intent) return;
      if (isSessionPaused(current) || inGrace(current, url) || alignedKeys(current).includes(sessionAlignKey(url))) return;
      if (s.isDomainOnCooldown(host, new Map(stored.overrideCooldowns || []))) return;
      const decision = { reason: 'ai_drift', reasonLabel: AI_DRIFT_REASON };
      // Relaxed never locks from a judgement, its own or the AI's: it asks.
      if (policy.strictness === 'relaxed') void s.checkins.maybeShow({ tabId, url, decision });
      else void s.lockOrWarn(AI_DRIFT_REASON, tabId, { decision, check });
    });
  }
}
