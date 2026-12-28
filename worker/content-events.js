import { isUrlAligned, minimizeSessionEvent } from '../heuristic-policy.js';
import { applyDwellDelta, ensureMetrics, isSessionPaused } from '../session-metrics.js';
import { CONTENT_EVENT_WINDOW_MS, MAX_CONTENT_EVENTS_PER_WINDOW } from './constants.js';

export function installContentEvents(s) {
  s.logEvent = function logEvent(actionType, url, extras = {}) {
    return s.enqueueSessionMutation(async () => {
      const result = await s.storageGet(['activeSession', 'trackingEnabled']);
      if (result.trackingEnabled === false) return;
      const session = result.activeSession;
      if (!session || !session.isActive) return;
      // Paused time is not dwell: drop dwell reports while the timer is paused.
      if (actionType === 'PAGE_DWELL' && isSessionPaused(session)) return;

      const event = minimizeSessionEvent({
        timestamp: Date.now(),
        url,
        actionType,
        ...extras,
      }, session.intent);
      session.events = s.sessionEvents(session);
      session.events.push(event);

      if (session.events.length > 50) {
        session.events.shift();
      }
      await s.storageSet({ activeSession: session });
      s.currentSession = session;
    });
  };

  s.handleContentEvent = function handleContentEvent(payload, tabId) {
    if (!Number.isInteger(tabId) || !payload || typeof payload !== 'object') return;
    const allowedActions = new Set(['PAGE_DWELL', 'SPA_NAVIGATION', 'PAGE_LOAD', 'TAB_SWITCH', 'PAGE_SIGNALS']);
    if (
      typeof payload.url !== 'string' ||
      payload.url.length === 0 ||
      payload.url.length > 2048 ||
      !allowedActions.has(payload.actionType) ||
      (payload.pageTitle !== undefined && (typeof payload.pageTitle !== 'string' || payload.pageTitle.length > 200)) ||
      (payload.pageText !== undefined && (typeof payload.pageText !== 'string' || payload.pageText.length > 400)) ||
      (payload.hasVideo !== undefined && typeof payload.hasVideo !== 'boolean') ||
      (payload.previousUrl !== undefined && (typeof payload.previousUrl !== 'string' || payload.previousUrl.length > 2048)) ||
      (payload.navigationUrl !== undefined && (typeof payload.navigationUrl !== 'string' || payload.navigationUrl.length > 2048)) ||
      (payload.dwellMs !== undefined && (!Number.isFinite(payload.dwellMs) || payload.dwellMs < 0 || payload.dwellMs > 86_400_000)) ||
      (payload.dwellDeltaMs !== undefined && (!Number.isFinite(payload.dwellDeltaMs) || payload.dwellDeltaMs < 0 || payload.dwellDeltaMs > 86_400_000))
    ) return;

    const now = Date.now();
    const bucket = s.contentEventBuckets.get(tabId) || { startedAt: now, count: 0 };
    if (now - bucket.startedAt >= CONTENT_EVENT_WINDOW_MS) {
      bucket.startedAt = now;
      bucket.count = 0;
    }
    if (bucket.count >= MAX_CONTENT_EVENTS_PER_WINDOW) return;
    bucket.count += 1;
    s.contentEventBuckets.set(tabId, bucket);

    // Page titles can carry private text (mail subjects, document names), so they are never
    // persisted. The topic check holds the title and snippet in memory for the open tab only.
    if (payload.actionType === 'PAGE_SIGNALS') {
      s.pageSignals.set(tabId, {
        url: payload.url, title: payload.pageTitle || '', snippet: payload.pageText || '', video: payload.hasVideo === true,
      });
      s.evaluateDrift(payload.url, tabId, { dwellCheck: true, signalsWaited: true });
      return;
    }

    const extras = {};
    if (typeof payload.dwellMs === 'number') extras.dwellMs = payload.dwellMs;
    if (typeof payload.dwellDeltaMs === 'number') extras.dwellDeltaMs = payload.dwellDeltaMs;
    if (payload.previousUrl) extras.previousUrl = payload.previousUrl;
    if (payload.navigationUrl) extras.navigationUrl = payload.navigationUrl;

    // Accumulate on-intent metrics from dwell deltas (not reconstructable from capped events)
    if (
      (payload.actionType === 'PAGE_DWELL' || payload.actionType === 'SPA_NAVIGATION') &&
      typeof payload.dwellDeltaMs === 'number' &&
      payload.dwellDeltaMs > 0
    ) {
      s.enqueueSessionMutation(async () => {
        const result = await s.storageGet(['activeSession', 'trackingEnabled']);
        if (result.trackingEnabled === false) return;
        const session = result.activeSession;
        if (!session?.isActive || isSessionPaused(session)) return;
        ensureMetrics(session);
        const metricUrl = payload.actionType === 'SPA_NAVIGATION'
          ? (payload.previousUrl || payload.url)
          : payload.url;
        const hostname = s.extractDomain(metricUrl);
        const aligned = isUrlAligned(
          session.intent,
          metricUrl,
          session.heuristicPolicy || s.heuristicPolicy,
          s.relatedHostnamesList()
        );
        session.metrics = applyDwellDelta(session.metrics, {
          hostname,
          deltaMs: payload.dwellDeltaMs,
          aligned,
          drifting: s.isDrifting(session, hostname),
        });
        await s.storageSet({ activeSession: session });
        s.currentSession = session;
      });
    }

    const logged = s.logEvent(payload.actionType, payload.url, extras);

    if (payload.actionType === 'SPA_NAVIGATION') {
      s.evaluateDrift(payload.navigationUrl || payload.url, tabId);
    } else if (payload.actionType === 'PAGE_DWELL' && payload.dwellDeltaMs > 0) {
      // Dwell limits apply while the user stays on the page, once the report is
      // recorded. Local rules only: optional AI is not re-asked every 30 s.
      logged.then(() => s.evaluateDrift(payload.url, tabId, { dwellCheck: true }), () => {});
    }
  };
}
