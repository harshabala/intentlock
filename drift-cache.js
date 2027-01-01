// drift-cache.js — AI verdicts per page, held in the worker's memory only.
// A page is judged once per intent. A new title is judged again, but a page whose title keeps
// changing (a timer, an unread count) stops costing requests after a few.

export const DRIFT_CACHE_TTL_MS = 30 * 60_000;
export const DRIFT_CACHE_MAX_ENTRIES = 200;
export const MAX_JUDGED_TITLES = 3;

const cache = new Map();

// Chrome titles a page that has no title with its address, which may hold a path or a token.
const ADDRESS = /^(?:[a-z][\w+.-]*:\/\/\S*|(?:[\w-]+\.)*[\w-]+(?::\d+)?\/\S*)$/i;

/** The title as the AI sees it: without an unread count, on one line, bounded, and never an address. */
export function judgedTitle(title) {
  const text = (typeof title === 'string' ? title : '').replace(/\s+/g, ' ').trim().replace(/^\(\d+\+?\)\s*/, '').slice(0, 200);
  return ADDRESS.test(text) ? '' : text;
}

/** True while a title says no more than the site's name, as on a page that has not set its own yet. */
export function isBareTitle(title, host) {
  const plain = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const name = plain(judgedTitle(title));
  return !name || name === plain(host) || String(host || '').split('.').some((label) => plain(label) === name);
}

export function buildDriftCacheKey(intent, url, engine = '') {
  return JSON.stringify([String(intent || '').trim(), String(url || '').trim(), String(engine || '')]);
}

function pruneExpired(now) {
  for (const [key, entry] of cache) if (entry.expiresAt <= now) cache.delete(key);
}

export function getCachedDrift(key, title = '', now = Date.now()) {
  pruneExpired(now);
  const entry = cache.get(key);
  if (!entry || (entry.title !== judgedTitle(title) && entry.titles < MAX_JUDGED_TITLES)) return null;
  return { ...entry.result, cached: true };
}

export function setCachedDrift(key, result, title = '', now = Date.now()) {
  pruneExpired(now);
  const titles = (cache.get(key)?.titles || 0) + 1;
  cache.delete(key);
  if (cache.size >= DRIFT_CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value);
  cache.set(key, {
    result: {
      isAligned: Boolean(result?.isAligned),
      confidence: typeof result?.confidence === 'number' ? result.confidence : 0,
    },
    title: judgedTitle(title),
    titles,
    expiresAt: now + DRIFT_CACHE_TTL_MS,
  });
}

export function clearDriftCache() {
  cache.clear();
}

export function getDriftCacheSize() {
  pruneExpired(Date.now());
  return cache.size;
}
