export const OVERRIDE_COOLDOWN_MS = 5 * 60 * 1000;
export const CONTENT_EVENT_WINDOW_MS = 60_000;
export const MAX_CONTENT_EVENTS_PER_WINDOW = 120;
export const INTERVENTION_STATE_KEY = 'interventionStates';
export const COMPLETED_TRANSITION_KEY = 'completedInterventionTransitions';
export const MAX_COMPLETED_TRANSITIONS = 100;
export const IDLE_SWITCH_WINDOW_MS = 10_000;
export const TRACE_KEY = 'decisionTrace';
export const BUDGET_REASON = 'Time budget exceeded.';
export const RETENTION_ALARM = 'intentlock-retention';
// A little after content.js has sent a late title (SIGNALS_LATE_MS).
export const LATE_TITLE_WAIT_MS = 4500;
export const LOCK_WARNING_ALARM = 'intentlock-lock-warning:';
export const LOCK_WARNING_MS = 30_000; // also the shortest delay Chrome alarms allow
export const DRIFT_DEBOUNCE_MS = 5000;
export const SIGNALS_WAIT_MS = 1500;
