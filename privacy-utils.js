// privacy-utils.js — bounded retention and redaction helpers

export const SESSION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const ERROR_LOG_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
export const MAX_SESSION_HISTORY = 100;
export const MAX_ERROR_LOG_ENTRIES = 200;
export const TRACE_RETENTION_MS = ERROR_LOG_RETENTION_MS;
export const MAX_TRACE_ENTRIES = 200;
export const MAX_OUTCOME_LENGTH = 280;
// A session nobody ended (closed laptop, forgotten window) stops collecting.
export const ACTIVE_SESSION_MAX_MS = 24 * 60 * 60 * 1000;

const SECRET_KEY_RE = /(api[-_]?key|access[-_]?token|(?:client|refresh|id|oauth)[-_]?token|token|auth(?:orization)?|bearer|cookie|password|secret|credential|private[-_]?key)/i;
const SECRET_QUERY_RE = /([?#&](?:x[-_]?api[-_]?key|api[-_]?key|client[-_]?secret|app[-_]?secret|access[-_]?token|(?:client|refresh|id|oauth)[-_]?token|auth(?:orization)?|bearer|cookie|password|secret|credential|private[-_]?key|signature|sig|token|key)=)[^&#\s]*/gi;
const SECRET_ASSIGNMENT_RE = /(\b(?:x[-_]?api[-_]?key|api[-_]?key|client[-_]?secret|app[-_]?secret|access[-_]?token|(?:client|refresh|id|oauth)[-_]?token|authorization|password|secret|credential|private[-_]?key|signature|sig|token|key)\s*[=:]\s*)([^\s,;&]+)/gi;
const EMBEDDED_CREDENTIALS_RE = /([a-z][a-z\d+.-]*:\/\/[^/\s:@]+:)[^@\s]+@/gi;
const AUTHORIZATION_VALUE_RE = /\b((?:authorization\s*:\s*)?(?:bearer|basic|token)\s+)[A-Za-z0-9+/=._~:-]{8,}/gi;
const SECRET_VALUE_RES = [
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\bAIza[A-Za-z0-9_-]{12,}\b/g,
  /\bxai-[A-Za-z0-9_-]{8,}\b/g,
  /\b(?:ghp|github_pat)_[A-Za-z0-9_]{8,}\b/g,
];

export function redactSecrets(value, key = '') {
  if (SECRET_KEY_RE.test(key)) return '[redacted]';
  if (typeof value === 'string') {
    let sanitized = value.replace(SECRET_QUERY_RE, '$1[redacted]');
    sanitized = sanitized.replace(EMBEDDED_CREDENTIALS_RE, '$1[redacted]@');
    sanitized = sanitized.replace(AUTHORIZATION_VALUE_RE, '$1[redacted]');
    sanitized = sanitized.replace(SECRET_ASSIGNMENT_RE, '$1[redacted]');
    return SECRET_VALUE_RES.reduce((result, pattern) => result.replace(pattern, '[redacted]'), sanitized);
  }
  if (Array.isArray(value)) return value.map((item) => redactSecrets(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([entryKey, entryValue]) => [
      entryKey,
      redactSecrets(entryValue, entryKey),
    ]));
  }
  return value;
}

export function sanitizeUrl(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function hostnameFromUrl(value) {
  try {
    const hostname = new URL(value).hostname.toLowerCase().replace(/^www\./, '');
    return hostname || null;
  } catch {
    return null;
  }
}

export function pruneByRetention(entries, {
  now = Date.now(),
  retentionMs,
  maxEntries = Infinity,
  newestFirst = false,
} = {}) {
  if (!Array.isArray(entries)) return [];
  const cutoff = Number.isFinite(retentionMs) ? now - retentionMs : -Infinity;
  const retained = entries
    .filter((entry) => {
      const timestamp = entry?.timestamp ?? entry?.at ?? entry?.endTime ?? entry?.startTime;
      return Number.isFinite(timestamp) && timestamp >= cutoff;
    });
  if (!Number.isFinite(maxEntries)) return retained;
  if (maxEntries <= 0) return [];
  return newestFirst ? retained.slice(0, maxEntries) : retained.slice(-maxEntries);
}

function normalizedHostname(value) {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  const candidate = value.includes('://') ? value : `https://${value}`;
  try {
    const hostname = new URL(candidate).hostname.toLowerCase().replace(/^www\./, '');
    return hostname || null;
  } catch {
    return null;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Completed-session summaries keep only these fields. Anything else an older
// version stored (event arrays, plans, URLs, notes) is dropped on sanitize.
export const HISTORY_ENTRY_FIELDS = Object.freeze([
  'id', 'intent', 'startTime', 'endTime', 'timeBudget', 'driftCount', 'totalEvents',
  'activeMs', 'alignedActiveMs', 'onIntentRatio', 'interventionCount', 'overrideCount',
  'reportViewed', 'overrides', 'topDomains', 'minutes', 'outcome', 'pausedMs', 'budgetLockCount',
]);

export function sanitizeHistoryEntry(entry) {
  if (!isPlainObject(entry)) return null;
  const known = Object.fromEntries(HISTORY_ENTRY_FIELDS
    .filter((field) => Object.prototype.hasOwnProperty.call(entry, field))
    .map((field) => [field, entry[field]]));
  const copy = redactSecrets(known);
  if (Array.isArray(entry.overrides)) {
    // Reflection text is never kept in a summary; older entries lose it here.
    copy.overrides = entry.overrides.filter(isPlainObject).map((override) => ({
      timestamp: Number.isFinite(override.timestamp) ? override.timestamp : 0,
      hostname: normalizedHostname(override.hostname) || hostnameFromUrl(override.url),
    }));
  }
  if (Array.isArray(entry.topDomains)) {
    copy.topDomains = entry.topDomains.filter(isPlainObject).map((domain) => ({
      hostname: normalizedHostname(domain.hostname || domain.domain),
      activeMs: Number.isFinite(domain.activeMs) ? Math.max(0, domain.activeMs) : 0,
      aligned: domain.aligned === true,
      alignedMs: Number.isFinite(domain.alignedMs) ? Math.max(0, domain.alignedMs) : 0,
    }));
  }
  // Screens iterate these; a corrupted non-array value must not break them.
  if (!Array.isArray(copy.overrides)) delete copy.overrides;
  if (!Array.isArray(copy.topDomains)) delete copy.topDomains;
  if (!isMinuteString(copy.minutes)) delete copy.minutes;
  // Absent means unknown; a corrupted value must not read as a measured one.
  if (!Number.isFinite(copy.pausedMs) || copy.pausedMs < 0) delete copy.pausedMs;
  if (!Number.isSafeInteger(copy.budgetLockCount) || copy.budgetLockCount < 0) delete copy.budgetLockCount;
  if (typeof copy.outcome !== 'string' || !copy.outcome.trim()) delete copy.outcome;
  else copy.outcome = copy.outcome.trim().slice(0, MAX_OUTCOME_LENGTH);
  return copy;
}

function isMinuteString(value) {
  return typeof value === 'string' && /^[ald]{0,480}$/.test(value);
}

const TRACE_TYPES = ['ai_trace', 'screen_block', 'user_block', 'api', 'session'];
const oneOf = (value, allowed) => (allowed.includes(value) ? value : null);
const finite = (value) => (Number.isFinite(value) ? value : null);

// Free text in the trace is written by the worker, but a provider message can quote an address.
function traceText(value, maxLength) {
  return redactSecrets(String(value).replace(/\b[a-z][a-z\d+.-]*:\/\/[^\s"'<>]+/gi, (url) => hostnameFromUrl(url) || '[address]'))
    .slice(0, maxLength);
}

function sanitizeTracePayload(payload) {
  if (!isPlainObject(payload)) return null;
  const copy = {};
  for (const [key, value] of Object.entries(payload).slice(0, 12)) {
    if (typeof value === 'string') copy[key] = traceText(redactSecrets(value, key), 200);
    else if (Number.isFinite(value) || typeof value === 'boolean') copy[key] = redactSecrets(value, key);
  }
  return Object.keys(copy).length ? copy : null;
}

/** One decision-trace entry reduced to its known fields, with hostnames only. */
export function sanitizeTraceEntry(entry) {
  if (!isPlainObject(entry) || !TRACE_TYPES.includes(entry.type) || !Number.isFinite(entry.at)) return null;
  const score = finite(entry.score);
  return {
    id: String(entry.id || '').slice(0, 100),
    at: entry.at,
    type: entry.type,
    host: normalizedHostname(entry.host),
    score: score === null ? null : Math.min(1, Math.max(0, score)),
    verdict: oneOf(entry.verdict, ['aligned', 'uncertain', 'drift', 'blocked']),
    engine: oneOf(entry.engine, ['rules', 'local', 'cloud']),
    model: typeof entry.model === 'string' && entry.model ? traceText(entry.model, 100) : null,
    ms: finite(entry.ms),
    message: traceText(entry.message || '', 300),
    payload: sanitizeTracePayload(entry.payload),
  };
}

export function sanitizeSessionHistory(entries, options = {}) {
  return pruneByRetention(entries, {
    retentionMs: SESSION_RETENTION_MS,
    maxEntries: MAX_SESSION_HISTORY,
    newestFirst: false,
    ...options,
  }).map(sanitizeHistoryEntry).filter(Boolean);
}
