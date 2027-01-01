import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDriftCacheKey,
  clearDriftCache,
  DRIFT_CACHE_MAX_ENTRIES,
  DRIFT_CACHE_TTL_MS,
  getCachedDrift,
  getDriftCacheSize,
  judgedTitle,
  MAX_JUDGED_TITLES,
  setCachedDrift,
} from '../drift-cache.js';

test('a page is judged once per intent and engine, whatever was browsed before it', () => {
  const key = buildDriftCacheKey('Write report', 'https://example.com', 'openai|model-a');
  assert.equal(key, buildDriftCacheKey(' Write report ', 'https://example.com', 'openai|model-a'));
  assert.notEqual(key, buildDriftCacheKey('Write memo', 'https://example.com', 'openai|model-a'));
  assert.notEqual(key, buildDriftCacheKey('Write report', 'https://example.com', 'openai|model-b'));
});

test('a new title is judged again, but a page that keeps changing its title stops costing requests', () => {
  clearDriftCache();
  const now = 1_000_000;
  setCachedDrift('k', { isAligned: true, confidence: 0.9 }, 'Home', now);
  assert.equal(getCachedDrift('k', '(3) Home', now).isAligned, true, 'an unread count is not a new title');
  assert.equal(getCachedDrift('k', 'Cat videos', now), null);
  for (let i = 1; i < MAX_JUDGED_TITLES; i += 1) setCachedDrift('k', { isAligned: false, confidence: 0.9 }, `${i}:00`, now);
  assert.equal(getCachedDrift('k', '9:59', now).isAligned, false, 'the last verdict stands');
});

test('an address that Chrome shows in place of a title is never used as one', () => {
  for (const address of ['https://a.example/private?token=x', 'a.example/private/report?token=x', 'localhost:3000/x', 'file:///Users/me/plan.pdf']) {
    assert.equal(judgedTitle(address), '', address);
  }
  assert.equal(judgedTitle('  (12) TCP/IP   explained '), 'TCP/IP explained');
  assert.equal(judgedTitle('budget.pdf'), 'budget.pdf');
  assert.equal(judgedTitle(undefined), '');
});

test('getCachedDrift returns cached result within TTL', () => {
  clearDriftCache();
  const key = 'intent::url::history';
  const now = 1_000_000;
  setCachedDrift(key, { isAligned: false, confidence: 0.9 }, '', now);
  const cached = getCachedDrift(key, '', now + 1_000);
  assert.deepEqual(cached, { isAligned: false, confidence: 0.9, cached: true });
});

test('getCachedDrift misses after TTL expires', () => {
  clearDriftCache();
  const key = 'intent::url::history';
  const now = 1_000_000;
  setCachedDrift(key, { isAligned: false, confidence: 0.9 }, '', now);
  const cached = getCachedDrift(key, '', now + DRIFT_CACHE_TTL_MS + 1);
  assert.equal(cached, null);
});

test('setCachedDrift evicts oldest entry when max size exceeded', () => {
  clearDriftCache();
  const now = Date.now();
  for (let i = 0; i < DRIFT_CACHE_MAX_ENTRIES; i += 1) {
    setCachedDrift(`key-${i}`, { isAligned: true, confidence: 1 }, '', now);
  }
  assert.equal(getDriftCacheSize(), DRIFT_CACHE_MAX_ENTRIES);
  setCachedDrift('key-new', { isAligned: false, confidence: 0.8 }, '', now);
  assert.equal(getDriftCacheSize(), DRIFT_CACHE_MAX_ENTRIES);
  assert.equal(getCachedDrift('key-0', '', now), null);
  assert.deepEqual(getCachedDrift('key-new', '', now), {
    isAligned: false,
    confidence: 0.8,
    cached: true,
  });
});