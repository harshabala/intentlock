// Mutable service-worker state. One object per background.js evaluation so a
// cache-busted test import does not share memory with another worker instance.
import { DEFAULT_DISTRACTION_SITES } from '../distraction-sites.js';

export function createWorkerState() {
  return {
    currentSession: null,
    timeBudgetAlarmName: 'intentlock-budget-alarm',
    trackingEnabled: true,
    customDistractionSites: [...DEFAULT_DISTRACTION_SITES],
    sessionTabGroupId: null,
    heuristicPolicy: null,
    relatedDomainMarks: {},
    overrideCooldowns: new Map(),
    contentEventBuckets: new Map(),
    configPromise: null,
    lastIdleTime: 0,
    isCurrentlyIdle: false,
    pageSignals: new Map(),
    lastEvaluatedUrl: null,
    lastEvaluatedTime: 0,
    authorityReady: null,
    checkins: null,
    iconDark: null,
  };
}
